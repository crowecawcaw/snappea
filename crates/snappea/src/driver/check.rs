//! Checking test cases: the configuration, reading and type-checking the sources, running
//! the checker (on several threads when the host has them), replaying a schedule, and the
//! output files and console report of a run.
//!
//! The steps follow upstream's `TestingProcess` and `TestingEngine`: they print upstream's
//! progress and statistics and, with [`Style::Upstream`], write the output folder upstream's
//! `p check` writes. Both command lines, `snappea check` and `snappea-compat check`, are built on
//! these steps; `snappea` shows the progress only with `--verbose`.

use std::path::{Path, PathBuf};

use crate::checker::effort::{Effort, SearchLimits};
use crate::checker::engine::{CheckResult, Checker, CheckerOptions, Ended, Output};
use crate::checker::strategy::{ScheduleTrace, StrategyKind};

use crate::driver::format_0_00;
use crate::driver::progress::{Phase, Position, Tracker};
use crate::host::{full_path, report_and_exit, report_and_exit_hint, write_output, Color, Exit, Host, HostExt, Stream};
use crate::project::{self, Sources};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    BugFinding,
    PEx,
}

impl Mode {
    fn name(self) -> &'static str {
        match self {
            Mode::BugFinding => "BugFinding",
            Mode::PEx => "PEx",
        }
    }
}

/// Which tool's output a run produces.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Style {
    /// Upstream's `p check`: `<out>/[<test>/]<Mode>/` with `<project>_0_<n>.schedule`,
    /// `.txt`, `.trace.json`, `<project>.coverage.txt`, `.sci` and
    /// `<project>_pchecker_summary.txt`, the ten previous runs kept as `<Mode>0`..`<Mode>9`,
    /// and elapsed times printed unrounded.
    #[default]
    Upstream,
    /// `snappea check`: `<out>/<test>/` with fixed names (`bug.schedule`, `bug.txt`,
    /// `bug.trace.json`, `scenario_coverage.json`), replaced by each run. Coverage and the
    /// summary go to the console only (no `coverage.txt`, `summary.txt` or `.sci` file).
    Snappea,
}

/// The files a [`Style::Snappea`] run may write, removed before each run (with those
/// earlier versions wrote).
const SNAPPEA_FILES: &[&str] = &[
    "bug.txt",
    "bug.trace.json",
    "bug.trace.xml",
    "bug.schedule",
    "verbose.trace.json",
    "schedules.json",
    "coverage.txt",
    "summary.txt",
    crate::driver::scenario::SNAPPEA_FILE_NAME,
];

/// The schedules `snappea check -v` keeps in `verbose.trace.json`: each takes about 100 KB
/// of memory until the check ends.
pub const VERBOSE_TRACE_SCHEDULES: usize = 500;

/// How to check a project (upstream: `CheckerConfiguration`).
#[derive(Debug, Clone)]
pub struct CheckConfig {
    /// Output folder layout and console details.
    pub style: Style,
    /// Where the P sources come from.
    pub input: project::Input,
    /// The project, resolved from `input`.
    pub project_name: String,
    pub p_files: Vec<PathBuf>,
    pub foreign_files: Vec<PathBuf>,
    /// Check the P model even though the project lists foreign files, which snappea cannot
    /// run. Without it, [`Style::Snappea`] rejects such a project.
    pub ignore_foreign_files: bool,
    pub output_path: String,
    /// Output directory with a trailing separator, as upstream builds it.
    pub output_directory: String,
    /// Names the output folder. PEx's exhaustive search is set by `strategy`, as
    /// `snappea-compat check --mode pex` does.
    pub mode: Mode,
    pub test_case_name: String,
    pub strategy: StrategyKind,
    pub strategy_bound: usize,
    pub iterations: usize,
    /// When a test case's search has done enough, in counted work.
    pub search: SearchLimits,
    /// Threads to use; `None` = one per CPU core. Results do not depend on it.
    pub workers: Option<usize>,
    /// The seed of the search; `None` draws one.
    pub seed: Option<u32>,
    /// Artifact subdirectory for a repeated expected-bug check.
    pub seed_artifact: Option<u32>,
    pub full_exploration: bool,
    /// Distinct failures to collect per test case (`snappea check --max-bugs`; see
    /// [`CheckerOptions::max_bugs`]). [`Style::Snappea`] only: upstream's output stops at
    /// the first bug.
    pub max_bugs: usize,
    pub steps: crate::checker::runtime::StepBounds,
    pub fail_on_max_steps: bool,
    /// Steps a spec may stay hot before it is a liveness bug; `None` is half of
    /// `max_fair_steps`. A replay takes it from the schedule.
    pub liveness_threshold: Option<usize>,
    /// Time limit for each test case in seconds, as `p check --timeout`.
    pub timeout: Option<u32>,
    /// When the whole command must end ([`Host::now`]). Reaching it is a failure: a result
    /// it cut short would depend on the machine.
    pub deadline: Option<f64>,
    pub verbose: bool,
    /// `--xml-trace`: also write the buggy schedule's `.trace.xml`.
    pub xml_trace: bool,
    /// Include execution-time source and value captures for visual replay.
    pub inspection_trace: bool,
    pub timeline: crate::checker::timeline::TimelineConfig,
    /// `--replay`: the schedule file to replay.
    pub schedule_file: Option<String>,
    /// Latency profiles and the profile to use (time tracking, see `design/time`).
    pub latency: Option<std::sync::Arc<crate::checker::time::ProfileSet>>,
    pub latency_profile: Option<String>,
    /// Time-aware scheduling.
    pub timed: bool,
    /// Record which statements, branches and handlers run ([`CaseOutcome::code_coverage`]).
    pub code_coverage: bool,
    /// Report what the driver did in every schedule ([`CaseOutcome::driver`]).
    pub driver_limits: bool,
    /// Send progress snapshots to [`Host::progress`] while checking, for the test case at
    /// this position of the run (and during mutation testing). `None` sends none.
    pub progress: Option<Position>,
}

/// Distinct failures `snappea check` collects per test case without `--max-bugs`.
pub const MAX_BUGS: usize = 3;

/// How `snappea check` runs its test cases together, beyond how each one is checked.
#[derive(Debug, Clone, Default)]
pub struct SuiteConfig {
    /// Whether lint findings, coverage gaps and undetected mutants fail the check.
    pub gates: Gates,
    /// How hard the check searches: its test cases (see [`CheckConfig::search`]) and mutants.
    pub effort: Effort,
    /// Seeds to check an expected-bug test case with, each expected to fail.
    pub expected_bug_seeds: Vec<u32>,
    /// Report every lint suppression, used or not.
    pub list_suppressions: bool,
}

/// What a check does with what it finds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    /// Report the findings and fail the check.
    Deny,
    /// Report the findings as warnings; the check goes on and they do not change the
    /// exit status.
    Warn,
}

/// The [`Gate`] for each check that runs alongside schedule exploration. The CLI sets
/// them with `--warn <check>` and `--deny <check>`.
///
/// ```
/// use snappea::driver::check::{Gate, Gates};
/// let mut gates = Gates::default();
/// gates.set("lint", Gate::Warn).unwrap(); // explore a model before fixing its lints
/// assert_eq!(gates.lint, Gate::Warn);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gates {
    /// Lint findings (default: deny). Suppress intended ones in the source.
    pub lint: Gate,
    /// Required coverage not reached (default: deny).
    pub coverage: Gate,
    /// Undetected mutants whose change a spec or another machine could see (default: deny).
    pub mutation: Gate,
    /// Also fail on mutants that mutation testing left untested, e.g. at its effort limit
    /// (default: off). [`Gates::set`] turns it on with [`Gate::Deny`] for `mutation`.
    pub mutation_complete: bool,
    /// Also run the other mutants and report advisory lint findings, and fail on them
    /// (`--strict`; default: off, so they are neither run nor shown).
    pub strict: bool,
}

impl Default for Gates {
    fn default() -> Gates {
        Gates { lint: Gate::Deny, coverage: Gate::Deny, mutation: Gate::Deny, mutation_complete: false, strict: false }
    }
}

impl Gates {
    /// The check names [`Gates::set`] accepts, besides `all`.
    pub const CHECKS: [&'static str; 3] = ["lint", "coverage", "mutation"];

    /// Sets the gate of the check called `name`, or of every check for `all`. Denying
    /// `mutation` this way also fails on untested mutants ([`Gates::mutation_complete`]).
    pub fn set(&mut self, name: &str, gate: Gate) -> Result<(), String> {
        match name {
            "lint" => self.lint = gate,
            "coverage" => self.coverage = gate,
            "mutation" => self.mutation = gate,
            "all" => (self.lint, self.coverage, self.mutation) = (gate, gate, gate),
            _ => return Err(format!("unknown check '{}': use {} or all", name, Self::CHECKS.join(", "))),
        }
        if name == "mutation" || name == "all" {
            self.mutation_complete = gate == Gate::Deny;
        }
        Ok(())
    }
}

impl CheckConfig {
    /// Checks as `p check` does: upstream's output layout, one random schedule, one worker.
    ///
    /// ```
    /// let cfg = snappea::driver::check::CheckConfig::upstream(); // bug traces go to PCheckerOutput/
    /// assert_eq!(cfg.iterations, 1);
    /// ```
    pub fn upstream() -> CheckConfig {
        CheckConfig {
            style: Style::Upstream,
            input: Default::default(),
            project_name: project::DEFAULT_NAME.into(),
            p_files: Vec::new(),
            foreign_files: Vec::new(),
            ignore_foreign_files: false,
            output_path: "PCheckerOutput".into(),
            output_directory: String::new(),
            mode: Mode::BugFinding,
            test_case_name: String::new(),
            strategy: StrategyKind::Random,
            strategy_bound: 0,
            iterations: 1,
            search: SearchLimits::default(),
            workers: Some(1),
            seed: None,
            seed_artifact: None,
            full_exploration: false,
            max_bugs: 1,
            steps: Default::default(),
            fail_on_max_steps: false,
            liveness_threshold: None,
            timeout: None,
            deadline: None,
            verbose: false,
            xml_trace: false,
            inspection_trace: false,
            timeline: Default::default(),
            schedule_file: None,
            latency: None,
            latency_profile: None,
            timed: false,
            code_coverage: false,
            driver_limits: false,
            progress: None,
        }
    }

    /// Checks as `snappea check` does: its output layout, the automatic strategy with
    /// the limits of [`Effort::Medium`] and seed 1, coverage and driver reports, up to [`MAX_BUGS`] failures, and `<IncludeProject>` paths resolved against
    /// the including project file.
    pub fn snappea() -> CheckConfig {
        let mut cfg = CheckConfig {
            style: Style::Snappea,
            search: Effort::default().limits().test,
            seed: Some(1),
            workers: None,
            code_coverage: true,
            driver_limits: true,
            strategy: StrategyKind::Auto,
            iterations: 0,
            max_bugs: MAX_BUGS,
            ..CheckConfig::upstream()
        };
        cfg.input.includes = crate::project::pproj::Includes::FromProject;
        cfg
    }
}

/// Resolves `cfg.input` to the project name and files.
pub fn resolve_sources(host: &mut dyn Host, cfg: &mut CheckConfig) -> Result<(), Exit> {
    let resolved = project::resolve(host, &cfg.input)?;
    cfg.project_name = resolved.project_name;
    cfg.p_files = resolved.p_files;
    cfg.foreign_files = resolved.foreign_files;
    Ok(())
}

/// Reads and parses a latency profile file (time tracking).
pub fn load_latency(host: &mut dyn Host, file: &str) -> Result<std::sync::Arc<crate::checker::time::ProfileSet>, Exit> {
    let path = full_path(&host.cwd(), Path::new(file));
    let text = match host.read_to_string(&path) {
        Ok(t) => t,
        Err(e) => {
            return Err(report_and_exit_hint(
                host,
                &format!("Cannot read latency file '{}': {}", file, e),
                "check the path given to --latency; it is relative to the current folder",
            ))
        }
    };
    match crate::checker::time::ProfileSet::parse(&text) {
        Ok(set) => Ok(std::sync::Arc::new(set)),
        Err(e) => Err(report_and_exit_hint(
            host,
            &format!("Latency file '{}': {}", file, e),
            "fix the file at the place named; see docs/checking-models.md for the latency file format",
        )),
    }
}

/// Whether `name` is a file of a failure after the first: `bug-<n>.txt` or `bug-<n>.schedule`.
fn is_more_bug_file(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("bug-") else { return false };
    let Some(n) = rest.strip_suffix(".txt").or_else(|| rest.strip_suffix(".schedule")) else { return false };
    !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
}

fn sanitize_segment(name: &str) -> String {
    name.chars().map(|c| if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' }).collect()
}

/// Picks and prepares the output folder for `cfg.test_case_name`. Upstream
/// (`CheckerConfiguration.SetOutputDirectory`): `<outdir>/[<testcase>/]<Mode>/`, rotating up
/// to ten previous runs to `<Mode>0` .. `<Mode>9`. snappea: `<outdir>/<testcase>/`, removing the
/// files of the previous run.
pub fn set_output_directory(host: &mut dyn Host, cfg: &mut CheckConfig) -> Result<(), Exit> {
    let fail = |host: &mut dyn Host, path: &str, e: std::io::Error| {
        report_and_exit_hint(
            host,
            &format!("Cannot prepare output directory '{}': {}", path, e),
            "check that the folder is writable, or pick another with --out",
        )
    };
    if cfg.style == Style::Snappea {
        let out = if cfg.output_path.is_empty() { "." } else { cfg.output_path.trim_end_matches('/') };
        cfg.output_directory = if cfg.test_case_name.is_empty() {
            format!("{}/", out)
        } else {
            format!("{}/{}/", out, sanitize_segment(&cfg.test_case_name))
        };
        if let Some(seed) = cfg.seed_artifact {
            cfg.output_directory.push_str(&format!("seed-{seed}/"));
        }
        let dir = full_path(&host.cwd(), Path::new(&cfg.output_directory));
        host.create_dir_all(&dir).map_err(|e| fail(host, &cfg.output_directory, e))?;
        if cfg.strategy != StrategyKind::Replay {
            for f in SNAPPEA_FILES {
                let p = dir.join(f);
                if host.is_file(&p) {
                    host.remove_file(&p).map_err(|e| fail(host, &cfg.output_directory, e))?;
                }
            }
            // the further failures of the previous run: bug-<n>.txt, bug-<n>.schedule
            for p in host.read_dir(&dir).unwrap_or_default() {
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if is_more_bug_file(&name) && host.is_file(&p) {
                    host.remove_file(&p).map_err(|e| fail(host, &cfg.output_directory, e))?;
                }
            }
        }
        return Ok(());
    }
    let suffix = if cfg.test_case_name.is_empty() {
        cfg.mode.name().to_string()
    } else {
        format!("{}/{}", sanitize_segment(&cfg.test_case_name), cfg.mode.name())
    };
    let base = if cfg.output_path.is_empty() {
        format!("./Output/{}/", cfg.project_name)
    } else {
        format!("{}/", cfg.output_path)
    };
    cfg.output_directory = format!("{}{}/", base, suffix);
    let cwd = host.cwd();
    let abs = |s: &str| full_path(&cwd, Path::new(s));
    let stem = &cfg.output_directory[..cfg.output_directory.len() - 1];
    let history = |h: usize| format!("{}{}", stem, h);
    const MAX_HISTORY: usize = 10;
    let mut older = history(MAX_HISTORY - 1);
    if host.is_dir(&abs(&older)) {
        host.remove_dir_all(&abs(&older)).map_err(|e| fail(host, &older, e))?;
    }
    if cfg.strategy != StrategyKind::Replay {
        for h in (0..MAX_HISTORY - 1).rev() {
            let newer = history(h);
            if host.is_dir(&abs(&newer)) {
                host.rename(&abs(&newer), &abs(&older)).map_err(|e| fail(host, &newer, e))?;
            }
            older = newer;
        }
        if host.is_dir(&abs(&cfg.output_directory)) {
            host.rename(&abs(&cfg.output_directory), &abs(&older)).map_err(|e| fail(host, &cfg.output_directory, e))?;
        }
    }
    host.create_dir_all(&abs(&cfg.output_directory)).map_err(|e| fail(host, &cfg.output_directory, e))
}

/// Type-checked sources.
pub struct Loaded {
    pub sources: Sources,
    pub analysis: crate::sema::Analysis,
    pub linter: snappea_lint::Linter,
}

/// Reads and type-checks the project's sources (upstream: `TestingEngine.LoadAssembly`);
/// type errors are reported as upstream's compiler reports them.
pub fn load(host: &mut dyn Host, cfg: &CheckConfig) -> Result<Loaded, Exit> {
    let sources = match project::read(host, &cfg.project_name, &cfg.p_files, &host.cwd()) {
        Ok(s) => s,
        Err(e) => return Err(report_and_exit(host, &e)),
    };
    let r = crate::sema::compile(&sources.map, &crate::sema::Options::default());
    if !project::report_result(host, &sources, &r, cfg.style == Style::Upstream) {
        return Err(Exit(1));
    }
    if cfg.style == Style::Upstream {
        for f in &cfg.foreign_files {
            host.out_colored_line(
                &format!(
                    "Warning: foreign file {} is ignored; snappea runs P models directly, so foreign functions must be provided to the checker in Rust.",
                    f.display()
                ),
                Color::Yellow,
            );
        }
    } else if !cfg.foreign_files.is_empty() && !cfg.ignore_foreign_files {
        let files: Vec<String> = cfg.foreign_files.iter().map(|f| f.display().to_string()).collect();
        return Err(report_and_exit_hint(
            host,
            &format!(
                "the project lists foreign file{} {}, which snappea cannot run: a check would silently leave out that code.",
                if files.len() == 1 { "" } else { "s" },
                files.join(", ")
            ),
            "model the foreign behavior in P, or provide foreign functions to the checker in Rust (snappea::checker::foreign); to check the P model without that code, pass --ignore-foreign-files",
        ));
    }
    let analysis = r.map_err(|_| Exit(1))?;
    let linter = crate::driver::lint::parse(&sources.map);
    Ok(Loaded { sources, analysis, linter })
}

/// Reads a `.schedule` file.
pub fn read_schedule(host: &mut dyn Host, schedule_file: &str) -> Result<ScheduleTrace, Exit> {
    let text = match host.read_to_string(&full_path(&host.cwd(), Path::new(schedule_file))) {
        Ok(t) => t,
        Err(e) => {
            return Err(report_and_exit_hint(
                host,
                &format!("Cannot read schedule file '{}': {}", schedule_file, e),
                "pass a bug's schedule as `snappea check` prints it, e.g. PCheckerOutput/<test>/bug.schedule",
            ))
        }
    };
    ScheduleTrace::parse(&text).map_err(|e| {
        report_and_exit_hint(
            host,
            &e,
            "the file is not a schedule `snappea check` wrote, or was edited; re-run `snappea check` to write a fresh one",
        )
    })
}

/// What replaying a schedule found.
#[derive(Debug, Clone)]
pub struct Replayed {
    /// Bugs reproduced (0 or 1).
    pub bugs: usize,
    /// The bug's report, e.g. `Assertion Failed: model.p:8:1 six heads`.
    pub bug_report: Option<String>,
    /// See [`crate::checker::engine::CheckResult::event_order`].
    pub event_order: Vec<String>,
    /// Seconds the replay took.
    pub elapsed: f64,
}

/// Replays `trace` on `tc`.
pub fn replay(
    host: &mut dyn Host,
    loaded: &Loaded,
    tc: &crate::sema::TestCase,
    cfg: &mut CheckConfig,
    trace: ScheduleTrace,
) -> Result<Replayed, Exit> {
    if let Some(t) = trace.liveness_temperature_threshold {
        cfg.liveness_threshold = Some(t);
    }
    let mut opts = engine_options(cfg, 0);
    opts.replay = Some(trace);
    opts.replay_bound_at_end = cfg.style == Style::Snappea && cfg.fail_on_max_steps;
    let start = host.now();
    let (res, _) = run_engine(host, loaded, tc, &opts, None, Some(1), false, None)?;
    // `ReplayStrategy` reports a schedule it cannot follow with `Error.ReportAndExit`
    if let Some(e) = &res.replay_error {
        return Err(report_and_exit_hint(
            host,
            e,
            "the model changed since the schedule was written; re-run `snappea check` to find the bug again",
        ));
    }
    let elapsed = host.now() - start;
    let n = res.report.num_bugs;
    if cfg.style == Style::Upstream {
        let text = format!(
            "... Reproduced {} bug{}.\n... Elapsed {} sec and used {} GB.",
            n,
            if n == 1 { "" } else { "s" },
            format_0_00(elapsed),
            format_0_00(host.max_memory_gb())
        );
        host.write(Stream::Out, &text, Some(Color::Yellow));
    }
    Ok(Replayed { bugs: n, bug_report: res.report.bug_reports.first().cloned(), event_order: res.event_order, elapsed })
}

/// `TestMethodInfo.GetTestMethod`: exact name, else the unique test case containing it.
pub fn select_test_case(host: &mut dyn Host, loaded: &Loaded, name: &str) -> Result<crate::sema::TestCase, Exit> {
    let all = loaded.analysis.program.test_cases();
    let exact: Vec<_> = all.iter().filter(|t| t.name == name).cloned().collect();
    let filtered: Vec<_> =
        if !exact.is_empty() { exact } else { all.iter().filter(|t| t.name.contains(name)).cloned().collect() };
    let options: String = all.iter().map(|t| format!("{}\n", t.name)).collect();
    match filtered.as_slice() {
        [tc] => {
            host.out_line(&format!(".. Test case :: {}", tc.name));
            Ok(tc.clone())
        }
        [_, _, ..] => Err(report_and_exit(
            host,
            &format!(
                "We found '{}' test cases. Please provide a more precise name of the test case you wish to check using (--testcase | -tc).\nPossible options are: \n{}",
                all.len(),
                options
            ),
        )),
        [] if !all.is_empty() => Err(report_and_exit(
            host,
            &format!("Cannot find a P test case that contains {}. Possible options are: \n{}", name, options),
        )),
        [] => Err(report_and_exit_hint(
            host,
            "Cannot detect a P test case to check.\n -- If you have a test case specified and P checker is not finding it, please report this error to the P team --",
            "declare a test case, e.g. `test tcMain [main=Main]: { Main };`",
        )),
    }
}

pub(crate) fn engine_options(cfg: &CheckConfig, seed: u32) -> CheckerOptions {
    CheckerOptions {
        strategy: cfg.strategy,
        seed,
        iterations: cfg.iterations,
        search: cfg.search,
        steps: cfg.steps,
        liveness_temperature_threshold: cfg.liveness_threshold,
        fail_on_max_steps: cfg.fail_on_max_steps,
        strategy_bound: cfg.strategy_bound,
        upstream_feedback: cfg.style == Style::Upstream,
        scenarios_ignore_unhandled: cfg.style != Style::Upstream,
        full_exploration: cfg.full_exploration,
        max_bugs: if cfg.style == Style::Snappea { cfg.max_bugs.max(1) } else { 1 },
        replay: None,
        record_test_name: !cfg.test_case_name.is_empty(),
        verbose: cfg.verbose,
        json_trace: true,
        xml_trace: cfg.xml_trace,
        inspection_trace: cfg.inspection_trace,
        timeline: cfg.timeline,
        activity_coverage: true,
        latency: cfg.latency.clone(),
        latency_profile: cfg.latency_profile.clone(),
        timed: cfg.timed,
        snappea_reports: cfg.style == Style::Snappea,
        ..CheckerOptions::default()
    }
}

/// The share of the memory limit ([`Host::memory`]) at which a search stops.
pub const MEMORY_STOP_SHARE: f64 = 0.75;

/// Stops a search before the process runs out of memory, so that the check reports it
/// as incomplete instead of being killed (say, by a container's out-of-memory killer).
#[derive(Debug, Clone, Copy, Default)]
pub struct MemoryGuard {
    checked_at: Option<f64>,
}

/// The memory use that stopped a search, in MB.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MemoryStop {
    pub used_mb: u64,
    pub limit_mb: u64,
}

impl MemoryGuard {
    /// Seconds between readings.
    const INTERVAL: f64 = 0.05;

    /// The memory use, when it has reached [`MEMORY_STOP_SHARE`] of the limit. Reads it
    /// at most every `Self::INTERVAL`; `None` on a host that cannot tell.
    pub fn check(&mut self, host: &dyn Host) -> Option<MemoryStop> {
        let now = host.now();
        if self.checked_at.is_some_and(|t| now >= t && now - t < Self::INTERVAL) {
            return None;
        }
        self.checked_at = Some(now);
        let m = host.memory()?;
        (m.resident as f64 >= m.limit as f64 * MEMORY_STOP_SHARE)
            .then_some(MemoryStop { used_mb: m.resident >> 20, limit_mb: m.limit >> 20 })
    }
}

/// Engine output on the console, with an optional time limit and progress.
struct ConsoleOut<'h> {
    host: &'h mut dyn Host,
    deadline: Option<f64>,
    progress: Option<Tracker>,
    memory: MemoryGuard,
    /// Memory use stopped the search.
    memory_stop: Option<MemoryStop>,
}

fn set_counts(phase: &mut Phase, schedules: usize, bugs: usize) {
    if let Phase::Check { schedules: s, bugs: b, .. } = phase {
        *s = schedules;
        *b = bugs;
    }
}

impl Output for ConsoleOut<'_> {
    fn line(&mut self, s: &str) {
        self.host.out_line(s);
    }
    fn error(&mut self, s: &str) {
        self.host.write(Stream::Out, "Error: ", Some(Color::Red));
        self.host.write(Stream::Out, s, Some(Color::Yellow));
        self.host.write(Stream::Out, "\n", None);
    }
    fn progress(&mut self, schedules: usize, bugs: usize) {
        if let Some(t) = self.progress.as_mut() {
            t.tick(self.host, |phase| set_counts(phase, schedules, bugs));
        }
    }
    fn cancelled(&mut self) -> bool {
        if self.memory_stop.is_none() {
            self.memory_stop = self.memory.check(&*self.host);
        }
        self.memory_stop.is_some() || self.deadline.is_some_and(|d| self.host.now() >= d)
    }
}

/// Runs the engine on `tc` with up to `workers` threads (`None` = one per CPU core).
#[allow(clippy::too_many_arguments)]
fn run_engine(
    host: &mut dyn Host,
    loaded: &Loaded,
    tc: &crate::sema::TestCase,
    opts: &CheckerOptions,
    deadline: Option<f64>,
    workers: Option<usize>,
    code_coverage: bool,
    // where the test case sits in the run, and when its check started
    progress: Option<(Position, f64)>,
) -> Result<(CheckResult, Option<MemoryStop>), Exit> {
    let prog = &loaded.analysis.program;
    let checker = if code_coverage { Checker::with_code_coverage(prog) } else { Checker::new(prog) };
    let opts = &CheckerOptions { assembly_name: loaded.sources.project_name.clone(), ..opts.clone() };
    let threads = host.threads();
    // a host without threads has one
    let workers = threads.map_or(1, |t| workers.unwrap_or(t.available));
    let progress = progress.map(|(pos, start)| {
        let phase = Phase::Check {
            test_case: tc.name.clone(),
            test: pos.test,
            tests: pos.tests,
            schedules: 0,
            schedule_limit: (opts.iterations > 0).then_some(opts.iterations),
            bugs: 0,
        };
        Tracker::new(phase, start, deadline.map(|d| d - start))
    });
    let mut out = ConsoleOut { host, deadline, progress, memory: MemoryGuard::default(), memory_stop: None };
    out.progress(0, 0);
    let result = match opts.upstream_feedback {
        // upstream splits no search
        true => checker.check(tc, opts, &mut out),
        false => checker.search(tc, opts, threads, workers, &mut out),
    };
    if let (Some(t), Ok(r)) = (out.progress.as_mut(), result.as_ref()) {
        t.finish(out.host, |phase| set_counts(phase, r.report.explored(), r.report.num_bugs));
    }
    let memory_stop = out.memory_stop;
    result.map(|r| (r, memory_stop)).map_err(|e| report_and_exit(host, &e))
}

/// Why the search of a test case ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoppedBy {
    /// It found a bug.
    Bug,
    /// It explored every schedule: there is no bug.
    Proved,
    /// New behavior stopped turning up.
    Settled,
    /// It did the work its effort level allows, and new behavior was still turning up or
    /// an exhaustive search was not finished.
    EffortLimit,
    /// It explored every schedule, but could not decide whether a hot state can last.
    LivenessUnverified,
    /// It explored the schedules asked for.
    ScheduleLimit,
    /// The time limit. What it found depends on the machine.
    Timeout,
    /// Memory use neared the limit. What it found depends on the machine.
    MemoryLimit,
}

impl StoppedBy {
    /// The name in JSON.
    pub fn name(self) -> &'static str {
        match self {
            StoppedBy::Bug => "bug",
            StoppedBy::Proved => "proved",
            StoppedBy::Settled => "settled",
            StoppedBy::EffortLimit => "effort_limit",
            StoppedBy::LivenessUnverified => "liveness_unverified",
            StoppedBy::ScheduleLimit => "schedule_limit",
            StoppedBy::Timeout => "timeout",
            StoppedBy::MemoryLimit => "memory_limit",
        }
    }

    /// The search was cut short where the machine, not the model, decided.
    pub fn cut_short(self) -> bool {
        matches!(self, StoppedBy::Timeout | StoppedBy::MemoryLimit)
    }

    fn of(res: &CheckResult, memory_stop: Option<MemoryStop>) -> StoppedBy {
        match res.ended {
            _ if res.report.num_bugs > 0 => StoppedBy::Bug,
            _ if res.exhaustive.as_ref().is_some_and(|x| x.complete()) => StoppedBy::Proved,
            Ended::Cancelled if memory_stop.is_some() => StoppedBy::MemoryLimit,
            Ended::Cancelled => StoppedBy::Timeout,
            Ended::Settled => StoppedBy::Settled,
            Ended::CostLimit => StoppedBy::EffortLimit,
            Ended::Finished if res.exhaustive.as_ref().is_some_and(|x| x.finished && x.liveness_unverified()) => {
                StoppedBy::LivenessUnverified
            }
            Ended::Finished | Ended::Bugs => StoppedBy::ScheduleLimit,
        }
    }
}

/// What checking one test case found.
#[derive(Debug, Clone)]
pub struct CaseOutcome {
    pub bug_identity: Option<crate::checker::runtime::BugIdentity>,
    pub test_case: String,
    pub bugs: usize,
    /// The first bug's report, e.g. `Assertion Failed: model.p:8:1 six heads`.
    pub bug_report: Option<String>,
    /// Schedules explored.
    pub schedules: usize,
    /// Why the search ended.
    pub stopped_by: StoppedBy,
    /// The memory use that stopped it (see [`MemoryGuard`]).
    pub memory_stop: Option<MemoryStop>,
    /// For an exhaustive search: whether every alternative was explored.
    pub exhaustive_finished: Option<bool>,
    /// For an exhaustive search: the distinct states it reached and its deepest schedule's choices. A search that reaches
    /// few more states than its depth explores little more than one run.
    pub exhaustive_states: Option<(usize, usize)>,
    /// The exhaustive search was still running when the search ended: more effort may
    /// finish it. Its untried alternatives along the paths it was exploring.
    pub exhaustive_unfinished: Option<usize>,
    /// Why and when each part of an auto search abandoned exhaustive search.
    pub auto_handoffs: Vec<crate::checker::exhaustive::AutoHandoff>,
    /// The test tracked time (clocks, latencies or `--timed`).
    pub time_tracked: bool,
    /// Scheduling points with a choice per schedule, and the machines that branch most
    /// (see [`crate::checker::branching`]).
    pub branching: Option<(f64, Vec<crate::checker::branching::MachineBranching>)>,
    /// Sampled top-level collection lengths, not a memory or growth proof.
    pub collection_sizes: Vec<crate::checker::branching::CollectionSize>,
    /// Seconds the test case took.
    pub elapsed: f64,
    /// The `.schedule` file written for the bug (as `cfg.output_directory` names it).
    pub schedule_file: Option<String>,
    /// The other specs hot when the first bug was found (see
    /// [`crate::checker::runtime::HotSpec`]).
    pub hot_specs: Vec<crate::checker::runtime::HotSpec>,
    /// See [`crate::checker::engine::CheckResult::event_order`].
    pub event_order: Vec<String>,
    /// The number of the first buggy schedule (0: found by the liveness analysis after an
    /// exhaustive search).
    pub first_bug_schedule: Option<usize>,
    /// Whether the search went on after the first bug for further failures
    /// ([`CheckConfig::max_bugs`] > 1).
    pub collected_bugs: bool,
    /// Failures distinct from the first, with the `bug-<n>.schedule` written for each.
    pub more_bugs: Vec<MoreBugFiles>,
    /// What the schedules ran, and the code they could have run, with `cfg.code_coverage`.
    pub code_coverage: Option<(crate::checker::code_coverage::Scope, crate::checker::code_coverage::Hits)>,
    /// Scenario results, also written to the per-test artifact for cross-run merging.
    pub scenario_coverage: crate::driver::scenario::Artifact,
    /// What the driver did in every schedule, with `cfg.driver_limits`.
    pub driver: Option<DriverReport>,
}

/// A failure after the first and the files written for it.
#[derive(Debug, Clone)]
pub struct MoreBugFiles {
    pub bug: crate::checker::engine::MoreBug,
    /// Its `bug-<n>.schedule` file.
    pub schedule_file: String,
    /// Its `bug-<n>.txt` file, when written.
    pub trace_file: Option<String>,
}

/// What a test case's driver did in every schedule it explored.
#[derive(Debug, Clone)]
pub struct DriverReport {
    /// The machines treated as the driver.
    pub machines: Vec<String>,
    /// What held in every schedule, most telling first.
    pub facts: Vec<crate::checker::driver_facts::Fact>,
    /// The driver may repeat without limit (the search found cycles, or hit the step
    /// bound), so no counts or orders are claimed.
    pub repeats: bool,
}

impl CaseOutcome {
    /// Upstream's exit code for the test case: 1 when a bug was found.
    pub fn exit_code(&self) -> i32 {
        i32::from(self.bugs > 0)
    }
}

/// `TestingProcess.Run` for one test case.
pub fn testing_process(host: &mut dyn Host, loaded: &Loaded, cfg: &CheckConfig) -> Result<CaseOutcome, Exit> {
    let process_start = host.now();
    let seed = match cfg.seed {
        Some(s) => s,
        None => host.random_seed(),
    };
    let tc = select_test_case(host, loaded, &cfg.test_case_name)?;
    let mut opts = engine_options(cfg, seed);
    opts.branching = cfg.style == Style::Snappea;
    if cfg.style == Style::Snappea {
        opts.verbose_trace_schedules = VERBOSE_TRACE_SCHEDULES;
    }
    if cfg.driver_limits {
        opts.driver_machines = Some(crate::checker::driver_facts::driver_machines(
            &loaded.analysis.program,
            &loaded.sources.map,
            &loaded.linter,
        ));
    }
    let engine_start = host.now();
    let deadline = cfg.timeout.map(|t| engine_start + f64::from(t)).into_iter().chain(cfg.deadline).reduce(f64::min);
    let (res, memory_stop) = run_engine(
        host,
        loaded,
        &tc,
        &opts,
        deadline,
        cfg.workers,
        cfg.code_coverage,
        cfg.progress.map(|p| (p, engine_start)),
    )?;
    let engine_elapsed = host.now() - engine_start;
    let stopped_by = StoppedBy::of(&res, memory_stop);
    let memory_stop = memory_stop.filter(|_| stopped_by == StoppedBy::MemoryLimit);
    let snappea = cfg.style == Style::Snappea;
    match memory_stop {
        Some(m) if snappea => {
            host.out_line(&format!("... Checker stopped: memory use reached {} MB of {} MB.", m.used_mb, m.limit_mb))
        }
        // upstream has no such stop; its nearest message
        _ if res.cancelled && !(opts.collects_bugs() && res.report.num_bugs > 0) => {
            host.out_line("... Checker timed out.")
        }
        _ => {}
    }
    let file = cfg.project_name.clone();
    // an output file's path: upstream's name, or snappea's
    let path = |upstream: String, snappea_name: &str| {
        format!("{}{}", cfg.output_directory, if snappea { snappea_name.to_string() } else { upstream })
    };
    if cfg.inspection_trace && snappea {
        let summary = serde_json::json!({
            "total": res.report.explored(),
            "bugs": res.report.num_bugs,
            "samples": res.schedule_samples.iter().map(|s| serde_json::json!({ "number": s.number, "outcome": s.outcome, "steps": s.steps, "trace": s.trace })).collect::<Vec<_>>(),
            "limit": 12,
        });
        write_output(host, &format!("{}schedules.json", cfg.output_directory), &summary.to_string())?;
    }
    if let Some(j) = &res.verbose_json_trace {
        host.out_line("... Emitting verbose logs:");
        let path = path(format!("{}_0_verbose.trace.json", file), "verbose.trace.json");
        host.out_line(&format!("..... Writing {}", path));
        write_output(host, &path, j)?;
    }
    let mut schedule_file = None;
    if !cfg.full_exploration && res.report.num_bugs > 0 {
        host.out_line("Checker found a bug.");
        host.out_line("... Emitting traces:");
        schedule_file = emit_traces(host, cfg, &res, &format!("{}_0", file), engine_elapsed)?;
    }
    let mut more_bugs = Vec::new();
    for (k, bug) in res.more_bugs.iter().enumerate() {
        let base = format!("{}bug-{}", cfg.output_directory, k + 2);
        let mut trace_file = None;
        if let Some(t) = &bug.readable_trace {
            let path = format!("{}.txt", base);
            host.out_line(&format!("..... Writing {}", path));
            write_output(host, &path, t)?;
            trace_file = Some(path);
        }
        let path = format!("{}.schedule", base);
        host.out_line(&format!("..... Writing {}", path));
        write_output(host, &path, &bug.schedule_trace)?;
        more_bugs.push(MoreBugFiles { bug: bug.clone(), schedule_file: path, trace_file });
    }
    if cfg.verbose {
        host.out_line("... ### Process 0 is terminating");
    }
    let prog = &loaded.analysis.program;
    let code_coverage = res.coverage.as_ref().filter(|_| cfg.code_coverage).map(|cov| {
        use crate::checker::code_coverage::{Hits, Scope};
        let tables = crate::checker::coverage::CoverageTables::new(prog);
        (Scope::test_case(prog, &tc), Hits::from_info(prog, &tables, cov))
    });
    // snappea reports coverage on the console
    if let Some(cov) = res.coverage.as_ref().filter(|_| !snappea) {
        // ReportActivityCoverage (on by default upstream)
        host.out_line("... Emitting coverage report:");
        let checker = Checker::new(&loaded.analysis.program);
        let text = checker.coverage_report(cov);
        let txt = path(format!("{}.coverage.txt", file), "coverage.txt");
        host.out_line(&format!("..... Writing {}", txt));
        write_output(host, &txt, &text)?;
        let sci = path(format!("{}.sci", file), "");
        host.out_line(&format!("..... Writing {}", sci));
        let xml = crate::driver::sci::coverage_xml(prog, &checker.coverage_tables(), cov);
        write_output(host, &sci, &xml)?;
    }
    let driver = res.driver_facts.as_ref().zip(opts.driver_machines.as_ref()).map(|(d, machines)| {
        let repeats = res.exhaustive.as_ref().is_some_and(|x| x.cycle_prunes > 0) || d.truncated > 0;
        let (module, main) = prog.test_case_module(&tc);
        let mut names: Vec<String> = module
            .interface_def
            .iter()
            .map(|(_, m)| *m)
            .chain(main)
            .filter(|m| machines[m.idx()] || Some(*m) == main)
            .map(|m| prog.machine(m).name.clone())
            .collect();
        names.sort();
        names.dedup();
        DriverReport { machines: names, facts: d.facts(prog, repeats), repeats }
    });
    let process_elapsed = host.now() - process_start;
    host.out_line(&res.report.text(&opts, "..."));
    if let Some(x) = &res.exhaustive {
        let schedules = res.report.explored();
        host.out_line(&x.text(schedules, opts.steps.unfair, "....."));
    }
    if !snappea {
        let summary_path = path(format!("{}_pchecker_summary.txt", file), "summary.txt");
        host.out_line(&format!("..... Writing {}", summary_path));
        let summary = format!(
            "bugs:{}\nschedules:{}\nmax_depth:{}\ntime_seconds:{}\nmemory_max_mb:{}",
            res.report.num_bugs,
            res.report.explored(),
            res.report.max_fair_steps.unwrap_or(0),
            format_0_00(process_elapsed),
            format_0_00(host.max_memory_gb())
        );
        write_output(host, &summary_path, &summary)?;
    }
    if !res.report.scenarios.is_empty() {
        let suffix = if cfg.test_case_name.is_empty() { String::new() } else { format!("_{}", cfg.test_case_name) };
        let path = path(
            format!("{}{}{}", file, suffix, crate::driver::scenario::FILE_SUFFIX),
            crate::driver::scenario::SNAPPEA_FILE_NAME,
        );
        host.out_line(&format!("..... Writing {}", path));
        let art = crate::driver::scenario::from_report(&res.report, &cfg.test_case_name);
        write_output(host, &path, &art.to_json())?;
    }
    if snappea {
        host.out_line(&format!("... Elapsed {} sec.", format_0_00(process_elapsed)));
    } else {
        host.out_line(&format!("... Elapsed {} sec.", process_elapsed));
    }
    Ok(CaseOutcome {
        bug_identity: res.report.bug_identities.first().cloned().flatten(),
        test_case: tc.name.clone(),
        bugs: res.report.num_bugs,
        bug_report: res.report.bug_reports.first().cloned(),
        schedules: res.report.explored(),
        stopped_by,
        memory_stop,
        exhaustive_finished: res.exhaustive.as_ref().map(|x| x.complete()),
        exhaustive_states: res.exhaustive.as_ref().map(|x| (x.distinct_states, x.max_depth)),
        exhaustive_unfinished: res
            .exhaustive
            .as_ref()
            .filter(|x| x.running && !x.complete() && res.report.num_bugs == 0)
            .map(|x| x.frontier),
        auto_handoffs: res.exhaustive.as_ref().map(|x| x.auto_handoffs.clone()).unwrap_or_default(),
        time_tracked: res.time_tracked,
        branching: res.branching.as_ref().map(|b| (b.points_per_schedule(), b.machines(prog))),
        collection_sizes: res.branching.as_ref().map(|b| b.collections(prog)).unwrap_or_default(),
        elapsed: process_elapsed,
        schedule_file,
        hot_specs: res.report.bug_hot_specs.first().cloned().unwrap_or_default(),
        event_order: res.event_order.clone(),
        first_bug_schedule: res.first_bug_schedule,
        collected_bugs: opts.collects_bugs(),
        more_bugs,
        code_coverage,
        scenario_coverage: crate::driver::scenario::from_report(&res.report, &cfg.test_case_name),
        driver,
    })
}

/// The trace file index: one more than the largest `<name>_<n>_<index>` already present.
fn next_trace_index(host: &dyn Host, dir: &Path, file: &str) -> usize {
    let mut index = 0;
    for p in host.read_dir(dir).unwrap_or_default() {
        if !host.is_file(&p) {
            continue;
        }
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if !name.starts_with(file) {
            continue;
        }
        if let Some(i) = trailing_index(&name) {
            index = index.max(i + 1);
        }
    }
    index
}

/// Group 3 of `^(.*)_([0-9]+)_([0-9]+)` (greedy).
fn trailing_index(name: &str) -> Option<usize> {
    let b = name.as_bytes();
    for k in (0..b.len()).rev() {
        if b[k] != b'_' {
            continue;
        }
        let d2 = b[k + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
        if d2 == 0 || k + 1 + d2 >= b.len() || b[k + 1 + d2] != b'_' {
            continue;
        }
        let start = k + 2 + d2;
        let d3 = b[start..].iter().take_while(|c| c.is_ascii_digit()).count();
        if d3 == 0 {
            continue;
        }
        return name[start..start + d3].parse().ok();
    }
    None
}

/// `TestingEngine.TryEmitTraces`; returns the `.schedule` file written.
fn emit_traces(
    host: &mut dyn Host,
    cfg: &CheckConfig,
    res: &CheckResult,
    file: &str,
    engine_elapsed: f64,
) -> Result<Option<String>, Exit> {
    let base = if cfg.style == Style::Snappea {
        format!("{}bug", cfg.output_directory)
    } else {
        let dir = full_path(&host.cwd(), Path::new(&cfg.output_directory));
        let index = next_trace_index(host, &dir, file);
        format!("{}{}_{}", cfg.output_directory, file, index)
    };
    let mut schedule_file = None;
    if !cfg.full_exploration {
        if let Some(t) = res.readable_trace.as_ref().filter(|t| !t.is_empty()) {
            let path = format!("{}.txt", base);
            host.out_line(&format!("..... Writing {}", path));
            write_output(host, &path, t)?;
        }
    }
    if let Some(x) = &res.xml_trace {
        let path = format!("{}.trace.xml", base);
        host.out_line(&format!("..... Writing {}", path));
        write_output(host, &path, x)?;
    }
    if let Some(j) = &res.json_trace {
        let path = format!("{}.trace.json", base);
        host.out_line(&format!("..... Writing {}", path));
        write_output(host, &path, j)?;
    }
    if !cfg.full_exploration {
        if let Some(t) = res.schedule_trace.as_ref().filter(|t| !t.is_empty()) {
            let path = format!("{}.schedule", base);
            host.out_line(&format!("..... Writing {}", path));
            write_output(host, &path, t)?;
            schedule_file = Some(path);
        }
    }
    host.out_line(&format!(
        "... Elapsed {} sec and used {} GB.",
        format_0_00(engine_elapsed),
        format_0_00(host.max_memory_gb())
    ));
    Ok(schedule_file)
}
