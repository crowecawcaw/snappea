//! A search split into parts (`Checker::search`): its result does not depend on the threads.

use snappea::checker::effort::{Effort, SearchLimits, SECOND};
use snappea::checker::engine::{CheckResult, Checker, CheckerOptions, Ended};
use snappea::checker::strategy::StrategyKind;
use snappea::host::{Host, NativeHost};

const MODEL: &str = "
    event eA; event eB; event eNever;
    machine Main {
        start state Init {
            entry {
                var s: Server;
                var i: int;
                s = new Server();
                new Sender((s, eA));
                new Sender((s, eB));
                while (i < 3 && $) { send s, eA; i = i + 1; }
            }
        }
    }
    machine Sender {
        start state S { entry (p: (Server, event)) { send p.0, p.1; } }
    }
    machine Server {
        start state Serving {
            on eA do { if ($) { goto Other; } }
            ignore eB;
        }
        state Other { ignore eA, eB; }
    }
    scenario BBeforeA observes eA, eB {
        start hot state Start { on eB goto Satisfied; on eA goto Missed; }
        hot state Missed { ignore eA, eB; }
        cold state Satisfied { ignore eA, eB; }
    }
    scenario Never observes eNever {
        start hot state Waiting { on eNever goto Done; }
        cold state Done { }
    }
    test tcRace [main = Main]: { Main, Sender, Server };
";

/// Runs the first test case of `src` on `threads` threads.
fn search(src: &str, opts: &CheckerOptions, threads: usize) -> CheckResult {
    let mut sm = snappea::syntax::SourceMap::new();
    sm.add("model.p", src);
    let analysis = snappea::sema::compile(&sm, &snappea::sema::Options::default()).expect("compiles");
    let tc = analysis.program.test_cases().remove(0);
    let native = NativeHost::new().threads();
    Checker::new(&analysis.program).search(&tc, opts, native, threads, &mut Vec::new()).unwrap()
}

/// All of a result but the time it took.
fn told(r: &CheckResult) -> String {
    format!(
        "{:?}",
        (&r.report, &r.coverage, &r.exhaustive, &r.schedule_trace, &r.readable_trace, r.ended, r.last_novel, r.cost)
    )
}

#[test]
fn a_result_does_not_depend_on_the_number_of_threads() {
    let limited = |max_cost| SearchLimits { max_cost, ..Effort::Low.limits().test };
    let bug = split_model(Some((14, 23)));
    // each long enough to split
    let runs = [
        ("effort limit", big_model(0), StrategyKind::Auto, limited(SECOND / 16), Some(Ended::CostLimit)),
        ("late bug", big_model(13), StrategyKind::Auto, limited(SECOND / 4), None),
        ("every order", split_model(None), StrategyKind::Auto, limited(SECOND / 4), Some(Ended::Finished)),
        ("planted bug", bug, StrategyKind::Auto, limited(SECOND / 4), None),
        ("random", big_model(0), StrategyKind::Random, limited(SECOND / 16), None),
        ("pct", MODEL.to_string(), StrategyKind::Pct, limited(SECOND / 16), None),
    ];
    for (name, src, strategy, search_limits, ended) in runs {
        let opts = CheckerOptions {
            strategy,
            strategy_bound: 2,
            iterations: 0,
            seed: 11,
            max_bugs: 3,
            activity_coverage: true,
            search: search_limits,
            ..Default::default()
        };
        let one = search(&src, &opts, 1);
        if let Some(ended) = ended {
            assert_eq!(one.ended, ended, "{name}");
        }
        for threads in [2, 3, 11] {
            assert_eq!(told(&search(&src, &opts, threads)), told(&one), "{name} on {threads} threads");
        }
    }
}

#[test]
fn a_split_search_runs_the_schedules_it_was_given() {
    for schedules in [1, 5, 2_001] {
        let opts = CheckerOptions { strategy: StrategyKind::Random, iterations: schedules, ..Default::default() };
        let r = search(MODEL, &opts, 4);
        assert_eq!(r.report.explored_fair_schedules + r.report.explored_unfair_schedules, schedules);
        assert_eq!(r.ended, Ended::Finished);
    }
}

/// Clients that each pick values for a server; it fails when they add up to `bug`. Too
/// many schedules to run them all.
fn big_model(bug: i32) -> String {
    format!(
        "event eV: int;
        machine Main {{ start state Init {{ entry {{
            var s: Server; var i: int;
            s = new Server();
            while (i < 4) {{ new Client(s); i = i + 1; }}
        }} }} }}
        machine Client {{ start state S {{ entry (s: Server) {{
            send s, eV, choose(5); send s, eV, choose(5);
        }} }} }}
        machine Server {{
            var log: seq[int]; var sum: int;
            start state R {{ on eV do (v: int) {{
                log += (sizeof(log), v);
                sum = sum + v;
                assert sizeof(log) < 8 || {bug} == 0 || sum != {bug} * 2, \"the sum\";
            }} }}
        }}
        test tc [main = Main]: {{ Main, Client, Server }};"
    )
}

/// Every part hits the bug in its first round: the run still reports the one it ends at.
#[test]
fn simultaneous_bugs_report_one() {
    let src = "machine Main { start state S { entry { assert false, \"always\"; } } } test tc [main = Main]: { Main };";
    let r = search(src, &CheckerOptions { iterations: 10, ..Default::default() }, 2);
    assert_eq!((r.report.num_bugs, r.report.bug_reports.len()), (1, 1));
    assert!(r.readable_trace.is_some());
}

/// Two clients each pick one of five values and send it; the server fails on one
/// order of values (`bug`), or never (`None`). Small enough for auto mode to exhaust.
fn split_model(bug: Option<(i32, i32)>) -> String {
    let (a, b) = bug.unwrap_or((-1, -1));
    format!(
        "
        event eV: int;
        machine Main {{
            start state Init {{
                entry {{
                    var s: Server;
                    s = new Server();
                    new Client((s, 1));
                    new Client((s, 2));
                }}
            }}
        }}
        machine Client {{
            start state S {{ entry (p: (Server, int)) {{ send p.0, eV, p.1 * 10 + choose(5); }} }}
        }}
        machine Server {{
            var log: seq[int];
            start state R {{
                on eV do (v: int) {{
                    log += (sizeof(log), v);
                    if (sizeof(log) == 2) {{
                        assert !(log[0] == {a} && log[1] == {b}), \"the planted bug\";
                    }}
                }}
            }}
        }}
        test tc [main = Main]: {{ Main, Client, Server }};
        "
    )
}

/// Auto mode on `threads` threads, with enough schedules to finish.
fn split_run(bug: Option<(i32, i32)>, threads: usize) -> CheckResult {
    let opts = CheckerOptions { strategy: StrategyKind::Auto, iterations: 32_000, seed: 3, ..Default::default() };
    search(&split_model(bug), &opts, threads)
}

#[test]
fn split_exhaustive_search_completes_only_when_every_part_does() {
    for threads in [1, 4] {
        let r = split_run(None, threads);
        assert_eq!(r.report.num_bugs, 0);
        let stats = r.exhaustive.unwrap();
        assert!(stats.complete(), "{threads} threads: {stats:?}");
    }
}

#[test]
fn split_exhaustive_search_finds_a_bug_in_any_part() {
    for threads in [1, 4] {
        for (p, q) in [(1, 2), (2, 1)] {
            for x in 0..5 {
                for y in 0..5 {
                    let bug = (p * 10 + x, q * 10 + y);
                    let r = split_run(Some(bug), threads);
                    assert_eq!(r.report.num_bugs, 1, "{threads} threads missed {bug:?}");
                }
            }
        }
    }
}

/// Auto mode on 4 threads, for two peers that ping-pong forever; with `announce`, the
/// liveness spec is cold before they start.
fn ping_pong(announce: &str) -> CheckResult {
    let src = format!(
        "event ePing: machine; event eDone;
         machine Peer {{ start state S {{ on ePing do (m: machine) {{ send m, ePing, this; }} }} }}
         machine Main {{ start state S {{ entry {{
           var a: machine; var b: machine;
           {announce}
           a = new Peer(); b = new Peer();
           send a, ePing, b;
         }} }} }}
         spec Progress observes eDone {{
           start hot state Waiting {{ on eDone goto Done; }}
           cold state Done {{ ignore eDone; }}
         }}
         test tc [main = Main]: assert Progress in {{ Main, Peer }};"
    );
    search(&src, &CheckerOptions { strategy: StrategyKind::Auto, iterations: 400, seed: 3, ..Default::default() }, 4)
}

#[test]
fn split_search_verifies_liveness_when_cycles_repeat_only_while_specs_are_cold() {
    let r = ping_pong("announce eDone;");
    assert_eq!(r.report.num_bugs, 0, "{:?}", r.report.bug_reports);
    let stats = r.exhaustive.unwrap();
    assert!(stats.cycle_prunes > 0 && stats.live_cycle_prunes == 0, "{stats:?}");
    assert!(stats.complete() && stats.auto_handoffs.is_empty(), "{stats:?}");
}

#[test]
fn split_search_reports_a_fair_hot_cycle() {
    let r = ping_pong("");
    assert_eq!(r.report.num_bugs, 1);
    assert!(r.report.bug_reports[0].contains("repeat them forever"), "{:?}", r.report.bug_reports);
}

/// Auto mode on `threads` threads: its result and the result of replaying the bug it
/// reports, if any.
fn threaded(src: &str, threads: usize) -> (CheckResult, Option<CheckResult>) {
    let opts = CheckerOptions { strategy: StrategyKind::Auto, iterations: 20_000, seed: 3, ..Default::default() };
    let result = search(src, &opts, threads);
    let replay = result.schedule_trace.as_ref().map(|t| {
        let trace = snappea::checker::strategy::ScheduleTrace::parse(t).unwrap();
        search(src, &CheckerOptions { strategy: StrategyKind::Replay, replay: Some(trace), ..Default::default() }, 1)
    });
    (result, replay)
}

/// A liveness spec: hot until `eDone`.
const PROGRESS: &str = "
    spec Progress observes eDone {
      start hot state Waiting { on eDone goto Done; }
      cold state Done { ignore eDone; }
    }";

#[test]
fn split_search_reaches_the_same_liveness_verdicts_as_one_worker() {
    // the upstream P timer idiom: it may fire at every tick, so a fair execution fires
    let timer = "event eStart; event eTimeout; event eTick; event eDone;
        machine Timer {
          var holder: machine;
          start state Init { entry (h: machine) { holder = h; goto Idle; } }
          state Idle { on eStart goto Ticking; ignore eTick; }
          state Ticking { entry { check(); } on eTick do { check(); } }
          fun check() { if ($) { send holder, eTimeout; goto Idle; } else { send this, eTick; } }
        }
        machine Main { start state S {
          entry { var t: machine; t = new Timer(this); send t, eStart; }
          on eTimeout do { announce eDone; }
        } }
        test tc [main = Main]: assert Progress in { Main, Timer };";
    // the server is enabled throughout the client's loop: a fair scheduler runs it
    let unfair = "event eLoop; event eGo; event eDone;
        machine Server { start state S { on eGo do { announce eDone; } } }
        machine Main {
          start state Init { entry { var s: machine; s = new Server(); send s, eGo; goto Loop; } }
          state Loop { entry { send this, eLoop; } on eLoop goto Loop; }
        }
        test tc [main = Main]: assert Progress in { Main, Server };";
    let cold = "event ePing: machine; event eDone;
        machine Peer { start state S { on ePing do (m: machine) { send m, ePing, this; } } }
        machine Main { start state S { entry {
          var a: machine; var b: machine;
          announce eDone; a = new Peer(); b = new Peer(); send a, ePing, b;
        } } }
        test tc [main = Main]: assert Progress in { Main, Peer };";
    let ping_pong = cold.replace("announce eDone; ", "");
    // two loops through the same hot state that each decline one value of `$`
    let two_loops = "event eTick; event eTock; event eDone;
        machine Main { start state S {
          entry { send this, eTick; }
          on eTick do { if ($) { send this, eTick; } else { send this, eTock; } }
          on eTock do { send this, eTick; }
        } }
        test tc [main = Main]: assert Progress in { Main };";
    let models = [
        ("timer", timer, false),
        ("unfair", unfair, false),
        ("cold", cold, false),
        ("ping-pong", ping_pong.as_str(), true),
        ("two loops", two_loops, true),
    ];
    for (name, model, bug) in models {
        let src = format!("{model}{PROGRESS}");
        for workers in [1, 4] {
            let (r, replay) = threaded(&src, workers);
            let stats = r.exhaustive.clone().unwrap();
            if bug {
                assert_eq!(r.report.num_bugs, 1, "{name} on {workers}: {stats:?}");
                assert!(r.report.bug_reports[0].contains("repeat them forever"), "{name}: {:?}", r.report.bug_reports);
                let replay = replay.expect("a schedule");
                assert!(replay.replay_error.is_none(), "{name} on {workers}: {:?}", replay.replay_error);
                assert_eq!(replay.report.bug_reports, r.report.bug_reports, "{name} on {workers}");
            } else {
                assert_eq!(r.report.num_bugs, 0, "{name} on {workers}: {:?}", r.report.bug_reports);
                assert!(stats.complete() && stats.auto_handoffs.is_empty(), "{name} on {workers}: {stats:?}");
            }
        }
    }
}

/// Every schedule of this model runs the same code and handles the same events: only the
/// order of the machines' steps differs. Each machine has its own type, since activity
/// coverage links the states of two machines of one type by the order of their sends.
fn same_behavior() -> String {
    let stepper = |name: &str| {
        format!(
            "machine {name} {{
                var n: int;
                start state Run {{
                    entry {{ send this, eStep; }}
                    on eStep do {{
                        n = n + 1;
                        if (n < 4) {{ send this, eStep; }} else {{ goto Done; }}
                    }}
                }}
                state Done {{ }}
            }}"
        )
    };
    format!(
        "event eStep;
        machine Main {{ start state Init {{ entry {{ new A(); new B(); new C(); }} }} }}
        {} {} {}
        test tcSteps [main = Main]: {{ Main, A, B, C }};",
        stepper("A"),
        stepper("B"),
        stepper("C")
    )
}

/// Auto mode's exhaustive search and its samples keep separate coverage, as do the parts of
/// a split search: a schedule that repeats what another reached is not new behavior.
#[test]
fn a_schedule_is_novel_only_when_no_earlier_one_reached_its_behavior() {
    for strategy in [StrategyKind::Auto, StrategyKind::Random] {
        let opts = CheckerOptions {
            strategy,
            iterations: 4_000,
            seed: 1,
            activity_coverage: true,
            search: SearchLimits { settle_floor: usize::MAX, settle_factor: 1, ..Default::default() },
            ..Default::default()
        };
        let r = search(&same_behavior(), &opts, 2);
        assert_eq!(r.last_novel, 1, "only the first schedule reaches new behavior");
    }
}
