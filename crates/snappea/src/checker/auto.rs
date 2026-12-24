//! Exhaust converging small models and interleave guided scheduling interventions.
//!
//! Only completed unbounded exhaustion can end checking early. Stalled or bounded
//! searches hand off to a feedback/delay/PCT portfolio. Independent scheduler
//! corpora and an exploration floor protect against misleading rarity signals.
use std::cell::RefCell;
use std::rc::Rc;

use super::exhaustive::{ExhaustiveStrategy, SearchStats, Split};
use super::portfolio::Portfolio;
use super::random::RandomValueGenerator;
use super::strategy::{OpInfo, SchedulerStats, Strategy};

const WINDOW: u64 = 1_024;
/// What starting and ending a schedule of the exhaustive search costs, in choices: the
/// state it restores and hashes, whatever it then executes. At 8, two benchmark cases
/// that need the samples no longer found every bug within 25,000 schedules.
const RESUME_COST: u64 = 16;
/// Exhaustive schedules between interleaved samples, at most. Without it, a guide model
/// with timers reached its last coverage point after 20,000 schedules or not within 5
/// seconds, instead of about 2,400; at 8 the benchmark's safe cases run 1% more schedules.
const SAMPLE_FLOOR: usize = 8;
const MAX_WORK: u64 = 16_384;
const OUT_OF_WORK: &str = "exhaustive work limit reached without enough convergence";
const SMALL_FRONTIER: usize = 256;
const LOOKAHEAD_WORK: u64 = 4 * WINDOW;
/// Distinct states at which a part's exhaustive search hands off to sampling.
pub(super) const MAX_STATES: usize = 1_000_000;
const MAX_ALTERNATIVES: usize = 1_000_000;

pub(crate) struct AutoStrategy {
    dfs: Option<ExhaustiveStrategy>,
    portfolio: Portfolio,
    /// The fan-in the portfolio saw at each operation choice of the exhaustive search's
    /// current path, when schedules can resume at saved prefixes: resuming repeats them.
    path_observations: Option<Vec<usize>>,
    /// Operation choices made in the current exhaustive schedule.
    operations: usize,
    probing: bool,
    probe_remaining: usize,
    probed: bool,
    /// Choices the exhaustive search executed since the last interleaved sample, not
    /// counting those a saved prefix stood in for, plus [`RESUME_COST`] per schedule.
    executed: u64,
    /// Choices of the last sampled schedule: what an interleaved sample costs.
    sample_cost: u64,
    /// Exhaustive schedules since the last interleaved sample.
    since_probe: usize,
    saw_bug: bool,

    parked: Option<SearchStats>,
    work: u64,
    work_deadline: u64,
    window_work: u64,
    window_states: usize,
    window_prunes: usize,
    window_branches: usize,
    /// The exhaustive search uses the local-step reduction.
    local_steps: bool,
    window_frontier: Option<usize>,
    dfs_bounds: usize,
    interrupted: bool,
    interruption_reason: Option<&'static str>,
    schedules: usize,
    complete: bool,
    /// This is part of a split search: when its part is done, it keeps looking for bugs with
    /// feedback until the other parts are done too, and leaves its unused exhaustive work
    /// to parts that are larger. It decides to give up only between rounds, once it is
    /// known whether another part left enough.
    split: bool,
    /// Exhaustive work for the other parts, since the last round.
    spare_work: u64,
    /// The split of an exhaustive search that is over, until its states are shared.
    unshared: Option<Split>,
    /// The record of the state graph of a completed part of a split search, kept for the
    /// fair-cycle analysis once every part is done.
    graph: Option<super::fairness::LiveGraph>,
}
impl AutoStrategy {
    /// `exhaustive` starts with exhaustive search, of one part of the tree
    /// when `split` is given. `frontier` turns on frontier guidance in the portfolio.
    pub(crate) fn new(
        seed: u32,
        unfair_steps: usize,
        fair_steps: usize,
        has_hot: bool,
        exhaustive: bool,
        split: Option<Split>,
        frontier: bool,
    ) -> Self {
        let is_split = split.is_some();
        let parts = split.as_ref().map_or(1, |s| s.parts());
        Self {
            dfs: exhaustive.then(|| {
                let rng = Rc::new(RefCell::new(RandomValueGenerator::new(seed)));
                let mut dfs = ExhaustiveStrategy::new(unfair_steps, Some(rng));
                if has_hot {
                    dfs = dfs.with_live_graph(super::fairness::RECORD_BUDGET / parts);
                }
                match split {
                    Some(split) => dfs.with_split(split),
                    None => dfs,
                }
            }),
            portfolio: Portfolio::new(seed, unfair_steps, fair_steps, frontier),
            path_observations: None,
            operations: 0,
            probing: false,
            probe_remaining: 0,
            probed: false,
            executed: 0,
            sample_cost: 1,
            since_probe: 0,
            saw_bug: false,

            parked: None,
            work: 0,
            work_deadline: MAX_WORK,
            window_work: 0,
            window_states: 0,
            window_prunes: 0,
            window_branches: 0,
            local_steps: false,
            window_frontier: None,
            dfs_bounds: 0,
            interrupted: false,
            interruption_reason: None,
            schedules: 0,
            complete: false,
            split: is_split,
            spare_work: 0,
            unshared: None,
            graph: None,
        }
    }
    /// Lets the exhaustive search skip interleavings before local steps (see
    /// [`ExhaustiveStrategy::with_local_steps`]).
    pub(crate) fn with_local_steps(mut self) -> Self {
        self.dfs = self.dfs.map(ExhaustiveStrategy::with_local_steps);
        self.local_steps = true;
        self
    }
    /// Lets the exhaustive search name interchangeable values (see
    /// [`ExhaustiveStrategy::with_value_classes`]). The sampled schedules still draw from
    /// all the values.
    pub(crate) fn with_value_classes(mut self) -> Self {
        self.dfs = self.dfs.map(ExhaustiveStrategy::with_value_classes);
        self
    }
    fn active(&self) -> &dyn Strategy {
        match self.dfs.as_ref().filter(|_| !self.probing) {
            Some(dfs) => dfs,
            None => &self.portfolio,
        }
    }
    fn active_mut(&mut self) -> &mut dyn Strategy {
        match self.dfs.as_mut().filter(|_| !self.probing) {
            Some(dfs) => dfs,
            None => &mut self.portfolio,
        }
    }
    fn choice(&mut self, alternatives: usize) -> bool {
        if let Some(dfs) = self.dfs.as_ref().filter(|_| !self.probing) {
            self.work += 1;
            self.window_work += 1;
            self.executed += 1;
            let retained = dfs.retained_alternatives();
            // Check before DFS materializes a potentially huge choice vector. Keep
            // DFS active until the schedule ends, so fairness and divergence describe
            // the schedule that actually ran.
            if self.interruption_reason.is_none() {
                self.interruption_reason = if retained.saturating_add(alternatives) > MAX_ALTERNATIVES {
                    Some("retained alternative limit reached")
                } else if self.work > self.work_deadline && !self.split {
                    Some(OUT_OF_WORK)
                } else {
                    None
                };
            }
            self.interrupted |= self.interruption_reason.is_some();
        }
        !self.interrupted
    }
    fn end_search(&mut self) -> Option<ExhaustiveStrategy> {
        let mut dfs = self.dfs.take()?;
        self.unshared = dfs.take_split();
        Some(dfs)
    }
    fn park(&mut self, reason: &str) {
        self.parked = self.end_search().and_then(|dfs| dfs.exhaustive_stats()).map(|stats| SearchStats {
            finished: false,
            depth_bound_hits: self.dfs_bounds,
            auto_handoffs: vec![super::exhaustive::AutoHandoff {
                part: 1,
                after_schedules: self.schedules,
                choices: self.work,
                reason: reason.into(),
            }],
            ..stats
        });
        self.interrupted = false;
        self.probing = false;
    }
}
impl Strategy for AutoStrategy {
    fn track_initial_prefix(&mut self) {
        self.path_observations = Some(Vec::new());
    }
    fn resume_initial_prefix(&mut self, steps: &[super::strategy::ScheduleStep]) -> bool {
        use super::strategy::ScheduleStep;
        let work = steps.len() as u64;
        // replaying the prefix would cross the work limit inside it: replay, to stop there
        if self.probing || self.interrupted || (self.work + work > self.work_deadline && !self.split) {
            return false;
        }
        let operations = steps.iter().filter(|s| matches!(s, ScheduleStep::Operation(_))).count();
        let Some(observations) = self.path_observations.as_ref().and_then(|v| v.get(..operations)) else {
            return false;
        };
        let Some(dfs) = self.dfs.as_mut() else { return false };
        if !dfs.resume_initial_prefix(steps, MAX_ALTERNATIVES) {
            return false;
        }
        self.work += work;
        self.window_work += work;
        self.operations = operations;
        self.portfolio.repeat_initial_observations(observations);
        true
    }
    fn wants_footprints(&self) -> bool {
        !self.probing && self.dfs.as_ref().is_some_and(|dfs| dfs.wants_footprints())
    }
    fn note_step(&mut self, footprint: super::strategy::Footprint, ops: &[OpInfo]) {
        if let Some(dfs) = self.dfs.as_mut().filter(|_| !self.probing) {
            dfs.note_step(footprint, ops);
        }
    }
    fn replayed_decisions(&self) -> Option<usize> {
        if self.probing || self.interrupted {
            return None;
        }
        self.dfs.as_ref().and_then(|dfs| dfs.replayed_decisions())
    }

    fn scheduler_stats(&self) -> Vec<SchedulerStats> {
        self.portfolio.scheduler_stats()
    }
    fn next_operation(&mut self, current: u64, ops: &[OpInfo]) -> Option<u64> {
        if self.dfs.is_some() && !self.probing {
            // the path's observations up to a prefix that can be saved
            let index = self.operations;
            self.operations += 1;
            let record = self.path_observations.as_mut().filter(|_| index < super::runtime::MAX_PREFIX);
            let fan_in = self.portfolio.observe_prefix_operation(ops, record.is_some());
            if let Some(path) = record {
                path.truncate(index);
                path.push(fan_in);
            }
        }
        if !self.choice(ops.iter().filter(|o| o.enabled).count()) {
            return None;
        }
        self.active_mut().next_operation(current, ops)
    }
    fn merges_values(&self) -> bool {
        self.active().merges_values()
    }
    fn note_model_choice(&mut self) {
        if self.dfs.is_none() || self.probing {
            self.portfolio.note_model_choice();
        }
    }
    fn next_bool(&mut self, max: i32) -> bool {
        self.choice(2) && self.active_mut().next_bool(max)
    }
    fn next_int(&mut self, max: i32) -> i32 {
        if !self.choice(max.max(1) as usize) {
            return 0;
        }
        self.active_mut().next_int(max)
    }
    fn prepare_next_iteration(&mut self) -> bool {
        self.schedules += 1;
        self.operations = 0;
        if self.dfs.is_none() {
            return self.portfolio.prepare_next_iteration();
        }
        if self.probing {
            self.sample_cost = (self.portfolio.scheduled_steps() as u64).max(1);
            self.portfolio.prepare_next_iteration();
            self.probe_remaining = self.probe_remaining.saturating_sub(1);
            self.probing = self.probe_remaining > 0;
            return true;
        }
        self.dfs_bounds += usize::from(self.active().has_reached_max_steps());
        if self.interrupted {
            self.park(self.interruption_reason.unwrap_or("exhaustive resource limit reached"));
            return true;
        }
        let schedule_steps = self.active().scheduled_steps();
        let dfs = self.dfs.as_mut().unwrap();
        let more = dfs.prepare_next_iteration();
        let stats = dfs.exhaustive_stats().unwrap();
        // a program that does not repeat itself given the same choices cannot be exhausted
        let repeatable = dfs.replay_error().is_none();
        // liveness is decided once every part is done, from the record of the state graph
        let unrecorded = dfs.live_graph_unusable().map(str::to_string);
        if !more && stats.finished && self.dfs_bounds == 0 && unrecorded.is_none() && repeatable {
            self.complete = true;
            if !self.split {
                return false;
            }
            self.spare_work += self.work_deadline.saturating_sub(self.work);
            self.parked = Some(SearchStats { depth_bound_hits: 0, ..stats });
            self.graph = dfs.take_live_graph();
            self.end_search();
            return true;
        }
        if !more || self.dfs_bounds > 0 || !repeatable {
            let reason = if !repeatable {
                "execution did not repeat with the same choices".to_string()
            } else if self.dfs_bounds > 0 {
                "a schedule reached the depth bound".to_string()
            } else {
                format!(
                    "state exploration finished, but liveness remains unverified: {}",
                    unrecorded.as_deref().unwrap_or("the state graph was not recorded")
                )
            };
            self.park(&reason);
            return true;
        }
        let frontier = dfs.pending_alternatives();
        let initial_frontier = *self.window_frontier.get_or_insert(frontier);
        if self.window_work >= WINDOW {
            let states = stats.distinct_states.saturating_sub(self.window_states);
            let prunes = stats.pruned_schedules.saturating_sub(self.window_prunes);
            // A shrinking frontier, or graph closures at least half as frequent as
            // discoveries, supports continuing DFS. Novel states/coverage alone can grow
            // forever, but a finite state space that DFS is still discovering already
            // closes often (a lossy network: about 2 closures per 3 discoveries). The
            // local-step reduction runs through states without branching, where there is
            // nothing to close: with it, closures are held against the choice points
            // that branched.
            let discoveries = match self.local_steps {
                true => stats.branching_choices.saturating_sub(self.window_branches).min(states),
                false => states,
            };
            let closing = prunes > 0 && prunes.saturating_mul(2) >= discoveries;
            if closing {
                // Cache closures show convergence even if a narrow DFS frontier
                // fluctuates. Renew the stall budget while that evidence continues;
                // absolute state and retained-choice bounds still cap memory.
                let renewed = self.work.saturating_add(MAX_WORK);
                // the parts of a split search share the states they explored, so closure is
                // evidence for all of them: a part that has not seen any yet can draw on
                // it instead of giving up
                if self.split {
                    self.spare_work += renewed.saturating_sub(self.work_deadline);
                }
                self.work_deadline = renewed;
            }
            let shrinking = frontier < initial_frontier;
            let decrease = initial_frontier.saturating_sub(frontier) as u64;
            let remaining_work = self.work_deadline.saturating_sub(self.work).min(LOOKAHEAD_WORK);
            let affordable = decrease > 0
                && (frontier as u64).saturating_mul(self.window_work) <= decrease.saturating_mul(remaining_work);
            // A narrow frontier gets the bounded probe to reach deeper recovery
            // stages. A huge, slowly shrinking input range is still too expensive
            // when its observed closure rate cannot finish inside the work budget.
            if frontier > SMALL_FRONTIER && !closing && (!shrinking || !affordable) {
                self.park("large frontier was not converging within the exhaustive work budget");
            } else {
                self.window_frontier = Some(frontier);
                self.window_states = stats.distinct_states;
                self.window_prunes = stats.pruned_schedules;
                self.window_branches = stats.branching_choices;
                self.window_work = 0;
            }
        }
        if self.dfs.is_some()
            && self.portfolio.contention()
            && !self.complete
            && !self.probed
            && (self.work >= WINDOW || schedule_steps >= 64 || self.saw_bug)
        {
            // A bounded early probe catches scheduling shapes that DFS might only
            // reach late, without doubling every converging finite search.
            self.portfolio.begin_probe();
            self.probing = true;
            self.probed = true;
            self.probe_remaining = self.portfolio.probe_budget();
        } else if self.dfs.is_some() && self.probed && !self.complete {
            // A closing state cache does not bound the remaining schedule tree.
            // Continue sampling alongside DFS so it cannot monopolize all-bug search.
            // Until a schedule fails, the search is most likely proving the model safe:
            // sampling gets a quarter of the work, as when every schedule ran from the
            // start and one in four was a sample. A schedule that resumes at a saved
            // prefix executes few choices, a sample a whole schedule. After a failure,
            // samples find the other failures sooner: three after every three schedules
            // of the search, so half of all schedules.
            self.since_probe += 1;
            self.executed += RESUME_COST;
            // A model whose samples are long (a timer or a retry that goes on to the step
            // bound) would hardly be sampled by work alone, and samples reach its late
            // stages far sooner than the search does: at least one sample after every
            // `SAMPLE_FLOOR` schedules of the search.
            let due = match self.saw_bug {
                true => self.since_probe >= 3,
                false => self.executed >= 3 * self.sample_cost || self.since_probe >= SAMPLE_FLOOR,
            };
            if due {
                self.since_probe = 0;
                self.executed = 0;
                self.probing = true;
                // Once a concurrent execution has failed, proving correctness is
                // no longer the task. Favor complementary samples while retaining
                // DFS as a floor for failures that need systematic enumeration.
                self.probe_remaining = if self.saw_bug { 3 } else { 1 };
            }
        }
        true
    }
    fn scheduled_steps(&self) -> usize {
        self.active().scheduled_steps()
    }
    fn has_reached_max_steps(&self) -> bool {
        self.active().has_reached_max_steps()
    }
    fn is_fair(&self) -> bool {
        self.active().is_fair()
    }
    fn description(&self) -> String {
        "auto".into()
    }
    fn diverged(&self) -> bool {
        self.interrupted || self.active().diverged()
    }
    fn replay_error(&self) -> Option<String> {
        self.active().replay_error()
    }
    fn wants_minhash(&self) -> bool {
        self.active().wants_minhash()
    }
    fn wants_feedback(&self) -> bool {
        self.active().wants_feedback()
    }
    fn observe_timeline(&mut self, timeline: &str, minhash: &[i32], reached: &[(String, usize)], satisfied: &[String]) {
        self.active_mut().observe_timeline(timeline, minhash, reached, satisfied);
    }
    fn observe_progress(&mut self, new_coverage: usize, bug: Option<&str>) {
        self.saw_bug |= bug.is_some();
        self.active_mut().observe_progress(new_coverage, bug);
    }
    fn wants_frontiers(&self) -> bool {
        self.active().wants_frontiers()
    }
    fn observe_condition(&mut self, fun: u32, pc: usize, outcome: bool) {
        self.active_mut().observe_condition(fun, pc, outcome);
    }
    fn observe_frontier(&mut self, machine: u32, state: u32, event: u32) {
        self.active_mut().observe_frontier(machine, state, event);
    }
    fn coverage_epoch(&self) -> u64 {
        u64::from(self.dfs.is_none() || self.probing)
    }
    fn wants_state_hash(&self) -> bool {
        !self.interrupted && self.active().wants_state_hash()
    }
    fn observe_state(&mut self, hash: u64) -> bool {
        if self.probing {
            return true;
        }
        let Some(dfs) = self.dfs.as_mut() else {
            return true;
        };
        if dfs.exhaustive_stats().is_some_and(|s| s.distinct_states >= MAX_STATES) {
            self.interrupted = true;
            self.interruption_reason = Some("distinct state limit reached");
            return false;
        }
        dfs.observe_state(hash)
    }
    fn closed_cycle(&mut self) -> Option<super::exhaustive::Cycle> {
        if self.probing || self.interrupted {
            return None;
        }
        self.dfs.as_mut().and_then(|dfs| dfs.closed_cycle())
    }
    fn live_graph_step(&self) -> Option<usize> {
        if self.probing || self.interrupted {
            return None;
        }
        self.dfs.as_ref().and_then(|dfs| dfs.live_graph_step())
    }
    fn note_live_facts(&mut self, facts: super::fairness::LiveFacts) {
        if let Some(dfs) = self.dfs.as_mut().filter(|_| !self.probing) {
            dfs.note_live_facts(facts);
        }
    }
    fn take_live_graph(&mut self) -> Option<super::fairness::LiveGraph> {
        // only a complete search's record can decide liveness
        if !self.complete {
            return None;
        }
        self.graph.take().or_else(|| self.dfs.as_mut().and_then(|dfs| dfs.take_live_graph()))
    }
    fn exhaustive_stats(&self) -> Option<SearchStats> {
        self.dfs
            .as_ref()
            .and_then(|dfs| dfs.exhaustive_stats().map(|stats| (stats, dfs.pending_alternatives())))
            .map(|(stats, frontier)| SearchStats {
                finished: self.complete,
                depth_bound_hits: self.dfs_bounds,
                running: !self.complete,
                frontier,
                ..stats
            })
            .or_else(|| self.parked.clone())
    }
    fn search_complete(&self) -> bool {
        self.complete
    }
    fn share_states(&mut self) {
        match (self.unshared.take(), &mut self.dfs) {
            (Some(mut split), _) => split.share(),
            (None, Some(dfs)) => dfs.share_states(),
            (None, None) => {}
        }
    }
    fn settle_work(&mut self) -> (u64, u64) {
        let owed = if self.dfs.is_some() { self.work.saturating_sub(self.work_deadline) } else { 0 };
        (std::mem::take(&mut self.spare_work), owed)
    }
    fn grant_work(&mut self, work: u64) {
        self.work_deadline = self.work_deadline.saturating_add(work);
        if self.split && self.dfs.is_some() && self.work > self.work_deadline {
            self.park(OUT_OF_WORK);
        }
    }
    fn exhausting(&self) -> bool {
        self.dfs.is_some() && !self.complete
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timed_search_starts_with_feedback_and_does_not_claim_exhaustion() {
        let auto = AutoStrategy::new(7, 100, 100, false, false, None, false);
        assert!(auto.is_fair());
        assert!(auto.wants_feedback());
        assert!(!auto.wants_minhash());
        assert!(auto.exhaustive_stats().is_none());
        assert!(!auto.search_complete());
    }

    #[test]
    fn shrinking_finite_frontier_keeps_exhausting_past_the_probe_window() {
        let mut auto = AutoStrategy::new(7, 100, 100, false, true, None, false);
        let mut schedules = 0;
        loop {
            for _ in 0..8 {
                auto.next_bool(2);
            }
            schedules += 1;
            if !auto.prepare_next_iteration() {
                break;
            }
            assert!(!auto.is_fair(), "a converging small tree should keep DFS");
            assert!(schedules <= 256);
        }
        assert_eq!(schedules, 256);
        assert!(auto.work > WINDOW);
        assert!(auto.search_complete());
        assert!(auto.exhaustive_stats().unwrap().finished);
    }

    #[test]
    fn slowly_shrinking_large_input_range_hands_off_instead_of_enumerating_thousands() {
        let mut auto = AutoStrategy::new(7, 0, 100, false, true, None, false);
        for _ in 0..WINDOW {
            auto.next_int(10_000);
            assert!(auto.prepare_next_iteration());
            if auto.is_fair() {
                break;
            }
        }
        assert!(auto.is_fair());
        assert!(auto.work < MAX_WORK);
        assert!(!auto.exhaustive_stats().unwrap().finished);
    }

    #[test]
    fn oversized_choice_hands_off_between_schedules_and_releases_dfs() {
        let mut auto = AutoStrategy::new(7, 0, 100, false, true, None, false);
        assert!(!auto.is_fair());
        auto.next_int(MAX_ALTERNATIVES as i32 + 1);
        assert!(auto.diverged());
        assert!(!auto.is_fair(), "the interrupted schedule still belongs to DFS");
        assert!(auto.prepare_next_iteration());
        assert!(auto.is_fair());
        assert!(!auto.diverged());
        assert_eq!(auto.coverage_epoch(), 1);
        assert!(!auto.exhaustive_stats().unwrap().finished);
        for _ in 0..10 {
            auto.next_int(10);
            assert!(auto.prepare_next_iteration());
            assert!(auto.is_fair(), "parked DFS must never compete with feedback");
        }
    }

    #[test]
    fn ever_growing_input_tree_stalls_even_without_state_hashes_or_depth_bounds() {
        let mut auto = AutoStrategy::new(7, 0, 100, false, true, None, false);
        for _ in 0..2 {
            for _ in 0..WINDOW {
                auto.next_bool(2);
            }
            assert!(auto.prepare_next_iteration());
            if auto.is_fair() {
                break;
            }
        }
        assert!(auto.is_fair());
        assert!(!auto.exhaustive_stats().unwrap().finished);
    }
}
