//! Groups undetected mutants by a behavior each of them stops from happening: a machine
//! handling an event in a state, or entering a state, that the unchanged model's schedules
//! do and the mutant's never do. Survivors that share one such behavior usually point at
//! one missing check (no test case requires the read to complete), so they are reported
//! together. The evidence is sampled: it says what the schedules ran, not what the model
//! can do.
use std::collections::BTreeSet;

use rustc_hash::FxHashMap;

use crate::checker::code_coverage::Hits;
use crate::checker::engine::{Checker, CheckerOptions};
use crate::checker::mutation::{self, Mutant};
use crate::host::Host;
use crate::sema::{EventId, Program, StateId, TestCase};

use super::mutation::Deadline;

/// Schedules each run that collects behaviors explores.
const SCHEDULES: usize = 64;

/// Undetected mutants that each stop the same behavior from happening.
#[derive(Debug, Clone)]
pub struct SurvivorGroup {
    /// What none of the members' schedules did, though the unchanged model's did, e.g.
    /// `Reader entered 'Done'`; the behavior they share first.
    pub missing: Vec<String>,
    /// Indices into the report's mutants, the representative first: the member that
    /// stops the fewest behaviors, the change closest to the missing one.
    pub members: Vec<usize>,
    /// The test cases that ran the members.
    pub tests: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Behavior {
    Enters(StateId),
    Handles(StateId, EventId),
}

impl Behavior {
    fn describe(self, prog: &Program) -> String {
        let (s, e) = match self {
            Behavior::Enters(s) => (s, None),
            Behavior::Handles(s, e) => (s, Some(e)),
        };
        let st = prog.state(s);
        let machine = &prog.machine(st.machine).name;
        match e {
            None => format!("{} entered '{}'", machine, st.name),
            Some(e) => format!("{} handled {} in '{}'", machine, prog.event(e).name, st.name),
        }
    }
}

/// Why [`behaviors`] has none.
enum NoBehaviors {
    /// The deadline came first.
    Cancelled,
    /// The checker could not run the test case, or recorded no coverage.
    Failed,
}

/// The behaviors of `prog`'s schedules of `tc`.
fn behaviors(
    prog: &Program,
    tc: &TestCase,
    opts: &CheckerOptions,
    out: &mut Deadline,
) -> Result<BTreeSet<Behavior>, NoBehaviors> {
    let checker = Checker::with_code_coverage(prog);
    let res = checker.check(tc, opts, out).map_err(|_| NoBehaviors::Failed)?;
    if res.cancelled {
        return Err(NoBehaviors::Cancelled);
    }
    let info = res.coverage.ok_or(NoBehaviors::Failed)?;
    let tables = checker.coverage_tables();
    let node: FxHashMap<u32, StateId> =
        (0..prog.states.len() as u32).map(|i| (tables.plain(StateId(i)), StateId(i))).collect();
    let machine = |s: StateId| !prog.machine(prog.state(s).machine).is_spec();
    let mut found: BTreeSet<Behavior> = info.machine_states.iter().map(|&s| Behavior::Enters(s)).collect();
    for &(n, e) in &info.received {
        // received pairs also hold markers that are not events (a default handler)
        if (e as usize) >= prog.events.len() {
            continue;
        }
        if let Some(&s) = node.get(&n).filter(|&&s| machine(s)) {
            found.insert(Behavior::Handles(s, EventId(e)));
        }
    }
    Ok(found)
}

/// Groups the undetected mutants `candidates` (each with the test cases that ran it) by
/// a behavior they stop (see the module comment). A mutant that stops nothing, or
/// nothing another one stops, is left out. `None` when the deadline comes first, and
/// empty when the checker cannot run a test case: a partial grouping would hide which
/// survivors share a cause.
#[allow(clippy::too_many_arguments)]
pub(super) fn group(
    host: &dyn Host,
    deadline: f64,
    prog: &Program,
    mutants: &[Mutant],
    candidates: &[(usize, &[String])],
    passed: &[(TestCase, Hits)],
    opts: &[CheckerOptions],
) -> Option<Vec<SurvivorGroup>> {
    if candidates.len() < 2 {
        return Some(Vec::new());
    }
    let mut out = Deadline { host, deadline };
    let run_opts = |t: usize, seed: u32| CheckerOptions {
        iterations: SCHEDULES,
        activity_coverage: true,
        seed,
        max_bugs: 1,
        ..opts[t].clone()
    };
    let index = |name: &String| passed.iter().position(|(tc, _)| &tc.name == name);
    // what the unchanged model does on two seeds, so a behavior one sample happened to
    // miss is not taken for one a change stopped
    let mut base: FxHashMap<usize, BTreeSet<Behavior>> = FxHashMap::default();
    for t in candidates.iter().flat_map(|(_, tests)| tests.iter()).filter_map(index) {
        if base.contains_key(&t) {
            continue;
        }
        let tc = &passed[t].0;
        let a = behaviors(prog, tc, &run_opts(t, opts[t].seed), &mut out);
        let b = behaviors(prog, tc, &run_opts(t, opts[t].seed.wrapping_add(1)), &mut out);
        let (a, b) = match (a, b) {
            (Ok(a), Ok(b)) => (a, b),
            (Err(NoBehaviors::Cancelled), _) | (_, Err(NoBehaviors::Cancelled)) => return None,
            _ => return Some(Vec::new()),
        };
        base.insert(t, a.intersection(&b).copied().collect());
    }
    let mut lost: Vec<(usize, BTreeSet<Behavior>)> = Vec::new();
    for &(i, tests) in candidates {
        let changed = mutation::apply(prog, &mutants[i]);
        let mut stopped = BTreeSet::new();
        for t in tests.iter().filter_map(index) {
            let seen = match behaviors(&changed, &passed[t].0, &run_opts(t, opts[t].seed), &mut out) {
                Ok(seen) => seen,
                Err(NoBehaviors::Cancelled) => return None,
                Err(NoBehaviors::Failed) => return Some(Vec::new()),
            };
            stopped.extend(base[&t].difference(&seen).copied());
        }
        if !stopped.is_empty() {
            lost.push((i, stopped));
        }
    }
    let tests_of = |i: usize| candidates.iter().find(|(c, _)| *c == i).map_or(&[][..], |(_, t)| *t);
    let mut groups = Vec::new();
    while lost.len() >= 2 {
        let mut count: std::collections::BTreeMap<Behavior, usize> = Default::default();
        for (_, stopped) in &lost {
            for &b in stopped {
                *count.entry(b).or_default() += 1;
            }
        }
        let Some((shared, n)) = count.into_iter().max_by_key(|&(b, n)| (n, std::cmp::Reverse(b))) else { break };
        if n < 2 {
            break;
        }
        let (mut members, rest): (Vec<_>, Vec<_>) = lost.into_iter().partition(|(_, s)| s.contains(&shared));
        lost = rest;
        members.sort_by(|(a, sa), (b, sb)| {
            (sa.len(), &mutants[*a].file, mutants[*a].line).cmp(&(sb.len(), &mutants[*b].file, mutants[*b].line))
        });
        let mut common = members[0].1.clone();
        for (_, s) in &members[1..] {
            common.retain(|b| s.contains(b));
        }
        common.remove(&shared);
        // the rest by location, as the report lists mutants
        members[1..].sort_by(|(a, _), (b, _)| {
            (&mutants[*a].file, mutants[*a].line).cmp(&(&mutants[*b].file, mutants[*b].line))
        });
        let missing = std::iter::once(shared).chain(common).map(|b| b.describe(prog)).collect();
        let tests: BTreeSet<String> = members.iter().flat_map(|(i, _)| tests_of(*i).iter().cloned()).collect();
        groups.push(SurvivorGroup {
            missing,
            members: members.into_iter().map(|(i, _)| i).collect(),
            tests: tests.into_iter().collect(),
        });
    }
    Some(groups)
}
