//! Exhaustive search (PEx mode): explores every behaviour of a test instead of sampling.
//!
//! The search is a depth-first search over the choice points the runtime already
//! controls: which operation runs at a scheduling point, and every `$`/`choose` value.
//! A schedule reaches the branch being explored by resuming from a saved prefix of the
//! path when one matches (`ExhaustiveStrategy::resume_initial_prefix`), or else by re-running the
//! test from the start and replaying the path's choices; then it takes the next untried
//! alternative there.
//!
//! Visited-state caching cuts the search down: at every scheduling point the program
//! state is hashed (`checker::statehash`) and a schedule stops when it reaches a state
//! that was already reached at the same or a smaller depth, since everything after it is
//! (or is being) explored from the earlier visit. Remembering the smallest depth keeps the
//! search complete under the depth bound.
//!
//! When the search runs out of alternatives with no bound hit, every behaviour of the
//! test within the step bound was explored: "no bug found" then means there is none (up
//! to 64-bit hash collisions). Liveness is checked for schedules that end (a hot monitor
//! at the end of a terminating schedule) and on cycles, in two ways:
//!
//! - A schedule that returns to a state on its own path closes a lasso, and the runtime
//!   reports it as a liveness bug at once when a hot monitor stays out of cold states
//!   through the cycle and the cycle alone is fair (`ExhaustiveStrategy::closed_cycle`).
//!   This finds a simple livelock on the first schedule that closes it.
//! - Every other cycle is pruned, so the verdict comes from the fair-cycle analysis
//!   (`checker::fairness`): with hot monitor states, the search records the graph
//!   of states where a liveness monitor is not cold (`ExhaustiveStrategy::with_live_graph`)
//!   and, once it has explored every state, looks for a fair cycle in it that keeps a
//!   monitor hot, possibly made of several loops. Pruning by the state cache loses no
//!   transition: each one leaves a state the search explores, so it is recorded when a
//!   schedule takes it, whether or not the state it reaches is explored again.
//!
//! Several parts split one search ([`Split`]). Every part walks the top of the tree
//! the same way, down to the first choice where the path has at least
//! [`Split::TARGET_PER_PART`] alternatives per part. Each such prefix belongs to one
//! part, round-robin in the order the walk meets them; a part cuts the prefixes it
//! does not own at their first scheduling point. Below a prefix nothing is filtered, so
//! the parts share the states they explored there after every round ([`Shared`], see
//! [`crate::checker::rounds`]): a state any part reached at the same or a smaller depth is
//! explored (or being explored) by that part, and the split search is complete only when
//! every part is. The shared walk prunes only cycles on the current path: the repeated
//! state's subtree is the ancestor's, which the parts explore between them.
//!
//! The shared states can hide a cycle from the lasso check of every part (one part
//! prunes at a state another is still exploring, which prunes at a state the first one
//! is), but not from the fair-cycle analysis: each part records the transitions it
//! takes, and the analysis runs on the combined record once every part is done.

use rustc_hash::FxHashMap;

use crate::checker::fairness::{LiveFacts, LiveGraph};
use crate::checker::runtime::SchedKind;
use crate::checker::strategy::{Footprint, OpInfo, SharedRandom, Strategy};

/// A permanent handoff from exhaustive search to sampling in auto mode.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoHandoff {
    /// One-based number of the part of the search; counts below belong to this part.
    pub part: usize,
    /// Completed schedules, including interleaved samples, at the handoff.
    pub after_schedules: usize,
    /// Exhaustive choice points examined at the handoff.
    pub choices: u64,
    /// Why auto abandoned exhaustive search.
    pub reason: String,
}

/// Statistics of an exhaustive search.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SearchStats {
    /// Permanent auto handoffs, one per part that abandoned exhaustive search.
    pub auto_handoffs: Vec<AutoHandoff>,
    /// Distinct program states reached at scheduling points.
    pub distinct_states: usize,
    /// Schedules cut short at an already explored state.
    pub pruned_schedules: usize,
    /// Choice points at which the search had more than one alternative to try.
    pub branching_choices: usize,
    /// Prunes that return to a state on the current execution path, rather than
    /// joining another explored path. Zero after completing a search that did not split
    /// establishes acyclicity (parts can hide a cycle from each other, see [`Split`]).
    pub cycle_prunes: usize,
    /// Cycle prunes at a state where a liveness monitor (one with hot states) was not in
    /// a cold state that the quick lasso check did not report: the cycle was unfair or
    /// left the hot state. The fair-cycle analysis decides whether another cycle there is
    /// a bug ([`SearchStats::liveness_verified`]).
    pub live_cycle_prunes: usize,
    /// The fair-cycle analysis of the finished search found no fair cycle that keeps a
    /// liveness monitor out of its cold states (see `checker::fairness`).
    pub liveness_verified: bool,
    /// Why liveness was not verified, when the analysis could not decide.
    pub liveness_note: Option<String>,
    /// Schedules stopped by the step bound (the search is not exhaustive then); counted
    /// by the engine.
    pub depth_bound_hits: usize,
    /// Most choices made in one schedule.
    pub max_depth: usize,
    /// Every alternative was explored.
    pub finished: bool,
    /// The search was still exploring when it was stopped (by a time limit, say) rather
    /// than handed off to sampling: more time could have finished it.
    pub running: bool,
    /// Untried alternatives along the path the search was exploring when it stopped.
    pub frontier: usize,
    /// The test has hot monitor states (see [`SearchStats::liveness_unverified`]).
    pub hot_monitors: bool,
    /// Why finishing proves nothing about the test, if it does not: the program did not
    /// repeat its behaviour given the same choices, or its foreign functions keep state
    /// or values the search cannot hash.
    pub unverifiable: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Operation,
    Bool,
    Int,
}

/// A choice point of the current path and the alternatives left there.
struct Choice {
    kind: Kind,
    options: Vec<u64>,
    taken: usize,
    /// Product of the alternative counts up to and including this choice (saturating).
    product: u64,
    /// Enabled operations that are not alternatives: the step of an alternative was
    /// local, so running the others first reaches nothing more (see [`LocalSteps`]).
    withheld: Vec<u64>,
    /// A run of the alternative being explored showed its step is not local.
    visible: bool,
    /// The local-step reduction applies to this choice.
    reducible: bool,
}

impl Choice {
    /// The step of the alternative being explored is not local: offers the withheld
    /// operations again, counting them in `retained`.
    fn reveal(&mut self, retained: &mut usize, stats: &mut SearchStats) {
        self.visible = true;
        *retained += self.withheld.len();
        stats.branching_choices += usize::from(self.options.len() == 1 && !self.withheld.is_empty());
        self.options.append(&mut self.withheld);
    }
}

/// The reduction of [`ExhaustiveStrategy::with_local_steps`].
#[derive(Default)]
struct LocalSteps {
    /// Position in the path of the operation choice whose step is running.
    running: Option<usize>,
    /// The running step has not reached its next scheduling point yet.
    in_flight: bool,
    /// The enabled operations whose next step may be local: those not about to send or
    /// create.
    candidates: Vec<u64>,
}

/// A schedule that returned to a state on its own path: the lasso's cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cycle {
    /// The number of choices made before the cycle starts: the schedule's state after
    /// them is the state it returned to.
    pub start: usize,
    /// Every operation enabled at every scheduling point of the cycle ran in it, so the
    /// cycle can repeat forever under a fair scheduler.
    pub fair: bool,
}

/// The states the parts of a split search explored before the current round, with the
/// smallest depth each was reached at.
#[derive(Debug)]
pub(crate) struct Shared {
    shards: [std::sync::RwLock<FxHashMap<u64, usize>>; 64],
}

impl Default for Shared {
    fn default() -> Self {
        Shared { shards: std::array::from_fn(|_| Default::default()) }
    }
}

impl Shared {
    fn shard(&self, hash: u64) -> &std::sync::RwLock<FxHashMap<u64, usize>> {
        &self.shards[(hash >> 58) as usize]
    }

    fn depth(&self, hash: u64) -> Option<usize> {
        self.shard(hash).read().unwrap_or_else(|e| e.into_inner()).get(&hash).copied()
    }

    /// Adds states. The smallest depth wins, so the order the parts add theirs in does
    /// not matter.
    fn add(&self, states: impl Iterator<Item = (u64, usize)>) {
        for (hash, depth) in states {
            visit_at(&mut self.shard(hash).write().unwrap_or_else(|e| e.into_inner()), hash, depth);
        }
    }

    /// Distinct states.
    pub(crate) fn len(&self) -> usize {
        self.shards.iter().map(|s| s.read().unwrap_or_else(|e| e.into_inner()).len()).sum()
    }
}

/// Records in `depths` that `hash` was reached at `depth`: `Some(new)` to explore it
/// (`new` when it is not in `depths` yet), `None` when it was reached at the same or a
/// smaller depth.
fn visit_at(depths: &mut FxHashMap<u64, usize>, hash: u64, depth: usize) -> Option<bool> {
    match depths.get_mut(&hash) {
        Some(d) if *d <= depth => None,
        Some(d) => {
            *d = depth;
            Some(false)
        }
        None => {
            depths.insert(hash, depth);
            Some(true)
        }
    }
}

/// One part of a split search (see the module docs).
#[derive(Debug)]
pub(crate) struct Split {
    parts: u64,
    index: u64,
    /// Orders the alternatives of shared choices: the same for every part.
    rng: SharedRandom,
    /// Position of the choice that ends the current path's prefix, once it is known.
    prefix_end: Option<usize>,
    /// The current prefix belongs to this part.
    owned: bool,
    /// Prefixes met so far.
    prefixes: u64,
    shared: std::sync::Arc<Shared>,
    /// The states this part explored in the current round.
    explored: FxHashMap<u64, usize>,
}

impl Split {
    /// Prefixes per part: enough for a balanced split, few enough that each part
    /// walking them all costs little.
    const TARGET_PER_PART: u64 = 8;

    /// Part `index` of `parts`; `seed` and `shared` must be the same for every part.
    pub(crate) fn new(parts: usize, index: usize, seed: u32, shared: std::sync::Arc<Shared>) -> Split {
        Split {
            parts: parts as u64,
            index: index as u64,
            rng: std::rc::Rc::new(std::cell::RefCell::new(crate::checker::random::RandomValueGenerator::new(seed))),
            prefix_end: None,
            owned: true,
            prefixes: 0,
            shared,
            explored: FxHashMap::default(),
        }
    }

    /// How many parts split the search.
    pub(crate) fn parts(&self) -> usize {
        self.parts as usize
    }

    /// Shows the other parts the states this part explored since the last call.
    pub(crate) fn share(&mut self) {
        self.shared.add(self.explored.drain());
    }

    /// As [`visit_at`], for the states of this part and those shared before the round.
    fn visit(&mut self, hash: u64, depth: usize) -> Option<bool> {
        let shared = self.shared.depth(hash);
        if shared.is_some_and(|d| d <= depth) {
            return None;
        }
        visit_at(&mut self.explored, hash, depth).map(|new| new && shared.is_none())
    }

    fn target(&self) -> u64 {
        self.parts.saturating_mul(Self::TARGET_PER_PART)
    }

    /// The current path just entered a new prefix.
    fn enter_prefix(&mut self) {
        self.owned = self.prefixes % self.parts == self.index;
        self.prefixes += 1;
    }

    /// The path is still where every part walks.
    fn shared(&self, pos: usize) -> bool {
        self.prefix_end.is_none_or(|end| pos <= end)
    }
}

/// Depth-first search with visited-state caching (`--sch-pex dfs`); with a random
/// generator the alternatives at each new choice point are tried in random order
/// (`--sch-pex random`, the default).
pub(crate) struct ExhaustiveStrategy {
    max_steps: usize,
    rng: Option<SharedRandom>,
    split: Option<Split>,
    path: Vec<Choice>,
    /// Alternatives allocated along `path`.
    retained: usize,
    /// Position in `path` of the current schedule.
    pos: usize,
    /// Smallest depth each state was reached at.
    visited: FxHashMap<u64, usize>,
    state_path: Vec<(usize, u64)>,
    path_states: rustc_hash::FxHashSet<u64>,
    /// The state the last [`Strategy::observe_state`] pruned as a cycle on the path.
    cycle: Option<u64>,
    /// The local-step reduction, when on.
    local: Option<LocalSteps>,
    /// See [`ExhaustiveStrategy::with_value_classes`].
    value_classes: bool,
    /// The record of the state graph for the fair-cycle analysis, if kept.
    graph: Option<LiveGraph>,
    /// What the runtime said about the state the next [`Strategy::observe_state`] observes.
    pending: Option<LiveFacts>,
    stats: SearchStats,
    error: Option<String>,
}

impl ExhaustiveStrategy {
    pub(crate) fn new(max_steps: usize, rng: Option<SharedRandom>) -> Self {
        ExhaustiveStrategy {
            max_steps,
            rng,
            split: None,
            path: Vec::new(),
            retained: 0,
            pos: 0,
            visited: FxHashMap::default(),
            state_path: Vec::new(),
            path_states: rustc_hash::FxHashSet::default(),
            cycle: None,
            local: None,
            value_classes: false,
            graph: None,
            pending: None,
            stats: SearchStats::default(),
            error: None,
        }
    }

    /// The DFS backtrack retained all ancestors before its changed decision. Checking
    /// the actual choices also rejects a checkpoint from an earlier, different branch.
    pub(crate) fn resume_initial_prefix(&mut self, steps: &[super::strategy::ScheduleStep], limit: usize) -> bool {
        use super::strategy::ScheduleStep;
        if self.pos != 0 || steps.len() >= self.path.len() {
            return false;
        }
        for (step, choice) in steps.iter().zip(&self.path) {
            let value = match (step, choice.kind) {
                (ScheduleStep::Operation(id), Kind::Operation) => *id,
                (ScheduleStep::Bool(b), Kind::Bool) => u64::from(*b),
                (ScheduleStep::Int(i), Kind::Int) => *i as u64,
                _ => return false,
            };
            if choice.options[choice.taken] != value || self.retained.saturating_add(choice.options.len()) > limit {
                return false;
            }
        }
        self.pos = steps.len();
        if let Some(local) = &mut self.local {
            // the prefix ends inside the step of its last operation choice
            local.running = self.path[..self.pos].iter().rposition(|c| c.kind == Kind::Operation);
            local.in_flight = true;
        }
        true
    }

    /// Does not interleave other operations before a local step (a partial-order
    /// reduction with a one-operation persistent set). A step is local when it changes
    /// only its own machine: it sends nothing, runs no monitor, creates or halts nothing,
    /// and finds the events it looks for in its inbox ([`Footprint::is_local`]). No step
    /// of another machine can change what it does or be changed by it, and it stays
    /// enabled until it runs, so every schedule that runs others first reaches the same
    /// states as one that runs it first.
    ///
    /// At a new scheduling point the search runs one operation that is not about to send
    /// or create and keeps the others back. If the step was local it never tries them
    /// there; if not, they become alternatives again. When a later alternative's step is
    /// local, the alternatives after it are dropped the same way.
    ///
    /// Monitors see the same events in the same order, so assertions, deadlocks and
    /// liveness verdicts are unchanged: local steps are invisible to monitors, and a run
    /// of local steps always ends, since each consumes an event and none sends one.
    pub(crate) fn with_local_steps(mut self) -> Self {
        self.local = Some(LocalSteps::default());
        self
    }

    /// Tries one value of each group of `choose(n)` values the model cannot tell apart
    /// (see [`crate::checker::symmetry`]). The schedules left out differ from one tried
    /// only in values the model never looks at, so the verdicts are unchanged.
    pub(crate) fn with_value_classes(mut self) -> Self {
        self.value_classes = true;
        self
    }

    /// Records the graph of states where a liveness monitor is not cold, up to `limit`
    /// states and transitions, for the fair-cycle analysis that decides liveness once the
    /// search is over (see `checker::fairness`).
    pub(crate) fn with_live_graph(mut self, limit: usize) -> Self {
        self.graph = Some(LiveGraph::new(limit));
        self
    }

    /// Why the record of the state graph cannot decide liveness, if it cannot.
    pub(crate) fn live_graph_unusable(&self) -> Option<&str> {
        self.graph.as_ref().and_then(|g| g.unusable())
    }

    /// Its part of a split search, to share what it explored once this search is dropped.
    pub(crate) fn take_split(&mut self) -> Option<Split> {
        self.split.take()
    }

    /// Explores only one part of a split search.
    pub(crate) fn with_split(mut self, split: Split) -> Self {
        self.split = Some(split);
        self
    }

    /// The cycle the last pruned schedule closed, if it returned to a state on its own
    /// path. Called when a liveness monitor was not cold there; counts the cycle in
    /// [`SearchStats::live_cycle_prunes`] (the runtime reports a bug instead when it can;
    /// otherwise the fair-cycle analysis decides).
    ///
    /// Fairness is weak fairness over operations: an operation enabled at every
    /// scheduling point of the cycle must have run in it. The runtime checks that the
    /// cycle's nondeterministic choices (`$`, `$$`, `choose`) took each of their values
    /// (see [`crate::checker::runtime::Runtime::check_lasso`]).
    pub(crate) fn closed_cycle(&mut self) -> Option<Cycle> {
        let hash = self.cycle.take()?;
        let start = self.state_path.iter().rev().find(|(_, h)| *h == hash)?.0;
        self.stats.live_cycle_prunes += 1;
        let end = self.pos.min(self.path.len());
        let mut always: Option<Vec<u64>> = None;
        let mut ran: Vec<u64> = Vec::new();
        for c in self.path.get(start..end).unwrap_or_default() {
            if c.kind != Kind::Operation {
                continue;
            }
            ran.push(c.options[c.taken]);
            // the operations enabled there, alternatives or not
            let enabled = |o: &u64| c.options.contains(o) || c.withheld.contains(o);
            match &mut always {
                None => always = Some(c.options.iter().chain(&c.withheld).copied().collect()),
                Some(a) => a.retain(enabled),
            }
        }
        let fair = always.is_some_and(|a| a.iter().all(|o| ran.contains(o)));
        Some(Cycle { start, fair })
    }

    /// [`visit_at`] at the current depth, for a search that is not split.
    fn visit_own(&mut self, hash: u64) -> Option<bool> {
        visit_at(&mut self.visited, hash, self.pos)
    }

    /// Allocated choice alternatives retained along the current DFS path.
    pub(crate) fn retained_alternatives(&self) -> usize {
        self.retained
    }

    /// Untried alternatives remaining along the current DFS frontier.
    pub(crate) fn pending_alternatives(&self) -> usize {
        self.path.iter().map(|c| c.options.len() - c.taken - 1).sum()
    }

    /// The next decision of the current schedule: the path's choice while replaying it
    /// (checked with `valid`, without building the alternatives), else a new choice point
    /// with the alternatives `options` builds (never empty).
    fn decide(&mut self, kind: Kind, valid: impl Fn(u64) -> bool, options: impl FnOnce() -> Vec<u64>) -> u64 {
        if self.pos < self.path.len() {
            let c = &self.path[self.pos];
            let v = c.options[c.taken];
            if c.kind != kind || !valid(v) {
                // only possible if the program is not deterministic given its choices
                self.error.get_or_insert_with(|| {
                    "Exhaustive search: the program did not repeat a schedule given the same choices.".into()
                });
            }
            self.pos += 1;
            return v;
        }
        let mut options = options();
        if let Some(split) = &self.split {
            if !split.owned && !split.shared(self.pos) {
                // another part's prefix, cut at the next scheduling point: no choice
                // point, so there is nothing to backtrack into
                self.pos += 1;
                return options[0];
            }
        }
        let shared = self.split.as_ref().is_some_and(|s| s.shared(self.pos));
        let rng = if shared { self.split.as_ref().map(|s| &s.rng) } else { self.rng.as_ref() };
        if let Some(rng) = rng {
            let mut i = options.len();
            while i > 1 {
                let j = rng.borrow_mut().next_below(i as i32) as usize;
                i -= 1;
                options.swap(i, j);
            }
        }
        // Try an operation whose step may be local first, and keep the others back until
        // the step shows whether it was (see `note_step`). Not in the part of the tree
        // every part of a split search walks: a part cuts the prefixes of the others
        // short, so it does not see all of a step there, and all must split alike.
        let reducible = kind == Kind::Operation && self.local.is_some() && !shared;
        let mut withheld = Vec::new();
        if let (true, Some(local)) = (reducible, &self.local) {
            if let Some(first) = options.iter().position(|o| local.candidates.contains(o)) {
                options.swap(0, first);
                withheld = options.split_off(1);
            }
        }
        let v = options[0];
        let product = self.path.last().map_or(1, |c| c.product).saturating_mul(options.len() as u64);
        self.retained += options.len();
        self.stats.branching_choices += usize::from(options.len() > 1);
        self.path.push(Choice { kind, options, taken: 0, product, withheld, visible: false, reducible });
        if let Some(split) = self.split.as_mut().filter(|s| s.prefix_end.is_none()) {
            if product >= split.target() {
                split.prefix_end = Some(self.pos);
                split.enter_prefix();
            }
        }
        self.pos += 1;
        v
    }
}

impl Strategy for ExhaustiveStrategy {
    fn wants_footprints(&self) -> bool {
        self.local.is_some()
    }

    fn note_step(&mut self, step: Footprint, _ops: &[OpInfo]) {
        let Some(local) = &mut self.local else { return };
        let running = local.running.filter(|_| local.in_flight);
        local.in_flight = false;
        let Some(c) = running.and_then(|p| self.path.get_mut(p)) else { return };
        if !step.is_local() {
            c.reveal(&mut self.retained, &mut self.stats);
        } else if c.reducible && !c.visible {
            // every run of the step so far was local: nothing else needs to go first
            self.retained -= c.options.len() - (c.taken + 1);
            let later = c.options.split_off(c.taken + 1);
            c.withheld.extend(later);
        }
    }

    fn next_operation(&mut self, _current: u64, ops: &[OpInfo]) -> Option<u64> {
        if !ops.iter().any(|o| o.enabled) {
            return None;
        }
        if let Some(local) = &mut self.local {
            local.running = Some(self.pos);
            local.in_flight = true;
            local.candidates.clear();
            if self.pos >= self.path.len() && ops.iter().filter(|o| o.enabled).nth(1).is_some() {
                let may_be_local = |o: &&OpInfo| o.enabled && !matches!(o.kind, SchedKind::Send | SchedKind::Create);
                local.candidates.extend(ops.iter().filter(may_be_local).map(|o| o.id));
            }
        }
        Some(self.decide(
            Kind::Operation,
            |v| ops.iter().any(|o| o.enabled && o.id == v),
            || ops.iter().filter(|o| o.enabled).map(|o| o.id).collect(),
        ))
    }

    fn resume_initial_prefix(&mut self, steps: &[super::strategy::ScheduleStep]) -> bool {
        ExhaustiveStrategy::resume_initial_prefix(self, steps, usize::MAX)
    }

    fn replayed_decisions(&self) -> Option<usize> {
        // everything before the choice the last backtrack changed
        (self.pos == 0).then(|| self.path.len().saturating_sub(1))
    }

    fn next_bool(&mut self, _max: i32) -> bool {
        self.decide(Kind::Bool, |v| v < 2, || vec![0, 1]) == 1
    }

    fn merges_values(&self) -> bool {
        self.value_classes
    }

    fn next_int(&mut self, max: i32) -> i32 {
        let n = max.max(1) as u64;
        self.decide(Kind::Int, |v| v < n, || (0..n).collect()) as i32
    }

    fn prepare_next_iteration(&mut self) -> bool {
        if let Some(local) = &mut self.local {
            // a step that did not reach its next scheduling point (a bug, a bound) is not
            // known to be local
            let running = local.running.take().filter(|_| local.in_flight);
            local.in_flight = false;
            if let Some(c) = running.and_then(|p| self.path.get_mut(p)) {
                c.reveal(&mut self.retained, &mut self.stats);
            }
        }
        self.stats.max_depth = self.stats.max_depth.max(self.pos);
        self.pos = 0;
        self.cycle = None;
        self.pending = None;
        // backtrack to the deepest choice point with an untried alternative
        while let Some(c) = self.path.last_mut() {
            if c.taken + 1 < c.options.len() {
                c.taken += 1;
                c.visible = false;
                let changed = self.path.len() - 1;
                if let Some(split) = &mut self.split {
                    match split.prefix_end {
                        Some(end) if changed == end => split.enter_prefix(),
                        // the prefix ends deeper again, where the walk meets it
                        Some(end) if changed < end => split.prefix_end = None,
                        _ => {}
                    }
                }
                // Everything before the changed choice replays unchanged. Retain
                // those ancestor hashes without hashing the replayed prefix again.
                let cutoff = self.path.len();
                while self.state_path.last().is_some_and(|(depth, _)| *depth >= cutoff) {
                    let (_, hash) = self.state_path.pop().unwrap();
                    self.path_states.remove(&hash);
                }
                return true;
            }
            let c = self.path.pop().unwrap();
            self.retained -= c.options.len();
        }
        self.stats.finished = true;
        false
    }

    fn scheduled_steps(&self) -> usize {
        self.pos
    }

    fn has_reached_max_steps(&self) -> bool {
        self.max_steps != 0 && self.pos >= self.max_steps
    }

    fn is_fair(&self) -> bool {
        false
    }

    fn description(&self) -> String {
        if let Some(s) = &self.split {
            return format!("pex[split {}/{}]", s.index + 1, s.parts);
        }
        match &self.rng {
            Some(r) => format!("pex[random, seed '{}']", r.borrow().seed),
            None => "pex[dfs]".into(),
        }
    }

    fn replay_error(&self) -> Option<String> {
        self.error.clone()
    }

    fn wants_state_hash(&self) -> bool {
        // states on the path to the branch being explored are already recorded
        self.pos >= self.path.len()
    }

    fn observe_state(&mut self, hash: u64) -> bool {
        let facts = self.pending.take();
        let cycle = self.path_states.contains(&hash);
        self.cycle = None;
        if cycle {
            self.stats.cycle_prunes += 1;
        }
        let explore = if let Some(split) = &mut self.split {
            if !split.shared(self.pos) && !split.owned {
                return false;
            }
            if split.shared(self.pos) {
                // the shared walk: only path-local (cycle) pruning, the same in every part
                !cycle
            } else {
                // back to an ancestor, possibly in the shared walk (whose states are not shared)
                let shared = if cycle { None } else { split.visit(hash, self.pos) };
                self.stats.distinct_states += usize::from(shared == Some(true));
                shared.is_some()
            }
        } else {
            let visit = self.visit_own(hash);
            self.stats.distinct_states += usize::from(visit == Some(true));
            visit.is_some()
        };
        if cycle {
            self.cycle = Some(hash);
        }
        if let (Some(graph), Some(facts)) = (self.graph.as_mut(), facts) {
            let prev = self.state_path.last().map(|(_, h)| *h);
            graph.record(prev, hash, self.pos, explore, facts);
        }
        if !explore {
            self.stats.pruned_schedules += 1;
            return false;
        }
        self.state_path.push((self.pos, hash));
        self.path_states.insert(hash);
        true
    }

    fn share_states(&mut self) {
        if let Some(split) = &mut self.split {
            split.share();
        }
    }

    fn live_graph_step(&self) -> Option<usize> {
        self.graph.as_ref().filter(|g| g.recording())?;
        if self.split.as_ref().is_some_and(|s| !s.owned && !s.shared(self.pos)) {
            return None;
        }
        Some(self.state_path.last().map_or(0, |(pos, _)| *pos))
    }

    fn note_live_facts(&mut self, facts: LiveFacts) {
        self.pending = Some(facts);
    }

    fn take_live_graph(&mut self) -> Option<LiveGraph> {
        self.graph.take()
    }

    fn closed_cycle(&mut self) -> Option<Cycle> {
        ExhaustiveStrategy::closed_cycle(self)
    }

    fn exhaustive_stats(&self) -> Option<SearchStats> {
        // the last schedule counts even when no next iteration was prepared (a bug, the
        // schedule limit or a timeout ended the search)
        Some(SearchStats { max_depth: self.stats.max_depth.max(self.pos), ..self.stats.clone() })
    }
}

impl SearchStats {
    /// The search explored every behaviour of the test: it finished, no schedule hit the
    /// step bound, liveness was checkable, and the program was searchable.
    pub fn complete(&self) -> bool {
        self.finished && self.depth_bound_hits == 0 && !self.liveness_unverified() && self.unverifiable.is_none()
    }

    /// The test has liveness monitors and the fair-cycle analysis did not verify them:
    /// the search did not finish, or the analysis could not decide
    /// ([`SearchStats::liveness_note`]). A fair cycle that keeps a hot monitor out of cold
    /// states is reported as a bug instead.
    pub fn liveness_unverified(&self) -> bool {
        self.hot_monitors && !self.liveness_verified
    }

    /// The search closed a cycle while a liveness monitor was not cold and liveness was
    /// not verified: the model may repeat it without progress, which fair schedules check.
    pub(crate) fn live_cycles_unchecked(&self) -> bool {
        self.liveness_unverified() && self.live_cycle_prunes > 0
    }

    /// Adds another part of a split search: complete only when every part is.
    pub(crate) fn combine(&mut self, other: &SearchStats) {
        self.auto_handoffs.extend(other.auto_handoffs.iter().cloned());
        self.auto_handoffs.sort_by_key(|h| h.part);
        self.distinct_states += other.distinct_states;
        self.pruned_schedules += other.pruned_schedules;
        self.branching_choices += other.branching_choices;
        self.cycle_prunes += other.cycle_prunes;
        self.live_cycle_prunes += other.live_cycle_prunes;
        // the analysis runs on the combined record (see `Checker::finish`)
        self.liveness_verified &= other.liveness_verified;
        if self.liveness_note.is_none() {
            self.liveness_note.clone_from(&other.liveness_note);
        }
        self.depth_bound_hits += other.depth_bound_hits;
        self.max_depth = self.max_depth.max(other.max_depth);
        self.finished &= other.finished;
        self.running |= other.running;
        self.frontier += other.frontier;
        self.hot_monitors |= other.hot_monitors;
        if self.unverifiable.is_none() {
            self.unverifiable.clone_from(&other.unverifiable);
        }
    }

    /// The report lines of the search.
    pub fn text(&self, schedules: usize, max_steps: usize, prefix: &str) -> String {
        let mut out = format!(
            "{} Exhaustive search: explored {} distinct state{} in {} schedule{} ({} cut at an explored state), max depth {}.",
            prefix,
            self.distinct_states,
            if self.distinct_states == 1 { "" } else { "s" },
            schedules,
            if schedules == 1 { "" } else { "s" },
            self.pruned_schedules,
            self.max_depth
        );
        if let Some(why) = self.unverifiable.as_ref().filter(|_| self.finished) {
            out.push_str(&format!("\n{} Search finished, but it does not prove the absence of bugs: {}", prefix, why));
        } else if self.finished && self.depth_bound_hits == 0 && self.liveness_unverified() {
            out.push_str(&format!(
                "\n{} Search finished, but liveness was not verified: {}. `snappea check` continues such tests with fair feedback search.",
                prefix,
                self.liveness_note.as_deref().unwrap_or("the fair-cycle analysis did not run")
            ));
        } else if self.finished && self.depth_bound_hits == 0 {
            out.push_str(&format!("\n{} Search finished: every behaviour of the test was explored.", prefix));
            if self.hot_monitors {
                out.push_str(" No fair cycle keeps a liveness monitor out of its cold states.");
            }
        } else if self.finished {
            out.push_str(&format!(
                "\n{} Search finished, but {} schedule{} hit the max-steps bound of '{}': behaviours beyond it were not explored.",
                prefix,
                self.depth_bound_hits,
                if self.depth_bound_hits == 1 { "" } else { "s" },
                max_steps
            ));
        } else {
            out.push_str(&format!(
                "\n{} Search incomplete: stopped before exploring every behaviour (a bug, the time or schedule limit, or a search that stopped converging).",
                prefix
            ));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeSet;
    use std::rc::Rc;
    use std::sync::Arc;

    /// Every leaf of a tree of `depth` binary choices that `strategy` explores itself (not
    /// cut as another part's).
    fn leaves(mut strategy: ExhaustiveStrategy, depth: usize) -> (BTreeSet<Vec<bool>>, ExhaustiveStrategy) {
        let mut out = BTreeSet::new();
        loop {
            let leaf: Vec<bool> = (0..depth).map(|_| strategy.next_bool(2)).collect();
            if strategy.split.as_ref().is_none_or(|s| s.owned || s.prefix_end.is_none()) {
                assert!(out.insert(leaf), "a leaf explored twice");
            }
            if !strategy.prepare_next_iteration() {
                return (out, strategy);
            }
        }
    }

    #[test]
    fn split_parts_cover_the_tree_without_overlap() {
        let rng = |seed| Some(Rc::new(RefCell::new(crate::checker::random::RandomValueGenerator::new(seed))));
        let (all, _) = leaves(ExhaustiveStrategy::new(0, rng(1)), 9);
        assert_eq!(all.len(), 512);
        for parts in [2, 3, 4, 7] {
            let shared = Arc::new(Shared::default());
            let mut union = BTreeSet::new();
            let mut sizes = Vec::new();
            for index in 0..parts {
                // each part orders its own part differently; the shared walk is the same
                let split = Split::new(parts, index, 99, shared.clone());
                let (part, s) = leaves(ExhaustiveStrategy::new(0, rng(index as u32)).with_split(split), 9);
                assert!(s.stats.finished);
                sizes.push(part.len());
                assert!(part.is_disjoint(&union), "{parts} parts overlap");
                union.extend(part);
            }
            assert_eq!(union, all, "{parts} parts miss leaves");
            // round-robin over at least 8 prefixes per part: no part is more than twice
            // another
            assert!(sizes.iter().max().unwrap() <= &(2 * sizes.iter().min().unwrap()), "{sizes:?}");
        }
    }

    #[test]
    fn parts_see_what_others_explored_only_once_it_is_shared() {
        let shared = Arc::new(Shared::default());
        let mut a = Split::new(2, 0, 1, shared.clone());
        let mut b = Split::new(2, 1, 1, shared.clone());
        assert_eq!(a.visit(7, 5), Some(true));
        assert_eq!(a.visit(7, 5), None);
        assert_eq!(b.visit(7, 3), Some(true), "part a has not shared state 7");
        b.share();
        a.share();
        assert_eq!(shared.len(), 1);
        assert_eq!(a.visit(7, 3), None, "the smallest depth wins, whoever shares last");
        assert_eq!(a.visit(7, 2), Some(false), "a smaller depth reaches more under a bound");
    }

    #[test]
    fn replayed_choices_are_checked_without_building_the_alternatives() {
        let mut s = ExhaustiveStrategy::new(0, None);
        s.next_int(1_000_000);
        assert_eq!(s.retained_alternatives(), 1_000_000);
        assert!(s.prepare_next_iteration());
        assert_eq!(s.next_int(1_000_000), 1);
        assert!(s.replay_error().is_none());
        assert!(s.prepare_next_iteration());
        // a program that asks for a different choice than it did before
        s.next_bool(2);
        assert!(s.replay_error().is_some());
        while s.prepare_next_iteration() {}
        assert_eq!(s.retained_alternatives(), 0);
    }

    #[test]
    fn completion_needs_no_bound_hits_checkable_liveness_and_a_searchable_program() {
        let done = SearchStats { finished: true, ..Default::default() };
        assert!(done.complete());
        assert!(done.text(1, 10, "..").contains("every behaviour"));
        let bounded = SearchStats { depth_bound_hits: 1, ..done.clone() };
        assert!(!bounded.complete());
        let cyclic = SearchStats { cycle_prunes: 2, ..done.clone() };
        assert!(cyclic.complete(), "cycles are fine without hot monitors");
        let live = SearchStats { hot_monitors: true, ..cyclic.clone() };
        assert!(!live.complete(), "liveness needs the fair-cycle analysis");
        assert!(live.text(1, 10, "..").contains("liveness was not verified"), "{}", live.text(1, 10, ".."));
        let verified = SearchStats { liveness_verified: true, live_cycle_prunes: 1, ..live };
        assert!(verified.complete(), "no fair cycle keeps a monitor hot");
        assert!(verified.text(1, 10, "..").contains("No fair cycle"), "{}", verified.text(1, 10, ".."));
        let foreign = SearchStats { unverifiable: Some("why".into()), ..done.clone() };
        assert!(!foreign.complete());
        assert!(foreign.text(1, 10, "..").contains("does not prove the absence of bugs: why"));
        let mut parts = done.clone();
        parts.combine(&SearchStats { finished: false, ..done });
        assert!(!parts.complete());
    }
}
