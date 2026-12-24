//! How much a check searches, counted rather than timed.
//!
//! A limit in seconds makes a result depend on the machine and on what else it runs. The
//! limits here count what a search executes: schedules, scheduling steps, interpreter
//! instructions and collection elements copied or hashed. The same search costs the same
//! everywhere; only the time it takes differs.

/// The unit of [`cost`]: about a nanosecond of one core of a 2025 cloud machine. The
/// weights were fitted to 56 test cases of 22 models. They are fixed: measuring them at
/// run time would make results depend on the machine again.
pub const SECOND: u64 = 1_000_000_000;
/// Setting up a schedule and judging what it reached.
const SCHEDULE: u64 = 11_500;
/// Choosing what runs next.
const STEP: u64 = 55;
/// One unit of interpreter work (see [`RunLimits::max_work_per_step`](super::runtime::RunLimits::max_work_per_step)).
const INSTRUCTION: u64 = 10;
/// One element of a sequence, set or map copied because another value shares it.
const COPIED: u64 = 40;
/// One word of program state hashed. A typical state is part of [`STEP`].
const HASHED: u64 = 1;

/// Compiling one instruction of a mutant.
const COMPILED: u64 = 100;

/// What compiling a program of `instructions` costs: with few schedules a mutant, much of
/// what mutation testing does.
pub(crate) fn compile_cost(instructions: usize) -> u64 {
    COMPILED * instructions as u64
}

/// What one schedule executed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Executed {
    pub steps: u64,
    pub instructions: u64,
    pub copied: u64,
    pub hashed: u64,
}

impl Executed {
    pub(crate) fn cost(self) -> u64 {
        SCHEDULE
            + STEP * self.steps
            + INSTRUCTION.saturating_mul(self.instructions)
            + COPIED * self.copied
            + HASHED * self.hashed
    }
}

/// When a search has done enough, in counts only. 0 is no limit for each of them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SearchLimits {
    /// Most the search costs (see [`SECOND`]).
    pub max_cost: u64,
    /// The search settles after this many schedules, if the last new behavior came early
    /// enough (see [`SearchLimits::settled`]).
    pub settle_floor: usize,
    /// How many times the schedules up to the last new behavior a settled search ran.
    pub settle_factor: usize,
    /// Least the search for further failures costs after the first (see
    /// [`CheckerOptions::max_bugs`](super::engine::CheckerOptions::max_bugs)). It costs as
    /// much as finding the first did, if that is more.
    pub more_bugs_cost: u64,
}

impl SearchLimits {
    /// Whether a search of `schedules` schedules, the last one with new behavior being
    /// `last_novel`, would mostly repeat what it found.
    ///
    /// ```
    /// use snappea::checker::effort::Effort;
    /// let limits = Effort::Medium.limits().test;
    /// assert!(limits.settled(500, 100));
    /// assert!(!limits.settled(500, 400)); // still finding new behavior
    /// ```
    pub fn settled(&self, schedules: usize, last_novel: usize) -> bool {
        self.settle_floor > 0
            && schedules >= self.settle_floor
            && schedules >= self.settle_factor.saturating_mul(last_novel)
    }
}

/// How hard `snappea check` searches (`--effort`). Each level is a fixed amount of work,
/// so a result does not depend on the machine.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Effort {
    /// While editing a model.
    Low,
    /// Before a change is done, and in CI.
    #[default]
    Medium,
    /// Nightly, or before relying on a critical design.
    High,
}

/// What an [`Effort`] allows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EffortLimits {
    /// For each test case.
    pub test: SearchLimits,
    /// Most mutation testing costs, all mutants together.
    pub mutation_cost: u64,
    /// Most schedules an undetected mutant gets on each test case, if they are more than
    /// the detected mutants needed. A mutant a test case detects only in a rare order
    /// needs them, or it would be reported as a missing check.
    pub mutant_schedules: usize,
    /// Most those further schedules cost, all mutants together.
    pub deepen_cost: u64,
}

impl Effort {
    pub const ALL: [Effort; 3] = [Effort::Low, Effort::Medium, Effort::High];

    pub fn name(self) -> &'static str {
        match self {
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
        }
    }

    pub fn parse(name: &str) -> Option<Effort> {
        Effort::ALL.into_iter().find(|e| e.name() == name)
    }

    /// The next level up, if there is one.
    pub fn next(self) -> Option<Effort> {
        match self {
            Effort::Low => Some(Effort::Medium),
            Effort::Medium => Some(Effort::High),
            Effort::High => None,
        }
    }

    pub fn limits(self) -> EffortLimits {
        let (floor, factor, test, mutation, mutant_schedules) = match self {
            Effort::Low => (200, 2, 3, 20, 0),
            Effort::Medium => (500, 3, 15, 120, 5_000),
            Effort::High => (2_000, 5, 150, 1_200, 50_000),
        };
        EffortLimits {
            test: SearchLimits {
                max_cost: test * SECOND,
                settle_floor: floor,
                settle_factor: factor,
                more_bugs_cost: SECOND,
            },
            mutation_cost: mutation * SECOND,
            mutant_schedules,
            deepen_cost: mutation * SECOND / 10,
        }
    }
}
