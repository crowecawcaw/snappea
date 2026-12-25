//! Searching a test case in rounds, so that a result depends on the model, the options and
//! nothing else: not the machine, the number of threads or their timing.
//!
//! A search starts alone ([`FIRST_ROUND`]): most small tests end there. A longer one
//! splits into [`PARTS`] searches, always as many, whatever the number of threads. The
//! parts work in rounds. During a round a part sees only its own work and what every part
//! had shared before the round, and it stops after a set amount of counted work (see
//! [`super::effort`]). Between rounds the parts share the states they explored, and one
//! thread adds up what they found, in the order of the parts, and decides whether the
//! search goes on. Threads only decide which core runs a part.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use crate::checker::coverage::CoverageInfo;
use crate::checker::effort::{SearchLimits, SECOND};
use crate::checker::engine::{CheckResult, Checker, CheckerOptions, Ended, Exploration, Explorer, Output, Role, Round};
use crate::checker::exhaustive::{Shared, Split};
use crate::host::{Job, Threads};
use crate::sema::TestCase;

/// Searches a split search runs. More would use more cores for one test, and each would
/// learn less from its own schedules.
pub const PARTS: usize = 8;
/// What a search costs before it splits.
const FIRST_ROUND: u64 = SECOND / 50;
/// What a part's share of a round costs: at least this, so that meeting costs little.
const MIN_ROUND: u64 = SECOND / 1000;
/// At most this: parts explore the same states twice when they reach them in one round.
const MAX_ROUND: u64 = SECOND / 50;

/// Adds up the rounds of a search and decides when it ends.
struct Judge {
    limits: SearchLimits,
    /// Failures to find: 0 for all of them, counting repeats.
    max_bugs: usize,
    schedules: usize,
    cost: u64,
    /// Coverage features any schedule reached.
    seen: CoverageInfo,
    last_novel: usize,
    /// The signatures of the distinct failures found.
    bugs: Vec<String>,
    /// What the search had cost when it found the first.
    first_bug_cost: u64,
}

impl Judge {
    fn new(opts: &CheckerOptions) -> Judge {
        Judge {
            limits: opts.search,
            max_bugs: if opts.full_exploration { 0 } else { opts.max_bugs.max(1) },
            schedules: 0,
            cost: 0,
            seen: CoverageInfo::default(),
            last_novel: 0,
            bugs: Vec::new(),
            first_bug_cost: 0,
        }
    }

    /// Adds a round of every search still running; why the search ends, if it does.
    fn add(&mut self, rounds: &[Round]) -> Option<Ended> {
        let mut found = Vec::new();
        for r in rounds {
            for (n, features) in &r.novel {
                if self.seen.add_new(features) {
                    self.last_novel = self.schedules + n;
                }
            }
            self.schedules += r.schedules;
            self.cost += r.cost;
            found.extend(&r.bugs);
        }
        for signature in found {
            if !self.bugs.contains(signature) {
                if self.bugs.is_empty() {
                    self.first_bug_cost = self.cost;
                }
                self.bugs.push(signature.clone());
            }
        }
        let limits = &self.limits;
        let enough_bugs = self.max_bugs > 0 && self.bugs.len() >= self.max_bugs;
        let bugs_took_long = self.max_bugs > 0
            && !self.bugs.is_empty()
            && limits.more_bugs_cost > 0
            && self.cost >= self.first_bug_cost.saturating_add(self.first_bug_cost.max(limits.more_bugs_cost));
        if enough_bugs || bugs_took_long {
            Some(Ended::Bugs)
        } else if rounds.iter().any(|r| r.cancelled) {
            Some(Ended::Cancelled)
        } else if rounds.iter().all(|r| r.done) || rounds.iter().all(|r| r.complete) {
            Some(Ended::Finished)
        } else if !rounds.iter().any(|r| r.exhausting) && limits.settled(self.schedules, self.last_novel) {
            Some(Ended::Settled)
        } else if limits.max_cost > 0 && self.cost >= limits.max_cost {
            Some(Ended::CostLimit)
        } else {
            None
        }
    }

    /// Writes the totals into the result of the whole search.
    fn report(&self, ended: Ended, result: &mut CheckResult) {
        result.ended = ended;
        result.last_novel = self.last_novel;
    }

    /// What each part's share of the next round costs. It grows with the search, so that
    /// a long one seldom waits, and no round goes far past the limit.
    fn round_cost(&self) -> u64 {
        let parts = PARTS as u64;
        let cost = (self.cost / (64 * parts)).clamp(MIN_ROUND, MAX_ROUND);
        match self.limits.max_cost {
            0 => cost,
            max => cost.min(max.saturating_sub(self.cost) / parts).max(1),
        }
    }
}

/// Explores `tc` with one search on this thread.
pub(crate) fn run_alone(
    checker: &Checker,
    tc: &TestCase,
    opts: &CheckerOptions,
    out: &mut dyn Output,
) -> Result<Exploration, String> {
    let mut judge = Judge::new(opts);
    let mut explorer = Explorer::new(checker, tc, opts.clone(), Role { split: None, samples: true })?;
    // without limits to judge, the search ends itself
    let cost = if opts.search == SearchLimits::default() { 0 } else { FIRST_ROUND };
    let ended = loop {
        let ended = judge.add(&[explorer.round(cost, 0, out)]);
        out.progress(judge.schedules, judge.bugs.len());
        if let Some(ended) = ended {
            break ended;
        }
    };
    let mut part = explorer.finish();
    judge.report(ended, &mut part.result);
    Ok(part)
}

/// Whether a search with these options can split: its strategy gains from it, and nothing
/// follows its schedules one by one.
pub fn splits(opts: &CheckerOptions) -> bool {
    opts.strategy.explores_independently() && opts.replay.is_none() && !opts.verbose && !opts.log_every_schedule
}

impl Checker<'_> {
    /// Runs one test case as [`Checker::check`] does, on up to `workers` threads. The
    /// result is the same for every number of threads, unless [`Output::cancelled`] stops
    /// the search.
    ///
    /// ```
    /// use snappea::checker::{effort::Effort, engine::{Checker, CheckerOptions}, strategy::StrategyKind};
    /// use snappea::host::{Host, NativeHost};
    /// let mut files = snappea::syntax::SourceMap::new();
    /// files.add("m.p", "machine M { start state S { entry { if ($) { assert !$, \"two\"; } } } } test t [main=M]: {M};");
    /// let analysis = snappea::sema::compile(&files, &snappea::sema::Options::default()).unwrap();
    /// let test = &analysis.program.test_cases()[0];
    /// let opts = CheckerOptions {
    ///     strategy: StrategyKind::Auto,
    ///     iterations: 0,
    ///     search: Effort::Low.limits().test,
    ///     ..Default::default()
    /// };
    /// let result = Checker::new(&analysis.program)
    ///     .search(test, &opts, NativeHost::new().threads(), 4, &mut Vec::<String>::new())
    ///     .unwrap();
    /// assert_eq!(result.report.num_bugs, 1);
    /// ```
    pub fn search(
        &self,
        tc: &TestCase,
        opts: &CheckerOptions,
        threads: Option<Threads>,
        workers: usize,
        out: &mut dyn Output,
    ) -> Result<CheckResult, String> {
        // foreign functions belong to this thread's checker
        if !splits(opts) || self.foreign.is_some() {
            return self.check(tc, opts, out);
        }
        self.announce(tc, opts, out)?;
        let mut judge = Judge::new(opts);
        let mut first = Explorer::new(self, tc, opts.clone(), Role { split: None, samples: true })?;
        let ended = judge.add(&[first.round(FIRST_ROUND, 0, out)]);
        out.progress(judge.schedules, judge.bugs.len());
        let mut first = first.finish();
        if let Some(ended) = ended {
            judge.report(ended, &mut first.result);
            return Ok(self.finish(tc, opts, vec![first]));
        }
        first.superseded = true;
        let schedules = opts.iterations.saturating_sub(judge.schedules);
        let count = if schedules == 0 { PARTS } else { schedules.min(PARTS) };
        let parts = Parts { tc, opts, count, schedules, states: Arc::default() };
        let (ended, mut parts) = parts.run(self, &mut judge, threads, workers, out)?;
        judge.report(ended, &mut first.result);
        parts.insert(0, first);
        Ok(self.finish(tc, opts, parts))
    }
}

/// The parts of a split search.
struct Parts<'a> {
    tc: &'a TestCase,
    opts: &'a CheckerOptions,
    count: usize,
    /// Schedules the parts explore between them; 0 = unbounded.
    schedules: usize,
    states: Arc<Shared>,
}

/// What the parts do next.
#[derive(Clone)]
struct Orders {
    cost: u64,
    /// Exhaustive work each part may do beyond its own (see [`Pool`]).
    granted: Vec<u64>,
    ended: Option<Ended>,
}

/// Exhaustive work that parts left over, for those that ran out of their own.
#[derive(Default)]
struct Pool(u64);

impl Pool {
    fn grant(&mut self, rounds: &[Round]) -> Vec<u64> {
        self.0 = rounds.iter().fold(self.0, |sum, r| sum.saturating_add(r.spare_work));
        rounds
            .iter()
            .map(|r| {
                // some of what it needs would not keep a part from giving up
                let granted = if r.owed_work <= self.0 { r.owed_work } else { 0 };
                self.0 -= granted;
                granted
            })
            .collect()
    }
}

/// Where the threads of a split search meet.
struct Meeting {
    barrier: Barrier,
    rounds: Vec<Mutex<Round>>,
    orders: Mutex<Orders>,
    explored: Vec<Mutex<Option<Exploration>>>,
}

/// The [`Judge`] of a split search, and what it needs to give [`Orders`].
struct Leader<'j> {
    judge: &'j mut Judge,
    pool: Pool,
    /// Per part and round: its schedules before the round, and those of the whole search
    /// before this part's share of the round.
    numbers: Vec<Vec<(usize, usize)>>,
}

impl Leader<'_> {
    fn decide(&mut self, rounds: &[Round]) -> Orders {
        let mut before = self.judge.schedules;
        for (numbers, r) in self.numbers.iter_mut().zip(rounds) {
            numbers.push((r.start, before));
            before += r.schedules;
        }
        let ended = self.judge.add(rounds);
        Orders { cost: self.judge.round_cost(), granted: self.pool.grant(rounds), ended }
    }

    /// The number in the whole search of schedule `n` of part `part`.
    fn number(&self, part: usize, n: usize) -> usize {
        let numbers = &self.numbers[part];
        let (start, before) = numbers[numbers.partition_point(|(start, _)| *start < n) - 1];
        before + (n - start)
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Parts<'_> {
    fn options(&self, part: usize) -> CheckerOptions {
        // as upstream's `TestingProcess` derives a seed from its process id
        let seed = self.opts.seed.wrapping_add(673 * (part as u32 + 1));
        let extra = usize::from(part < self.schedules % self.count);
        CheckerOptions { seed, iterations: self.schedules / self.count + extra, ..self.opts.clone() }
    }

    /// Runs the parts until `judge` ends the search: why, and what each explored.
    fn run(
        &self,
        checker: &Checker,
        judge: &mut Judge,
        threads: Option<Threads>,
        workers: usize,
        out: &mut dyn Output,
    ) -> Result<(Ended, Vec<Exploration>), String> {
        let threads = threads.map(|t| (t, workers.min(self.count))).filter(|(_, n)| *n > 1);
        let count = threads.map_or(1, |(_, n)| n);
        let first = Orders { cost: judge.round_cost(), granted: vec![0; self.count], ended: None };
        let meeting = Meeting {
            barrier: Barrier::new(count),
            rounds: (0..self.count).map(|_| Mutex::default()).collect(),
            orders: Mutex::new(first),
            explored: (0..self.count).map(|_| Mutex::default()).collect(),
        };
        let mut leader = Leader { judge, pool: Pool::default(), numbers: vec![Vec::new(); self.count] };
        match threads {
            None => self.work(checker, (0, 1), &meeting, Some(&mut leader), &mut Quiet(out))?,
            Some((threads, _)) => self.run_threads(checker, threads, count, &meeting, &mut leader, out)?,
        }
        let ended = lock(&meeting.orders).ended.expect("the parts stop when the search ends");
        let explored = meeting.explored.into_iter().enumerate().map(|(i, part)| {
            let mut part = part.into_inner().unwrap_or_else(PoisonError::into_inner).expect("every part ends");
            for (n, _) in &mut part.bugs {
                *n = leader.number(i, *n);
            }
            if let Some(stats) = &mut part.result.exhaustive {
                // parts can reach a state in the same round: count it once
                stats.distinct_states = if i == 0 { self.states.len() } else { 0 };
                stats.auto_handoffs.iter_mut().for_each(|h| h.part = i + 1);
            }
            part
        });
        Ok((ended, explored.collect()))
    }

    fn run_threads(
        &self,
        checker: &Checker,
        threads: Threads,
        count: usize,
        meeting: &Meeting,
        leader: &mut Leader,
        out: &mut dyn Output,
    ) -> Result<(), String> {
        let (prog, code_coverage) = (checker.prog, !checker.code.probes.is_empty());
        let stop = AtomicBool::new(false);
        let failed = Mutex::new(None);
        let (tx, rx) = mpsc::channel();
        let mut leader = Some(leader);
        let jobs: Vec<Job<'_>> = (0..count)
            .map(|index| {
                let mut out = Remote { tx: tx.clone(), stop: &stop };
                let (leader, failed) = (leader.take(), &failed);
                Box::new(move || {
                    let checker = if code_coverage { Checker::with_code_coverage(prog) } else { Checker::new(prog) };
                    if let Err(e) = self.work(&checker, (index, count), meeting, leader, &mut out) {
                        *lock(failed) = Some(e);
                    }
                }) as Job<'_>
            })
            .collect();
        drop(tx);
        (threads.run)(jobs, &mut || loop {
            match rx.recv_timeout(Duration::from_millis(20)) {
                Ok((schedules, bugs)) => out.progress(schedules, bugs),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            if !stop.load(Ordering::Relaxed) && out.cancelled() {
                stop.store(true, Ordering::Relaxed);
            }
        });
        failed.into_inner().unwrap_or_else(PoisonError::into_inner).map_or(Ok(()), Err)
    }

    /// Runs the parts of thread `index` of `count`; one thread also has the `leader`.
    fn work(
        &self,
        checker: &Checker,
        (index, count): (usize, usize),
        meeting: &Meeting,
        mut leader: Option<&mut Leader>,
        out: &mut dyn Output,
    ) -> Result<(), String> {
        let _leave = Leave(&meeting.barrier);
        let mut mine = Vec::new();
        for part in (index..self.count).step_by(count) {
            // every part walks the top of the exhaustive search alike
            let split = Split::new(self.count, part, self.opts.seed, self.states.clone());
            let role = Role { split: Some(split), samples: false };
            mine.push((part, Explorer::new(checker, self.tc, self.options(part), role)?));
        }
        loop {
            let orders = lock(&meeting.orders).clone();
            if orders.ended.is_some() {
                break;
            }
            for (part, explorer) in &mut mine {
                let round = explorer.round(orders.cost, orders.granted[*part], out);
                *lock(&meeting.rounds[*part]) = round;
            }
            // no part may see what another shares while it still runs its round
            if !meeting.barrier.wait() {
                return Ok(());
            }
            for (_, explorer) in &mut mine {
                explorer.share();
            }
            if let Some(leader) = leader.as_mut() {
                let rounds: Vec<Round> = meeting.rounds.iter().map(|r| std::mem::take(&mut *lock(r))).collect();
                *lock(&meeting.orders) = leader.decide(&rounds);
                out.progress(leader.judge.schedules, leader.judge.bugs.len());
            }
            if !meeting.barrier.wait() {
                return Ok(());
            }
        }
        for (part, explorer) in mine {
            *lock(&meeting.explored[part]) = Some(explorer.finish());
        }
        Ok(())
    }
}

/// The output of a part on the calling thread: the console follows the whole search, not
/// the schedules of its parts.
struct Quiet<'o>(&'o mut dyn Output);

impl Output for Quiet<'_> {
    fn line(&mut self, _: &str) {}
    fn error(&mut self, _: &str) {}
    fn cancelled(&mut self) -> bool {
        self.0.cancelled()
    }
    fn progress(&mut self, schedules: usize, bugs: usize) {
        self.0.progress(schedules, bugs);
    }
}

/// The output of a part on another thread.
struct Remote<'s> {
    tx: mpsc::Sender<(usize, usize)>,
    stop: &'s AtomicBool,
}

impl Output for Remote<'_> {
    fn line(&mut self, _: &str) {}
    fn error(&mut self, _: &str) {}
    fn cancelled(&mut self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
    fn progress(&mut self, schedules: usize, bugs: usize) {
        let _ = self.tx.send((schedules, bugs));
    }
}

/// `std::sync::Barrier`, except that a thread can leave: when one panics, the others must
/// not wait for it.
struct Barrier {
    count: usize,
    /// How often all threads met.
    met: AtomicU64,
    state: Mutex<Waiting>,
    changed: Condvar,
}

#[derive(Default)]
struct Waiting {
    threads: usize,
    left: bool,
}

impl Barrier {
    /// How often a thread looks before it sleeps, some 100 microseconds: the parts end their
    /// rounds about together, and a small proof takes many short rounds.
    const SPINS: u32 = 5_000;

    fn new(count: usize) -> Barrier {
        Barrier { count, met: AtomicU64::new(0), state: Mutex::default(), changed: Condvar::new() }
    }

    /// Waits for all threads: false when one left instead.
    fn wait(&self) -> bool {
        let mut state = lock(&self.state);
        let met = self.met.load(Ordering::Acquire);
        state.threads += 1;
        if state.threads == self.count {
            state.threads = 0;
            self.met.store(met + 1, Ordering::Release);
            self.changed.notify_all();
            return true;
        }
        drop(state);
        for _ in 0..Self::SPINS {
            if self.met.load(Ordering::Acquire) != met {
                return true;
            }
            std::hint::spin_loop();
        }
        let mut state = lock(&self.state);
        while self.met.load(Ordering::Acquire) == met && !state.left {
            state = self.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
        }
        self.met.load(Ordering::Acquire) != met
    }
}

/// Leaves the barrier when dropped.
struct Leave<'b>(&'b Barrier);

impl Drop for Leave<'_> {
    fn drop(&mut self) {
        lock(&self.0.state).left = true;
        self.0.changed.notify_all();
    }
}
