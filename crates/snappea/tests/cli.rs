//! End-to-end tests of the `snappea` command line on an in-memory host.
mod common;

use common::{compat, run_threads, snappea};

use std::path::Path;

use snappea::host::{Host, MemHost, Threads};

const COINS: &str = "machine M {\n\
       start state S {\n\
         entry {\n\
           var n: int;\n\
           while (n < 6) {\n\
             if ($) { n = n + 1; } else { goto Done; }\n\
           }\n\
           assert false, \"six heads\";\n\
         }\n\
       }\n\
       state Done { }\n\
     }\n\
     machine Fine { start state S { } }\n\
     // snappea-lint: allow no-model-machine -- CLI regression fixture keeps behavior in the entry machine\n\
     test tcCoins [main=M]: { M };\n\
     // snappea-lint: allow no-model-machine -- CLI regression fixture keeps behavior in the entry machine\n\
     test tcFine [main=Fine]: { Fine };\n";

/// A host with four threads and `coins.p`.
fn host() -> MemHost {
    let mut h = MemHost::new("/w");
    h.threads = Some(Threads { available: 4, run: run_threads });
    h.add_file("coins.p", COINS);
    h
}

fn read(h: &MemHost, path: &str) -> String {
    h.read_to_string(Path::new(path)).unwrap_or_else(|e| panic!("{}: {}", path, e))
}

const OUT: &str = "PCheckerOutput/tcCoins";

/// The names of the files in `dir`.
fn names(h: &MemHost, dir: &str) -> Vec<String> {
    h.files_under(dir).iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect()
}

#[test]
fn check_finds_a_bug_that_replays() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["check", "tcCoins", "--seed", "2"]), 1, "{}", h.stdout);
    // one line per test case, the bug's report and how to replay it; no upstream progress
    assert!(
        h.stdout.starts_with("Checking generatedOutput: 1 test case\nFAIL  tcCoins (bug found after "),
        "{}",
        h.stdout
    );
    assert!(
        h.stdout.contains(
            "\n      Assertion Failed: coins.p:8:1 six heads\n      Replay: snappea replay PCheckerOutput/tcCoins/bug.schedule\n"
        ),
        "{}",
        h.stdout
    );
    assert!(h.stdout.ends_with("\n1 of 1 test case failed in 0.00s. Output: PCheckerOutput/\n"), "{}", h.stdout);
    assert!(!h.stdout.contains("Checker found a bug."), "{}", h.stdout);
    // the test case's folder, with fixed names; coverage and the summary go to the console
    assert_eq!(names(&h, OUT), ["bug.schedule", "bug.trace.json", "bug.txt"]);
    assert!(read(&h, &format!("{}/bug.txt", OUT)).contains("six heads"));
    let schedule = format!("{}/bug.schedule", OUT);
    assert!(read(&h, &schedule).contains("--test-method:tcCoins\n"));
    assert_eq!(snappea(&mut h, &["replay", &schedule]), 1, "{}{}", h.stdout, h.stderr);
    assert_eq!(
        h.stdout,
        "Replaying tcCoins from PCheckerOutput/tcCoins/bug.schedule\nReproduced the bug (0.00s):\n      Assertion Failed: coins.p:8:1 six heads\nRun with --verbose to see the schedule's log.\n"
    );
    // a run without a bug replaces the previous run's files
    h.add_file("coins.p", &COINS.replace("assert false, \"six heads\";", ""));
    assert_eq!(snappea(&mut h, &["check", "coins.p", "tcCoins"]), 0, "{}", h.stdout);
    assert!(names(&h, OUT).is_empty());
    assert!(h.stdout.contains("\nok    tcCoins (proved, "), "{}", h.stdout);
    // one of two test cases was selected, so mutation testing is skipped, and the summary says so
    assert!(
        h.stdout.ends_with(
            "\n🫛 The test case passed in 0.00s. Output: PCheckerOutput/\n\
             warning: not a full check: skipped mutation testing (only some test cases were selected). \
             Check again without these options before finishing.\n"
        ),
        "{}",
        h.stdout
    );
}

#[test]
fn the_replay_command_names_the_sources() {
    let mut h = host();
    h.add_file("my model/coins.p", COINS);
    assert_eq!(snappea(&mut h, &["check", "my model/coins.p", "tcCoins", "--seed", "2"]), 1, "{}", h.stdout);
    let replay = "snappea replay PCheckerOutput/tcCoins/bug.schedule 'my model/coins.p'";
    assert!(h.stdout.contains(&format!("      Replay: {}\n", replay)), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["replay", "PCheckerOutput/tcCoins/bug.schedule", "my model/coins.p"]), 1);
}

#[test]
fn replay_accepts_step_options_for_existing_compat_traces() {
    let mut h = MemHost::new("/w");
    h.add_file("ping.p", "event ePing; machine Loop { start state S { entry { send this, ePing; } on ePing do { send this, ePing; } } } test tcLoop [main=Loop]: { Loop };");
    assert_eq!(
        compat(&mut h, &["check", "-tc", "tcLoop", "--schedules", "3", "--max-steps", "50", "--fail-on-maxsteps"]),
        1,
        "{}{}",
        h.stdout,
        h.stderr
    );
    let path = "PCheckerOutput/tcLoop/BugFinding/generatedOutput_0_0.schedule";
    assert_eq!(
        snappea(&mut h, &["replay", path, "ping.p", "--max-steps", "50", "--fail-on-max-steps"]),
        1,
        "{}{}",
        h.stdout,
        h.stderr
    );
    assert!(h.stdout.contains("Reproduced the bug"));
}

#[test]
fn verbose_shows_progress() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["check", "tcCoins", "--seed", "2", "-v"]), 1, "{}", h.stdout);
    for s in [".. Test case :: tcCoins", "Checker found a bug.", "..... Writing PCheckerOutput/tcCoins/bug.schedule"] {
        assert!(h.stdout.contains(s), "{}: {}", s, h.stdout);
    }
    assert!(h.stdout.contains("\nFAIL  tcCoins (bug found after "), "{}", h.stdout);
}

/// Issue #106: foreign files would be left out of the check, so they fail it unless the
/// check opts out explicitly.
#[test]
fn foreign_files_fail_the_check_unless_ignored_explicitly() {
    let mut h = host();
    h.add_file(
        "p.pproj",
        "<Project><ProjectName>P</ProjectName><InputFiles><PFile>./coins.p</PFile><PFile>./F.cs</PFile></InputFiles></Project>",
    );
    h.add_file("F.cs", "");
    assert_eq!(snappea(&mut h, &["check", "tcFine"]), 2, "{}", h.stdout);
    assert!(h.stderr.contains("the project lists foreign file /w/F.cs, which snappea cannot run"), "{}", h.stderr);
    assert!(h.stderr.contains("hint: ") && h.stderr.contains("--ignore-foreign-files"), "{}", h.stderr);
    assert!(!h.stdout.contains("Checking "), "{}", h.stdout);

    assert_eq!(snappea(&mut h, &["check", "tcFine", "--ignore-foreign-files"]), 0, "{}{}", h.stdout, h.stderr);
    assert!(!h.stdout.contains("foreign") && !h.stderr.contains("foreign"), "{}{}", h.stdout, h.stderr);
    // listing and linting run nothing, so nothing is left out
    assert_eq!(snappea(&mut h, &["tests"]), 0, "{}", h.stderr);
    assert!(h.stdout.contains("tcFine"));

    // snappea-compat keeps upstream's warning
    assert_eq!(compat(&mut h, &["check", "-tc", "tcFine", "--schedules", "1"]), 0, "{}", h.stdout);
    assert!(h.stdout.contains("Warning: foreign file /w/F.cs is ignored;"), "{}", h.stdout);
}

#[test]
fn included_projects_are_found_beside_the_project_file() {
    let mut h = MemHost::new("/w");
    h.add_file(
        "app/App.pproj",
        "<Project><ProjectName>App</ProjectName><InputFiles><PFile>./coins.p</PFile></InputFiles>\
         <IncludeProject>../lib/Lib.pproj</IncludeProject></Project>",
    );
    h.add_file("app/coins.p", COINS);
    h.add_file(
        "lib/Lib.pproj",
        "<Project><ProjectName>Lib</ProjectName><InputFiles><PFile>./lib.p</PFile></InputFiles></Project>",
    );
    h.add_file("lib/lib.p", "machine Lib { start state S { } }\ntest tcLib [main=Lib]: { Lib };\n");
    assert_eq!(snappea(&mut h, &["tests", "app/App.pproj"]), 0, "{}{}", h.stdout, h.stderr);
    assert_eq!(h.stdout, "tcCoins\ntcFine\ntcLib\n");
    // upstream resolves them against the current folder
    assert_eq!(compat(&mut h, &["check", "-pp", "app/App.pproj", "--list-tests"]), 1);
    assert!(h.stderr.contains("Illegal P project file name ../lib/Lib.pproj"), "{}", h.stderr);
}

#[test]
fn tests_are_arguments() {
    let mut h = host();
    // all test cases by default; a bug in any fails the run
    assert_eq!(snappea(&mut h, &["check", "--seed", "2"]), 1, "{}", h.stdout);
    assert!(h.stdout.contains("\nFAIL  tcCoins (") && h.stdout.contains("\nok    tcFine (proved, "), "{}", h.stdout);
    assert!(h.stdout.ends_with("\n1 of 2 test cases failed in 0.00s. Output: PCheckerOutput/\n"), "{}", h.stdout);
    assert!(h.is_dir(Path::new("/w/PCheckerOutput/tcFine")));
    assert_eq!(snappea(&mut h, &["check", "coins.p", "tcF*"]), 0, "{}", h.stdout);
    assert!(!h.stdout.contains("tcCoins"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["check", "tcNope"]), 2);
    assert_eq!(h.stderr, "error: no test case matches 'tcNope'. Test cases: tcCoins, tcFine\n");
}

#[test]
fn tests_lists_test_cases() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["tests"]), 0);
    assert_eq!(h.stdout, "tcCoins\ntcFine\n");
    h.add_file("coins.p", "machine M { start state S { entry { x = 1; } } }");
    assert_eq!(snappea(&mut h, &["tests", "coins.p"]), 2);
    assert!(h.stdout.starts_with("error: could not find variable 'x'\n  --> coins.p:1:37\n"), "{}", h.stdout);
    assert!(h.stdout.contains("= help: declare the variable before using it"), "{}", h.stdout);
    assert!(h.stdout.ends_with("The model has 1 error; fix it and run the command again.\n"), "{}", h.stdout);
}

#[test]
fn command_line_errors_exit_with_2() {
    let mut h = host();
    for (args, err) in [
        (&["check", "--bogus"][..], "error: unknown option '--bogus'\n"),
        (&["check", "--timeout", "5d"], "error: bad duration '5d' (examples: 90, 90s, 5m, 1h)\n"),
        (&["check", "-j", "0"], "error: '--workers' needs at least 1 worker\n"),
        (&["replay"], "error: no .schedule file given\n"),
        (
            &["frobnicate"],
            "error: unknown command 'frobnicate'; commands: check, replay, tests, observe, coverage, guide, version\n",
        ),
    ] {
        assert_eq!(snappea(&mut h, args), 2, "{:?}", args);
        assert!(h.stderr.starts_with(err), "{:?}: {}", args, h.stderr);
    }
    assert_eq!(snappea(&mut h, &["check", "--help"]), 0);
    assert!(h.stdout.starts_with("Usage: snappea check"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &[]), 0);
    assert!(h.stdout.starts_with("🫛 snappea checks P models."), "{}", h.stdout);
}

#[test]
fn native_scheduling_controls_are_removed_and_compat_keeps_them() {
    let mut h = host();
    for option in [
        "--schedules",
        "--strategy",
        "--exhaustive",
        "--max-steps",
        "--fair-max-steps",
        "--fail-on-max-steps",
        "--timeline",
        "--timeline-payload",
    ] {
        assert_eq!(snappea(&mut h, &["check", option]), 2, "{option}: {}", h.stderr);
        assert!(h.stderr.contains("unknown option"), "{option}: {}", h.stderr);
    }
    for strategy in ["--sch-random", "--sch-feedback", "--sch-rl"] {
        assert_eq!(
            compat(&mut h, &["check", "-tc", "tcCoins", "--schedules", "1000", "--seed", "3", strategy]),
            if strategy == "--sch-rl" { 0 } else { 1 },
            "{}{}",
            h.stdout,
            h.stderr
        );
    }
    assert_eq!(compat(&mut h, &["check", "-tc", "tcFine", "--mode", "pex"]), 0, "{}{}", h.stdout, h.stderr);
    assert_eq!(snappea(&mut h, &["check", "--help"]), 0);
    assert!(h.stdout.contains("--effort <LEVEL>"));
    assert!(!h.stdout.contains("--strategy"));
}

#[test]
fn observe_has_no_parser_option_and_compat_keeps_it() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["observe", "--spec", "S", "--parser", "JsonLines"]), 2);
    assert!(h.stderr.contains("unknown option '--parser'"), "{}", h.stderr);
    assert_eq!(compat(&mut h, &["observe", "--help"]), 0);
    assert!(h.stdout.contains("--parser"), "{}", h.stdout);
}

/// The schedule count of the `FAIL`/`ok` line of `test`.
fn schedules(stdout: &str, test: &str) -> usize {
    let line = stdout.lines().find(|l| l.contains(&format!(" {} (", test))).unwrap();
    let words: Vec<&str> = line.split([' ', '(']).filter(|w| !w.is_empty()).collect();
    let i = words.iter().position(|w| w.starts_with("schedule")).unwrap();
    words[i - 1].parse().unwrap()
}

#[test]
fn workers_find_a_bug_that_replays() {
    for seed in ["1", "2", "3", "4", "5"] {
        let mut h = host();
        // `--max-bugs 1`: the run ends at the first bug, so the bug's trace holds the
        // statistics of the whole run, as the FAIL line counts them
        assert_eq!(snappea(&mut h, &["check", "tcCoins", "--seed", seed, "--max-bugs", "1"]), 1, "{}", h.stdout);
        let txt = read(&h, &format!("{}/bug.txt", OUT));
        assert!(txt.contains("<ErrorLog> Assertion Failed: coins.p:8:1 six heads"), "{}", txt);
        // the trace ends with the statistics of the whole search, as the console reports them
        let n = schedules(&h.stdout, "tcCoins");
        assert!(txt.contains(&format!("<StrategyLog> Explored {} schedules", n)), "{}\n{}", n, txt);
        assert!(n < 5000);
        let schedule = format!("{}/bug.schedule", OUT);
        assert_eq!(snappea(&mut h, &["replay", &schedule]), 1, "{}", h.stdout);
        assert!(h.stdout.contains("Reproduced the bug"), "{}", h.stdout);
    }
}

#[test]
fn workers_share_the_schedule_count() {
    use snappea::driver::check::{self, CheckConfig, Style};
    let mut h = host();
    h.add_file("coins.p", &COINS.replace("assert false", "assert true"));
    // the driver's progress is numbered across workers, each number once
    h.stdout.clear();
    let mut cfg = CheckConfig {
        style: Style::Snappea,
        workers: Some(4),
        iterations: 1003,
        seed: Some(9),
        test_case_name: "tcCoins".into(),
        ..CheckConfig::upstream()
    };
    cfg.input.pfiles = vec!["coins.p".into()];
    check::resolve_sources(&mut h, &mut cfg).unwrap();
    let loaded = check::load(&mut h, &cfg).unwrap();
    check::set_output_directory(&mut h, &mut cfg).unwrap();
    let case = check::testing_process(&mut h, &loaded, &cfg).unwrap();
    assert_eq!((case.schedules, case.bugs), (1003, 0));
    assert!(h.stdout.contains("..... Explored 1003 schedules\n"), "{}", h.stdout);
    let progress: Vec<&str> = h.stdout.lines().filter(|l| l.starts_with("..... Schedule #")).collect();
    let mut sorted = progress.clone();
    sorted.sort_by_key(|l| l[16..].parse::<usize>().unwrap());
    sorted.dedup();
    assert_eq!(sorted.len(), 28, "{:?}", progress);
}

/// The JSON of a check, without what the machine decides: how long it took, and memory use.
fn same_everywhere(json: &str) -> serde_json::Value {
    fn strip(v: &mut serde_json::Value) {
        match v {
            serde_json::Value::Object(o) => {
                o.retain(|k, _| k != "seconds" && !k.contains("memory"));
                o.values_mut().for_each(strip);
            }
            serde_json::Value::Array(a) => a.iter_mut().for_each(strip),
            _ => {}
        }
    }
    let mut v = serde_json::from_str(json).unwrap();
    strip(&mut v);
    v
}

/// Also mutation testing, and at a limit: neither the workers nor their timing show.
#[test]
fn a_check_does_not_depend_on_the_workers() {
    let check = |args: &[&str]| {
        let mut h = MemHost::new("/w");
        h.threads = Some(Threads { available: 4, run: run_threads });
        h.add_file("counter.p", COUNTER);
        h.add_file("coins.p", COINS);
        snappea(&mut h, &[&["check", "--strict", "--json", "--effort", "low"], args].concat());
        same_everywhere(&h.stdout)
    };
    for model in ["counter.p", "coins.p"] {
        let one = check(&[model, "-j", "1"]);
        assert!(one["mutation"].is_object(), "{one}");
        for workers in ["2", "3", "4"] {
            assert_eq!(check(&[model, "-j", workers]), one, "{model} on {workers} workers");
        }
        assert_eq!(check(&[model]), one, "{model}, one worker per core");
    }
}

#[test]
fn a_check_that_reaches_the_timeout_fails_as_unfinished() {
    fn clock() -> f64 {
        static SECONDS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        SECONDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as f64
    }
    let mut h = host();
    h.clock = clock;
    // the limit is on the whole command: later test cases get no time of their own
    let args = ["check", "--timeout", "2s", "--warn", "all", "--no-mutation"];
    assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 1, "{}{}", h.stdout, h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["summary"]["status"], "timeout", "{v}");
    let cases = v["test_cases"].as_array().unwrap();
    assert!(cases.iter().all(|c| c["stopped_by"] == "timeout" && c["result"] == "not_finished"), "{v}");
    assert_eq!(snappea(&mut h, &args), 1);
    assert!(h.stdout.contains("The check did not finish: it reached --timeout"), "{}", h.stdout);
    assert!(h.stderr.contains("Raise or drop --timeout") || h.stdout.contains("Raise or drop --timeout"));

    // a lint failure does not hide it
    h.add_file("m.p", "event eUnused; machine M { start state S { entry { assert $ == $; } } } test tc [main=M]: {M};");
    let args = ["check", "m.p", "--timeout", "2s", "--no-mutation"];
    assert_eq!(snappea(&mut h, &args), 2, "{}{}", h.stdout, h.stderr);
    assert!(h.stdout.contains("The check did not finish: it reached --timeout"), "{}", h.stdout);
    assert!(h.stdout.contains("lint failed"), "{}", h.stdout);
}

#[test]
fn a_random_seed_is_printed_and_repeats() {
    let mut h = host();
    snappea(&mut h, &["check", "tcCoins", "--seed", "random"]);
    let seed = h.stdout.split("--seed ").nth(1).expect("the seed is printed").split(')').next().unwrap().to_string();
    let first: Vec<String> = h.stdout.lines().filter(|l| l.contains("schedule")).map(str::to_string).collect();
    snappea(&mut h, &["check", "tcCoins", "--seed", &seed]);
    assert!(first.iter().filter(|l| l.starts_with("FAIL")).all(|l| h.stdout.contains(&l[..l.rfind(',').unwrap()])));
}

#[test]
fn exhaustive_search_writes_pex_output() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["check", "tcCoins"]), 1, "{}", h.stdout);
    assert!(h.is_file(Path::new("/w/PCheckerOutput/tcCoins/bug.schedule")));
    assert_eq!(snappea(&mut h, &["check", "tcFine"]), 0, "{}", h.stdout);
    assert!(
        h.stdout.contains(
            "
ok    tcFine (proved, "
        ),
        "{}",
        h.stdout
    );
}

/// The time-tracking example of `design/time`.
fn retry_budget() -> MemHost {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../design/time/RetryBudget");
    let mut h = MemHost::new("/w");
    for rel in [
        "RetryBudget.pproj",
        "PSrc/Timer.p",
        "PSrc/Time.p",
        "PSrc/RetryClient.p",
        "PSpec/Budget.p",
        "PTst/Test.p",
        "PTst/latency.toml",
    ] {
        h.add_file(rel, &std::fs::read_to_string(dir.join(rel)).unwrap());
    }
    h
}

#[test]
fn time_tracking() {
    let mut h = retry_budget();
    let schedule = "PCheckerOutput/tcRetry/bug.schedule";
    for (latency, header) in [
        ("PTst/latency.toml", "--snappea-time:timed=1;profile=same-az\n"),
        ("PTst/latency.toml:cross-region", "--snappea-time:timed=1;profile=cross-region\n"),
    ] {
        let code = snappea(&mut h, &["check", "tcRetry", "--seed", "1", "--latency", latency, "--timed"]);
        assert_eq!(code, 1, "{}{}", h.stdout, h.stderr);
        assert!(read(&h, schedule).contains(header), "{}", read(&h, schedule));
    }
    assert_eq!(snappea(&mut h, &["replay", schedule]), 1, "{}{}", h.stdout, h.stderr);
    assert_eq!(snappea(&mut h, &["check", "--latency", "missing.toml"]), 2);
    assert!(h.stderr.contains("error: cannot read latency file 'missing.toml'"), "{}", h.stderr);
}

#[test]
fn coverage_merge() {
    let mut h = host();
    // snappea's report files; snappea-compat reads only upstream's names
    let report = r#"{"version": 1, "testCase": "tcA", "scenarios": [{"name": "S", "satisfied": true, "satisfyingSchedules": 1, "distinctSatisfyingTimelines": 1, "maxStatesVisited": 1, "monitorStates": 1}]}"#;
    h.add_file("out/tcA/scenario_coverage.json", report);
    assert_eq!(snappea(&mut h, &["coverage", "merge", "out"]), 0, "{}", h.stderr);
    assert!(h.stdout.contains("tcA"), "{}", h.stdout);
    assert_eq!(compat(&mut h, &["merge-scenario-coverage", "out"]), 0);
    assert!(!h.stdout.contains("tcA"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["coverage", "merge", "nowhere"]), 2);
    assert_eq!(h.stderr, "error: directory not found: nowhere\n");
    assert_eq!(snappea(&mut h, &["coverage", "merge"]), 0, "{}", h.stderr);
    assert_eq!(snappea(&mut h, &["coverage"]), 2);
}

#[test]
fn observe_has_its_own_options() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["observe", "--help"]), 0);
    assert!(h.stdout.starts_with("Usage: snappea observe [SOURCE...] [LOG...] --spec <NAME>"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["observe"]), 2);
    assert!(h.stderr.starts_with("error: name the specs to check with --spec"), "{}", h.stderr);
    // PObserve's options are snappea-compat's
    assert_eq!(snappea(&mut h, &["observe", "--spec", "S", "--outputDir", "o"]), 2);
    assert!(h.stderr.starts_with("error: unknown option '--outputDir'"), "{}", h.stderr);
}

#[test]
fn live_observe_rejects_incompatible_inputs_before_loading_project() {
    let mut h = host();
    h.add_file("a.log", "");
    for (args, err) in [
        (&["observe", "--spec", "Inventory", "--stdin", "a.log"][..], "cannot be combined with log files"),
        (&["observe", "--spec", "Inventory", "--stdin", "--p-trace"], "'--p-trace' cannot be combined with live input"),
        (&["observe", "--spec", "Inventory", "--live", "a", "--live", "b"], "several live inputs need --sequence"),
        (&["observe", "--spec", "Inventory", "--stdin", "--live", "-"], "stdin can be read only once"),
        (&["observe", "--spec", "Inventory", "a.log", "--record", "r"], "apply to live input"),
        (&["observe", "--spec", "Inventory"], "no logs given"),
        (&["observe", "--spec", "A", "--all-specs", "a.log"], "cannot be combined"),
        (&["observe", "--spec", "A", "--exclude-spec", "B", "a.log"], "'--exclude-spec' needs '--all-specs'"),
    ] {
        assert_eq!(snappea(&mut h, args), 2, "{:?}", args);
        assert!(h.stderr.contains(err), "{:?}: {}", args, h.stderr);
    }
}

#[test]
fn observe_prints_each_spec_and_its_errors() {
    let mut h = host();
    h.add_file("inventory.p", include_str!("../../../examples/python/specs/inventory.p"));
    h.add_file(
        "logs/a.jsonl",
        "{\"event\":\"eStocked\",\"key\":\"c\",\"payload\":{\"units\":1},\"timestamp\":1}\n\
         {\"event\":\"eReserved\",\"key\":\"c\",\"payload\":{\"order\":\"o\",\"units\":5},\"timestamp\":2}\n",
    );
    let code = snappea(&mut h, &["observe", "inventory.p", "logs", "--spec", "InventoryCorrect"]);
    assert_eq!(code, 1, "{}{}", h.stdout, h.stderr);
    let mut lines = h.stdout.lines();
    assert_eq!(lines.next(), Some("FAIL  InventoryCorrect (1 error; 2 events, 1 key)"), "{}", h.stdout);
    assert!(lines.next().unwrap().starts_with("      key c: "), "{}", h.stdout);
    // the events leading up to it, with --verbose
    assert_eq!(snappea(&mut h, &["observe", "inventory.p", "logs", "--spec", "InventoryCorrect", "-v"]), 1);
    assert!(h.stdout.contains("        | {\"event\":\"eReserved\""), "{}", h.stdout);
    // a spec that does not exist
    assert_eq!(snappea(&mut h, &["observe", "inventory.p", "logs", "--spec", "Nope"]), 2);
    assert!(h.stderr.starts_with("error: no spec named Nope. Specs: InventoryCorrect"), "{}", h.stderr);
    // a log that is not a P trace, with one spec
    h.add_file("bad.json", "{not json");
    assert_eq!(snappea(&mut h, &["observe", "inventory.p", "bad.json", "--p-trace", "--spec", "InventoryCorrect"]), 2);
    assert!(h.stderr.starts_with("error: cannot read log /w/bad.json: "), "{}", h.stderr);
    assert!(h.stdout.is_empty(), "{}", h.stdout);
}

#[test]
fn observe_reports_coverage_and_merges_it_without_the_sources() {
    let mut h = host();
    h.add_file("inventory.p", include_str!("../../../examples/python/specs/inventory.p"));
    let stocked = "{\"event\":\"eStocked\",\"key\":\"c\",\"payload\":{\"units\":3},\"timestamp\":1}\n";
    let reserved =
        "{\"event\":\"eReserved\",\"key\":\"c\",\"payload\":{\"order\":\"o\",\"units\":2},\"timestamp\":2}\n";
    let released =
        "{\"event\":\"eReleased\",\"key\":\"c\",\"payload\":{\"order\":\"o\",\"units\":2},\"timestamp\":3}\n";
    h.add_file("a.jsonl", &format!("{stocked}{reserved}"));
    h.add_file("b.jsonl", &format!("{stocked}{reserved}{released}"));
    let observe = |h: &mut MemHost, log: &str, report: &str| {
        snappea(h, &["observe", "inventory.p", log, "--spec", "InventoryCorrect", "--json-report", report])
    };
    assert_eq!(observe(&mut h, "a.jsonl", "a.json"), 0, "{}", h.stderr);
    // `assert false` handlers must never run, so they are not counted
    assert!(
        h.stdout.contains("\n      Coverage: 2/2 states, 8/12 statements, 0/0 branches, 2/3 event handlers\n"),
        "{}",
        h.stdout
    );
    assert!(
        h.stdout.contains(
            "Not covered by the events:\n  inventory.p:30  InventoryCorrect.Ready, on eReleased: never handled\n"
        ),
        "{}",
        h.stdout
    );
    assert_eq!(observe(&mut h, "b.jsonl", "b.json"), 0, "{}", h.stderr);
    assert!(!h.stdout.contains("Not covered"), "{}", h.stdout);
    // merged without the sources: the union of what ran
    h.add_file("inventory.p", "");
    assert_eq!(
        snappea(&mut h, &["coverage", "merge-observe", "a.json", "--json-report", "suite.json"]),
        0,
        "{}",
        h.stderr
    );
    assert!(h.stdout.contains("InventoryCorrect: 2/2 states, 8/12 statements"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["coverage", "merge-observe", "suite.json", "b.json", "--format", "text"]), 0);
    assert_eq!(
        h.stdout,
        "Coverage:\n  InventoryCorrect: 2/2 states, 12/12 statements, 0/0 branches, 3/3 event handlers\n"
    );
    // merging again changes nothing
    let merged = read(&h, "suite.json");
    h.add_file("again.json", &merged);
    assert_eq!(snappea(&mut h, &["coverage", "merge-observe", "suite.json", "again.json", "--json"]), 0);
    let value = |t: &str| serde_json::from_str::<serde_json::Value>(t).unwrap();
    assert_eq!(value(&h.stdout), value(&merged));
    h.add_file("bad.json", "{}");
    assert_eq!(snappea(&mut h, &["coverage", "merge-observe", "bad.json", "--format", "text"]), 2);
    assert!(h.stderr.contains("specs must be an array"), "{}", h.stderr);
}

#[test]
fn output_is_text_unless_json_is_asked_for() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["tests"]), 0);
    assert_eq!(h.stdout, "tcCoins\ntcFine\n");
    assert_eq!(snappea(&mut h, &["tests", "--format", "json"]), 0);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v, serde_json::json!({"exit_code": 0, "test_cases": ["tcCoins", "tcFine"]}));
    h.env.insert("SNAPPEA_FORMAT".into(), "json".into());
    assert_eq!(snappea(&mut h, &["tests"]), 0);
    assert!(h.stdout.starts_with('{'), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["tests", "--format", "text"]), 0);
    assert_eq!(h.stdout, "tcCoins\ntcFine\n");
    h.env.remove("SNAPPEA_FORMAT");
    assert_eq!(snappea(&mut h, &["tests", "--json"]), 0);
    assert!(h.stdout.starts_with('{'), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["tests", "--json", "--format", "text"]), 2);
    // a failure reports its error in the JSON
    assert_eq!(snappea(&mut h, &["check", "tcNope", "--json"]), 2);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["exit_code"], 2);
    assert!(v["error"].as_str().unwrap().starts_with("no test case matches 'tcNope'"), "{}", v);
    // a check: each test case, and the code no test case ran
    assert_eq!(snappea(&mut h, &["check", "tcCoins", "--seed", "2", "--json"]), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["exit_code"], 1);
    let case = &v["test_cases"][0];
    assert_eq!(case["result"], "bug");
    assert_eq!(case["bug"]["report"], "Assertion Failed: coins.p:8:1 six heads");
    assert_eq!(case["bug"]["replay"], "snappea replay PCheckerOutput/tcCoins/bug.schedule");
    assert_eq!(case["coverage"]["branches"], serde_json::json!({"covered": 2, "total": 2}));
    assert!(v["coverage"]["uncovered"].is_array(), "{}", v);
}

/// Issue #47: a misspelled event name is silently dropped unless `--unknown-events` asks.
#[test]
fn observe_reports_a_misspelled_event_name() {
    let mut h = host();
    let spec = include_str!("../../../examples/python/specs/inventory.p");
    h.add_file("inventory.p", spec);
    h.add_file(
        "typo.jsonl",
        "{\"event\":\"eStocked\",\"key\":\"c\",\"payload\":{\"units\":1},\"timestamp\":1}\n\
         {\"event\":\"eReserverd\",\"key\":\"c\",\"payload\":{\"order\":\"o\",\"units\":5},\"timestamp\":2}\n",
    );
    let args = |policy: &'static str| {
        let mut a = vec!["observe", "inventory.p", "--spec", "InventoryCorrect", "-l", "typo.jsonl"];
        a.extend(["--strict", "--json-report", "r.json"]);
        if !policy.is_empty() {
            a.extend(["--unknown-events", policy]);
        }
        a
    };
    // the default is error (issue #106); ignore is the explicit choice for mixed logs
    assert_eq!(snappea(&mut h, &args("")), 2);
    assert!(h.stdout.contains("did you mean eReserved?"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &args("ignore")), 0);
    assert!(h.stderr.is_empty());
    assert!(!read(&h, "r.json").contains("eReserverd"));

    assert_eq!(snappea(&mut h, &args("warn")), 0);
    assert_eq!(
        h.stderr,
        "warning: Unknown event 'eReserverd': not declared in the P sources (1 occurrence, first at typo.jsonl:2); did you mean eReserved?\n"
    );
    let report: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    assert_eq!(report["specs"][0]["errors"].as_array().unwrap().len(), 0);
    assert_eq!(report["specs"][0]["warnings"].as_array().unwrap().len(), 1);
    assert_eq!(report["specs"][0]["unknown_events"][0]["suggestion"], "eReserved");

    assert_eq!(snappea(&mut h, &args("error")), 2);
    assert!(h.stdout.contains("did you mean eReserved?"), "{}", h.stdout);
    let report: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    assert_eq!(report["exit_code"], 2);
    let error = &report["specs"][0]["errors"][0];
    assert_eq!(error["kind"], "unknown_event");
    assert!(error["message"].as_str().unwrap().contains("'eReserverd'"));
    assert_eq!(report["specs"][0]["unknown_events"][0]["location"], "typo.jsonl:2");

    assert_eq!(snappea(&mut h, &args("loud")), 2);
    assert!(h.stderr.contains("ignore, warn or error"), "{}", h.stderr);

    // an unknown event in a key `--key` did not select says so
    let mut a = args("error");
    a.extend(["--key", "other"]);
    assert_eq!(snappea(&mut h, &a), 2);
    assert!(h.stdout.contains("first at typo.jsonl:2), in key c (not selected)"), "{}", h.stdout);
    let report: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    assert_eq!(report["specs"][0]["unknown_events"][0]["unselected_key"], "c");
}

#[test]
fn unhandled_events_name_the_state_and_the_fix() {
    let mut h = host();
    h.add_file(
        "u.p",
        "event eIncrement;\n\
         event eReply: int;\n\
         machine Client {\n\
           start state S {\n\
             entry { receive { case eReply: (x: int) { } } }\n\
           }\n\
         }\n\
         machine Main { start state S { entry { var c: Client; c = new Client(); send c, eIncrement; send c, eReply, 1; } } }\n\
         spec Sp observes eReply { start state W { } }\n\
         test tc [main=Main]: { Main, Client };\n\
         test tcSpec [main=Main]: assert Sp in { Main, Client };\n",
    );
    let check = |h: &mut MemHost, tc: &str| {
        let args = ["--format", "text", "check", "u.p", tc, "--no-mutation", "--warn", "lint"];
        assert_eq!(snappea(h, &args), 1, "{}{}", h.stdout, h.stderr);
        h.stdout.clone()
    };
    let out = check(&mut h, "tc");
    assert!(out.contains("error: Client(2) in state 'S' received event 'eIncrement' that it cannot handle"), "{out}");
    assert!(out.contains("--> u.p:4:"), "{out}");
    assert!(out.contains("`defer eIncrement;` to keep it for a later state, or `ignore eIncrement;`"), "{out}");
    assert!(out.contains("The `receive` at u.p:5:"), "{out}");
    let out = check(&mut h, "tcSpec");
    assert!(out.contains("spec Sp in state 'W' has no handler for observed event 'eReply'"), "{out}");
    assert!(out.contains("`ignore eReply;`"), "{out}");
}

const PING: &str = "event ePing: machine;\n\
     event ePong;\n\
     event eStop;\n\
     machine Server {\n\
       start state Ready {\n\
         on ePing do (from: machine) {\n\
           if (from == this) { print \"self\"; }\n\
           send from, ePong;\n\
         }\n\
         on eStop goto Stopped;\n\
         on ePong do { assert false, \"unexpected\"; }\n\
       }\n\
       state Stopped { entry { print \"stopped\"; } }\n\
     }\n\
     machine Client {\n\
       start state Init {\n\
         entry {\n\
           var i: int;\n\
           send new Server(), ePing, this;\n\
           while (i > 0) {\n\
             i = i - 1;\n\
             print \"never\";\n\
           }\n\
         }\n\
         ignore ePong;\n\
       }\n\
     }\n\
     test tcPing [main=Client]: { Client, Server };\n";

#[test]
fn check_reports_what_never_ran() {
    let mut h = host();
    h.add_file("ping.p", PING);
    assert_eq!(
        snappea(
            &mut h,
            &["check", "ping.p", "--warn", "coverage", "--warn", "mutation", "--json-report", "result.json"]
        ),
        0,
        "{}",
        h.stdout
    );
    // `assert false` marks code that must never run: it is neither counted nor listed
    assert!(
        h.stdout
            .contains("\n      Coverage: 4/8 statements, 1/2 branches, 1/2 event handlers, 2/4 condition outcomes\n"),
        "{}",
        h.stdout
    );
    let expected = "Not covered by the test case:\n  \
         ping.p:7      Server.Ready, on ePing: if (from == this) never true\n  \
         ping.p:10     Server.Ready, on eStop: goto Stopped never taken\n  \
         ping.p:13     Server.Stopped entry: never ran\n  \
         ping.p:21-22  Client.Init entry: not reached: i = i - 1;\n";
    assert!(h.stdout.contains(expected), "{}", h.stdout);
    assert!(h.stdout.contains("Informational condition coverage (does not fail the check):"), "{}", h.stdout);
    assert!(h.stdout.contains("No schedule of the selected tests reaches these gaps"), "{}", h.stdout);
    // the JSON result has the same, and all of it
    let result: serde_json::Value = serde_json::from_str(&read(&h, "result.json")).unwrap();
    assert_eq!(
        result["coverage"]["uncovered"][5],
        serde_json::json!({"file": "ping.p", "line": 21, "end_line": 22, "context": "Client.Init entry",
            "what": "not reached: i = i - 1;"})
    );
    // no coverage files
    assert!(names(&h, "PCheckerOutput/tcPing").is_empty());
}

#[test]
fn check_requires_aggregate_coverage_and_supports_scoped_suppressions() {
    let mut h = host();
    h.add_file(
        "coverage.p",
        "event ePing;\n\
         machine Main { start state S { entry { print \"entry\"; } on ePing do { print \"ping\"; } } }\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation", "--json-report", "r.json"]), 1);
    let json = read(&h, "r.json");
    let result: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(result["summary"]["coverage_failed"], true);
    assert_eq!(result["coverage"]["statements"], serde_json::json!({"covered": 1, "total": 2}));
    assert_eq!(result["coverage"]["handlers"], serde_json::json!({"covered": 0, "total": 1}));
    assert_eq!(result["coverage"]["required"]["handlers"], serde_json::json!({"covered": 0, "total": 1}));
    assert_eq!(result["coverage"]["uncovered_required"].as_array().unwrap().len(), 2);
    assert_eq!(result["summary"]["status"], "coverage_failed");
    assert_eq!(result["summary"]["coverage_gaps"], 2);
    assert_eq!(result["summary"]["mutation_effort_limit_reached"], false);
    assert_eq!(result["summary"]["uncovered"][0]["file"], "coverage.p");
    assert!(json.find("\"summary\"").unwrap() < json.find("\"coverage\"").unwrap());
    assert_eq!(result["coverage"]["failure"]["message"], "Required coverage was not reached (2 points).");
    assert!(result["coverage"]["failure"]["help"].as_str().unwrap().contains("Add scenarios"));
    assert!(h.stdout.contains("Required coverage was not reached (2 points)."), "{}", h.stdout);
    assert!(h.stdout.contains("Add scenarios that reach the listed sites"), "{}", h.stdout);

    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation", "--warn", "coverage", "--format", "text"]), 0);
    assert!(h.stdout.contains("Warning: required coverage was not reached"), "{}", h.stdout);
    assert!(h.stdout.contains("passed in ") && h.stdout.contains(", with warnings: coverage gaps."), "{}", h.stdout);

    h.add_file(
        "coverage.p",
        "event ePing;\n\
         machine Main { start state S { entry { print \"entry\"; }\n\
           // snappea-lint: allow coverage, unused-payload-field -- exercised by a separate integration suite\n\
           on ePing do { print \"ping\"; } } }\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation", "--json"]), 0, "{}", h.stderr);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["handlers"], serde_json::json!({"covered": 0, "total": 1}));
    assert_eq!(result["coverage"]["required"]["handlers"], serde_json::json!({"covered": 0, "total": 0}));
    assert_eq!(result["coverage"]["uncovered_required"].as_array().unwrap().len(), 0);
    // a suppressed site is listed apart, with its reason, not as plain uncovered
    assert_eq!(result["coverage"]["uncovered"].as_array().unwrap().len(), 0, "{}", result["coverage"]);
    assert_eq!(
        result["coverage"]["uncovered_suppressed"][0]["what"],
        "never handled (suppressed: exercised by a separate integration suite)"
    );
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation", "--format", "text"]), 0);
    assert!(!h.stdout.contains("Not covered by the test case:"), "{}", h.stdout);
    assert!(
        h.stdout.contains(
            "Not covered, suppressed:\n  coverage.p:4  Main.S, on ePing: never handled (suppressed: exercised"
        ),
        "{}",
        h.stdout
    );

    // a suppression before a `while` covers its condition outcomes too
    h.add_file(
        "loop.p",
        "machine Main { var n: int;\n\
         start state S { entry {\n\
           // snappea-lint: allow coverage -- the bound only stops a runaway loop\n\
           while (n < 3 && n < 10) { n = n + 1; }\n\
           assert n == 3;\n\
         } } }\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "loop.p", "--no-mutation", "--json"]), 0, "{}", h.stderr);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["uncovered"].as_array().unwrap().len(), 0, "{}", result["coverage"]);
    assert!(result["coverage"]["uncovered_suppressed"][0]["what"]
        .as_str()
        .unwrap()
        .starts_with("condition n < 10 never false (suppressed: the bound"));

    h.add_file(
        "helper.p",
        "machine Main { fun Helper(): int { print \"helper\"; return 1; }\n\
         start state S { entry { print \"entry\"; } } }\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "helper.p", "--no-mutation", "--json"]), 1);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["summary"]["coverage_failed"], true);
    assert!(result["coverage"]["uncovered_required"].as_array().unwrap().iter().any(|p| p["context"] == "Main.Helper"));

    h.add_file("coverage.p", "event ePing;\n// snappea-lint: allow coverage:nope -- typo\nmachine Main { start state S { } }\n// snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n");
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation"]), 2);
    assert!(h.stderr.contains("unknown lint rule ID 'coverage:nope'"), "{}", h.stderr);
    h.add_file(
        "coverage.p",
        "// snappea-lint: allow coverage\nmachine Main { start state S { } }\n// snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation"]), 2);
    assert!(h.stderr.contains("coverage suppression has no reason"), "{}", h.stderr);
}

#[test]
fn selected_test_coverage_aggregates_and_forbidden_paths_stay_excluded() {
    let mut h = host();
    h.add_file(
        "coverage.p",
        "machine A { start state S { entry { print \"a\"; } } }\n\
         machine B { start state S { entry { print \"b\"; } } }\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcA [main=A]: { A };\n\
         // snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcB [main=B]: { B };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "coverage.p", "--no-mutation", "--json"]), 0, "{}", h.stderr);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["statements"], serde_json::json!({"covered": 2, "total": 2}));
    assert_eq!(result["coverage"]["required"]["statements"], serde_json::json!({"covered": 2, "total": 2}));

    h.add_file(
        "forbidden.p",
        "event eNever;\nmachine Main { start state S { on eNever do { assert false, \"forbidden\"; } } }\n// snappea-lint: allow no-model-machine -- single-machine fixture isolates coverage behavior\n\
         test tcMain [main=Main]: { Main };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "forbidden.p", "--no-mutation", "--json"]), 0, "{}", h.stderr);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["required"]["handlers"], serde_json::json!({"covered": 0, "total": 0}));
}

#[test]
fn check_lists_loaded_components_outside_selected_tests() {
    let mut h = host();
    h.add_file(
        "model.p",
        "machine Main { start state S { } }\n\
        machine Other { start state S { entry { print \"other\"; } } }\n\
        machine MainModel { start state S { } }\n\
        test tcMain [main=Main]: { Main, MainModel };\n\
        test tcOther [main=Other]: { Other, MainModel };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "model.p", "tcMain", "--json-report", "r.json"]), 0, "{}", h.stdout);
    assert!(h.stdout.contains("Outside the selected tests (excluded from coverage totals):"));
    let v: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    let excluded = v["coverage"]["excluded_components"].as_array().unwrap();
    assert_eq!(excluded.len(), 1);
    assert_eq!(excluded[0]["context"], "Other");
    assert_eq!(v["coverage"]["statements"]["total"], 0);
    assert_eq!(snappea(&mut h, &["check", "model.p", "--json-report", "r.json"]), 0);
    let v: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    assert_eq!(v["coverage"]["excluded_components"], serde_json::json!([]));
    assert_eq!(v["coverage"]["statements"]["covered"], 1);
}

#[test]
fn output_options_work_before_commands_and_usage_errors_write_reports() {
    let mut h = host();
    for args in
        [vec!["--json", "tests"], vec!["--format=json", "tests"], vec!["--json-report", "r.json", "tests", "--json"]]
    {
        assert_eq!(snappea(&mut h, &args), 0, "{}", h.stderr);
        let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
        assert_eq!(result["test_cases"], serde_json::json!(["tcCoins", "tcFine"]));
    }
    // Options also work between the command and subcommand.
    assert_eq!(snappea(&mut h, &["coverage", "--json", "merge-observe", "--stdin"]), 2);
    assert!(!h.stderr.contains("unknown subcommand"));
    for args in [
        vec!["check", "--bogus", "--json-report", "r.json", "--json"],
        vec!["tests", "--workers", "--json-report=r.json", "--json"],
        vec!["--json-report=r.json", "--json", "check", "--workers"],
        vec!["check", "--workers", "0", "--json-report", "r.json", "--json"],
        vec!["observe", "--bogus", "--json-report", "r.json", "--json"],
        vec!["--json", "--json-report=r.json", "typo"],
        vec!["tests", "--format=invalid", "--json-report=r.json", "--json"],
    ] {
        assert_eq!(snappea(&mut h, &args), 2, "{:?}: {}", args, h.stderr);
        let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
        assert_eq!(result["exit_code"], 2);
        assert!(result["error"].is_string());
        assert_eq!(h.stdout, read(&h, "r.json"));
    }
    assert_eq!(snappea(&mut h, &["--json-report=r.json", "check", "--bogus", "--format=text"]), 2);
    assert!(h.stdout.is_empty());
    assert!(read(&h, "r.json").contains("unknown option"));
    // A command option's value and everything after `--` stay positional.
    assert_eq!(snappea(&mut h, &["check", "--out", "--json", "tcFine"]), 0);
    assert!(h.stdout.starts_with("Checking"));
    assert_eq!(snappea(&mut h, &["tests", "--", "--json"]), 2);
    assert!(!h.stdout.starts_with('{'));
}

#[test]
fn json_keeps_insertion_order() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["--json", "version"]), 0);
    assert!(h.stdout.find("\"version\"").unwrap() < h.stdout.find("\"exit_code\"").unwrap());
}

#[test]
fn failed_case_coverage_is_marked_partial_in_case_and_suite() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["check", "--seed=2", "--json"]), 1);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["partial"], true);
    assert_eq!(result["test_cases"][0]["coverage"]["partial"], true);
    assert_eq!(result["test_cases"][1]["coverage"]["partial"], false);
    assert_eq!(snappea(&mut h, &["check", "tcFine", "--json"]), 0);
    let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(result["coverage"]["partial"], false);
}

#[test]
fn check_includes_scenario_coverage_in_console_and_json() {
    let mut h = host();
    h.add_file("scenario.p", concat!(
        include_str!("../../../tests/upstream/RegressionTests/Feature1SMLevelDecls/Correct/ScenarioCoverageBasic/ScenarioCoverageBasic.p"),
        "\ntest tcScenario [main=Main]: { Main, Server };"
    ));
    // a scenario no test case satisfies is a coverage gap, like code no test case ran
    assert_eq!(
        snappea(&mut h, &["check", "scenario.p", "--format", "text", "--json-report=r.json"]),
        1,
        "{}",
        h.stderr
    );
    assert!(h.stdout.contains("1/2 scenarios covered"), "{}", h.stdout);
    assert!(h.stdout.contains("[  GAP  ] NeverCovered"));
    assert!(h.stdout.contains("NeverCovered: scenario never satisfied in 1 test case\n"), "{}", h.stdout);
    // scenarios watch every test case without being selected
    assert!(!h.stdout.contains("Outside the selected tests"), "{}", h.stdout);
    assert!(h.stdout.contains("Coverage requirements were not met for 1 point."), "{}", h.stdout);
    let result: serde_json::Value = serde_json::from_str(&read(&h, "r.json")).unwrap();
    assert_eq!(result["summary"]["status"], "coverage_failed");
    assert_eq!(result["summary"]["coverage_gaps"], 1);
    assert_eq!(result["summary"]["scenario_gaps"], 1);
    assert_eq!(result["summary"]["uncovered"][0]["context"], "NeverCovered");
    let artifact: serde_json::Value =
        serde_json::from_str(&read(&h, "PCheckerOutput/tcScenario/scenario_coverage.json")).unwrap();
    assert_eq!(result["scenarios"], serde_json::json!([artifact]));
    assert_eq!(result["test_cases"][0]["scenarios"], result["scenarios"][0]);
    let entries = artifact["scenarios"].as_array().unwrap();
    assert!(entries.iter().filter(|s| s["satisfied"] == true).all(|s| s["satisfyingExecution"].is_object()));
    assert!(entries.iter().filter(|s| s["satisfied"] == false).all(|s| s.get("satisfyingExecution").is_none()));
    assert!(!h.stdout.contains("Evidence for"));
    snappea(&mut h, &["check", "scenario.p", "--no-mutation", "--format", "text", "-v"]);
    assert!(h.stdout.contains("Evidence for"), "{}", h.stdout);
    assert!(h.stdout.contains("scenario handler/state at scenario.p:"), "{}", h.stdout);

    // accepted with a coverage suppression on the scenario
    let text = read(&h, "scenario.p").replace(
        "scenario NeverCovered",
        "// snappea-lint: allow coverage -- eNever is reserved for v2\nscenario NeverCovered",
    );
    h.add_file("scenario.p", &text);
    assert_eq!(snappea(&mut h, &["check", "scenario.p", "--format", "text"]), 0, "{}", h.stdout);
    assert!(
        h.stdout
            .contains("NeverCovered: scenario never satisfied in 1 test case (suppressed: eNever is reserved for v2)"),
        "{}",
        h.stdout
    );
}

#[test]
fn scenarios_ignore_observed_events_they_do_not_handle() {
    let mut h = host();
    h.add_file(
        "s.p",
        "event eA;\n\
         machine Main { start state S { entry { var s: Server; s = new Server(); send s, eA; send s, eA; } } }\n\
         machine Server { start state S { on eA do { } } }\n\
         scenario SawA observes eA { start state Wait { on eA goto Done; } cold state Done { } }\n\
         test tcA [main=Main]: { Main, Server };\n",
    );
    assert_eq!(snappea(&mut h, &["check", "s.p", "--no-mutation", "--warn", "lint"]), 0, "{}{}", h.stdout, h.stderr);
    // snappea-compat keeps upstream's failure
    assert_eq!(compat(&mut h, &["check", "-tc", "tcA", "--schedules", "1"]), 1, "{}", h.stdout);
    let log = read(&h, "PCheckerOutput/tcA/BugFinding/generatedOutput_0_0.txt");
    assert!(log.contains("received event 'PImplementation.eA' that cannot be handled"), "{}", log);
}

/// A counter whose spec only checks that the total stays non-negative.
const COUNTER: &str = "event eAdd: int;\n\
     event eTotal: int;\n\
     machine Counter {\n\
       var total: int;\n\
       start state S {\n\
         on eAdd do (n: int) {\n\
           total = total + n;\n\
           announce eTotal, total;\n\
         }\n\
       }\n\
     }\n\
     spec NonNegative observes eTotal {\n\
       start state S { on eTotal do (t: int) { assert t >= 0, \"negative total\"; } }\n\
     }\n\
     machine Driver {\n\
       start state S {\n\
         entry { var c: Counter; c = new Counter(); send c, eAdd, 1; send c, eAdd, 2; }\n\
       }\n\
     }\n\
     test tcCount [main=Driver]: assert NonNegative in { Counter, Driver };\n";

/// A mutant whose change would never change a value in the test cases' runs is not run:
/// `c > 5` and `c >= 5` differ only when `c` is 5, and the counter only reaches 3.
#[test]
fn check_reports_mutants_that_never_change_a_value() {
    let mut h = host();
    h.add_file(
        "tick.p",
        "event eTick;\n\
         event eCount: int;\n\
         machine Ticker {\n\
           var count: int;\n\
           start state S {\n\
             on eTick do {\n\
               count = count + 1;\n\
               announce eCount, count;\n\
               if (Big(count)) { count = 0; }\n\
             }\n\
           }\n\
           fun Big(c: int): bool { return c > 5; }\n\
         }\n\
         spec Up observes eCount {\n\
           var last: int;\n\
           start state S { on eCount do (c: int) { assert c == last + 1, \"skipped\"; last = c; } }\n\
         }\n\
         machine Driver {\n\
           start state S { entry { var t: Ticker; t = new Ticker(); send t, eTick; send t, eTick; send t, eTick; } }\n\
         }\n\
         test tcTick [main=Driver]: assert Up in { Ticker, Driver };\n",
    );
    // a swapped operator is a mutant only `--strict` runs: without it, it is not reported at all
    snappea(&mut h, &["check", "tick.p", "--warn", "coverage", "--json"]);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let kinds: Vec<_> = v["mutation"]["undetected"].as_array().unwrap().iter().map(|u| u["mutation"].clone()).collect();
    assert_eq!(kinds, [serde_json::json!("empty-body")], "{}", v["mutation"]);
    assert_eq!(snappea(&mut h, &["check", "tick.p", "--warn", "coverage", "--strict", "--json"]), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let swap = v["mutation"]["undetected"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["mutation"] == "swap-operator")
        .unwrap_or_else(|| panic!("{}", v["mutation"]));
    assert_eq!(swap["line"], 12);
    assert_eq!(swap["changes_a_value"], false);
    assert_eq!(swap["schedules"], 0);
    assert_eq!(swap["test_cases"], serde_json::json!(["tcTick"]));
    // the console leaves such a mutant out without `--strict`; with it, the mutant fails the
    // check like every undetected one, and its help says why no test case could detect it
    snappea(&mut h, &["check", "tick.p", "--warn", "coverage", "--format", "text"]);
    assert!(!h.stdout.contains("tick.p:12"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["check", "tick.p", "--warn", "coverage", "--strict", "--format", "text"]), 1);
    assert!(
        h.stdout.contains(
            "error[undetected-mutant]: tick.p:12: Ticker.Big: the test cases still pass with this change: `c > 5` → `c >= 5`\n  \
             help: it never changes a value in the test cases: the operands are never equal\n"
        ),
        "{}",
        h.stdout
    );
}

#[test]
fn check_reports_mutants_no_test_case_detects() {
    let mut h = host();
    h.add_file("counter.p", COUNTER);
    // `-` makes the total negative, which the spec detects; removing either statement of
    // the handler, or the whole body, leaves the spec nothing to fail on. The body is
    // listed, with the undetected mutants inside it. The spec and driver are not mutated.
    // The swapped operator and the removed assignment run only with `--strict`.
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--strict", "--json"]), 1, "{}{}", h.stdout, h.stderr);
    let strict: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let m = &strict["mutation"];
    assert_eq!((m["mutants"].as_u64(), m["detected"].as_u64()), (Some(4), Some(1)), "{}", m);
    let lines = |list: &serde_json::Value| -> Vec<(u64, String)> {
        list.as_array()
            .unwrap()
            .iter()
            .map(|u| (u["line"].as_u64().unwrap(), u["change"].as_str().unwrap().to_string()))
            .collect()
    };
    assert_eq!(lines(&m["undetected"]), [(6, "removed the whole body (2 statements)".to_string())]);
    assert_eq!(
        lines(&m["undetected"][0]["undetected_inside"]),
        [(7, "removed `total = total + n;`".to_string()), (8, "removed `announce eTotal, total;`".to_string())]
    );
    assert_eq!(m["undetected"][0]["test_cases"], serde_json::json!(["tcCount"]));
    assert_eq!(m["undetected"][0]["search_complete"], true);
    assert_eq!(m["undetected"][0]["schedules"], 4);
    assert_eq!(m["suppressed"], 0);
    assert_eq!(m["stopped_by"], serde_json::Value::Null);
    // without `--strict` only the body and the `announce` are mutants; the undetected body fails the check
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--json"]), 1, "{}{}", h.stdout, h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["summary"]["status"], "mutation_failed");
    let m = &v["mutation"];
    assert_eq!((m["mutants"].as_u64(), m["detected"].as_u64()), (Some(2), Some(0)), "{}", m);
    assert_eq!(lines(&m["undetected"]), [(6, "removed the whole body (2 statements)".to_string())]);
    assert_eq!(lines(&m["undetected"][0]["undetected_inside"]), [(8, "removed `announce eTotal, total;`".to_string())]);
    // the same verdicts every run
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--json"]), 1);
    let again: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(again["mutation"]["undetected"], m["undetected"]);
    // the console lists them after the coverage, one error with its help each, and no counts
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--format", "text"]), 1);
    assert!(h.stdout.contains("\nMutation testing (0.0s)\n"), "{}", h.stdout);
    assert!(!h.stdout.contains("mutants detected") && !h.stdout.contains("not detected"), "{}", h.stdout);
    assert!(
        h.stdout.contains(
            "\nerror[undetected-mutant]: counter.p:6: Counter.S, on eAdd: the test cases still pass with this change: \
             removed the whole body (2 statements) (and more undetected inside it:)\n      \
             counter.p:8  removed `announce eTotal, total;`\n  \
             help: no test case notices what this code does: add a spec or assertion on its effect\n"
        ),
        "{}",
        h.stdout
    );
    // the summary says the check failed on them, and why
    assert!(
        h.stdout.contains(
            "\nNo bugs found in 0.00s, but mutation testing failed: the test cases pass with each change listed as \
             error[undetected-mutant] above. For each, add what its help names; suppress one only if the changed \
             model would still be correct, and say why. Output: PCheckerOutput/\n"
        ),
        "{}",
        h.stdout
    );
    assert!(!h.stdout.contains("with warnings") && !h.stdout.contains("informational"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--strict", "--format", "text", "-v"]), 1);
    assert!(
        h.stdout.contains(
            "\n      counter.p:7  removed `total = total + n;`\n      counter.p:8  removed `announce eTotal, total;`\n"
        ),
        "{}",
        h.stdout
    );
    assert_eq!(m["undetected"][0]["undetected_inside"][0]["file"], "counter.p");
    // `--warn mutation` reports them without failing, in `check` and in `check mutation`
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--warn", "mutation", "--format", "text"]), 0);
    assert!(h.stdout.contains("error[undetected-mutant]: counter.p:6: "), "{}", h.stdout);
    assert!(
        h.stdout.contains("\n🫛 The test case passed in 0.00s, with warnings: undetected mutants. Output: "),
        "{}",
        h.stdout
    );
    assert_eq!(snappea(&mut h, &["check", "mutation", "counter.p", "--warn", "mutation", "--json"]), 0);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["warnings"]["mutation"], 1);
    // a suppression comment excludes the mutants of the next statement, of one kind or all
    let suppressed = COUNTER.replace(
        "announce eTotal",
        "// snappea-lint: allow mutation:remove-statement -- the spec reads every total\nannounce eTotal",
    );
    h.add_file("counter.p", &suppressed);
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--json"]), 1, "{}", h.stdout);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!((v["mutation"]["mutants"].as_u64(), v["mutation"]["suppressed"].as_u64()), (Some(1), Some(1)));
    assert_eq!(v["mutation"]["undetected"].as_array().unwrap().len(), 1);
    assert_eq!(v["mutation"]["undetected"][0]["undetected_inside"], serde_json::json!([]));
    h.add_file("counter.p", &suppressed.replace("mutation:remove-statement", "mutation"));
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--json"]), 1, "{}", h.stdout);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["mutation"]["suppressed"], 1);
    // one comment can name several kinds (both of these run only with `--strict`)
    h.add_file(
        "counter.p",
        &COUNTER.replace(
            "total = total + n;",
            "// snappea-lint: allow mutation:remove-statement,swap-operator -- both kinds\ntotal = total + n;",
        ),
    );
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--strict", "--json"]), 1, "{}{}", h.stdout, h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["mutation"]["suppressed"], 2, "{}", v["mutation"]);
    // a misspelled kind fails linting rather than suppressing nothing
    h.add_file("counter.p", &suppressed.replace("remove-statement", "remove-statment"));
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--format", "text"]), 2);
    assert!(h.stderr.contains("error[invalid-suppression]"), "{}", h.stderr);
    h.add_file("counter.p", COUNTER);
    // `check mutation` runs it alone, without coverage, and fails on an undetected mutant
    assert_eq!(snappea(&mut h, &["check", "mutation", "counter.p", "--json"]), 1);
    let only: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(only["mutation"]["undetected"], m["undetected"]);
    assert!(only.get("coverage").is_none(), "{}", only);
    assert_eq!(snappea(&mut h, &["--format", "text", "check", "mutation", "counter.p"]), 1);
    assert!(!h.stdout.contains("Coverage"), "{}", h.stdout);
    assert!(
        h.stdout.contains(
            "\nMutation testing failed in 0.00s: the test cases pass with each change listed as error[undetected-mutant] above."
        ),
        "{}",
        h.stdout
    );
    h.add_file("counter.p", &suppressed.replace("mutation:remove-statement", "mutation"));
    assert_eq!(snappea(&mut h, &["check", "mutation", "counter.p", "--json"]), 1);
    h.add_file("counter.p", COUNTER);
    assert_eq!(snappea(&mut h, &["check", "mutation", "counter.p", "--no-mutation"]), 2);
    assert_eq!(snappea(&mut h, &["check", "mutation", "coins.p", "--seed", "2", "--json"]), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["mutation"]["skipped"], "a test case failed");
    assert_eq!(v["mutation"]["unexpected_failures"], serde_json::json!(["tcCoins"]));
    // skipped on request, and when a test case fails
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--no-mutation", "--json"]), 0);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["mutation"], serde_json::json!({"skipped": "--no-mutation"}));
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--no-mutation", "--mutation-timeout", "5s"]), 2);
    assert_eq!(snappea(&mut h, &["check", "coins.p", "--seed", "2", "--format", "text"]), 1);
    assert!(h.stdout.contains("Mutation testing skipped: a test case failed."), "{}", h.stdout);
    // a negative control left unmarked blocks mutation testing: the hint names it and the fix
    assert!(
        h.stdout.contains("  help: tcCoins found a bug. If it is a negative control that should fail, put `// snappea: expect-bug \"<failure text>\"` before it"),
        "{}",
        h.stdout
    );
}

/// A reader whose read and page fetch no spec requires to complete.
const TREE_READER: &str = "event eRead: Reader;\n\
     event eReadResp: int;\n\
     event eFetch: Reader;\n\
     event ePage: int;\n\
     event eStarted;\n\
     spec Started observes eStarted {\n\
       start state S { on eStarted do {} }\n\
     }\n\
     machine Store {\n\
       start state Serving {\n\
         on eRead do (r: Reader) { send r, eReadResp, 1; }\n\
         on eFetch do (r: Reader) { send r, ePage, 7; }\n\
       }\n\
     }\n\
     machine Reader {\n\
       var store: Store; var page: int;\n\
       start state Init {\n\
         entry {\n\
           store = new Store();\n\
           announce eStarted;\n\
           send store, eRead, this;\n\
           goto Reading;\n\
         }\n\
       }\n\
       state Reading {\n\
         on eReadResp do (n: int) { send store, eFetch, this; }\n\
         on ePage do (p: int) { page = p; goto Done; }\n\
       }\n\
       state Done { }\n\
     }\n\
     machine Main { start state S { entry { new Reader(); } } }\n\
     test tcRead [main=Main]: assert Started in { Main, Reader, Store };\n";

#[test]
fn survivors_that_stop_the_same_behavior_are_reported_together() {
    let mut h = host();
    h.add_file("tree.p", TREE_READER);
    let args = ["check", "mutation", "tree.p", "--warn", "lint", "--format", "text"];
    assert_eq!(snappea(&mut h, &args), 1, "{}", h.stdout);
    // the change closest to the missing behavior stands for the group: one error line
    assert_eq!(h.stdout.matches("error[undetected-mutant]: ").count(), 1, "{}", h.stdout);
    assert!(
        h.stdout.contains("error[undetected-mutant]: tree.p:27: Reader.Reading, on ePage: the test cases still pass with this change: removed the whole body (2 statements)\n  note: 4 more undetected changes stop the same behavior, which the unchanged model's schedules of tcRead show and theirs never do: Reader entered 'Done'\n      tree.p:11  Store.Serving, on eRead: removed `send r, eReadResp, 1;`\n"),
        "{}",
        h.stdout
    );
    assert!(
        h.stdout.contains(
            "  help: one check may cover the group: make a spec or test case require that Reader entered 'Done'\n"
        ),
        "{}",
        h.stdout
    );
    // JSON keeps every survivor, each naming its group
    assert_eq!(snappea(&mut h, &["check", "mutation", "tree.p", "--warn", "lint", "--json"]), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let groups = v["mutation"]["survivor_groups"].as_array().unwrap();
    assert_eq!(groups.len(), 1, "{groups:?}");
    assert_eq!(groups[0]["missing"][0], "Reader entered 'Done'");
    assert_eq!(groups[0]["test_cases"], serde_json::json!(["tcRead"]));
    assert_eq!(groups[0]["members"].as_array().unwrap().len(), 5);
    let undetected = v["mutation"]["undetected"].as_array().unwrap();
    assert_eq!(undetected.len(), 5);
    assert!(undetected.iter().all(|u| u["group"] == 0), "{undetected:?}");
}

/// A server whose crash handler bumps an epoch; the driver may crash it once.
const OPTIONAL_CRASH: &str = "event eCrash;\n\
     event eReq: machine;\n\
     event eResp: int;\n\
     event eAsked;\n\
     event eAnswered;\n\
     machine Server {\n\
       var epoch: int;\n\
       start state S {\n\
         on eReq do (c: machine) { send c, eResp, epoch; }\n\
         on eCrash do { epoch = epoch + 1; }\n\
       }\n\
     }\n\
     spec Answered observes eAsked, eAnswered {\n\
       start cold state Idle { on eAsked goto Waiting; }\n\
       hot state Waiting { on eAnswered goto Idle; }\n\
     }\n\
     machine Main {\n\
       start state S {\n\
         entry {\n\
           var s: Server;\n\
           s = new Server();\n\
           if ($) { send s, eCrash; }\n\
           announce eAsked;\n\
           send s, eReq, this;\n\
           receive { case eResp: (e: int) { if (e != 0) { print \"restarted\"; } announce eAnswered; } }\n\
         }\n\
       }\n\
     }\n\
     test tc [main=Main]: assert Answered in { Server, Main };\n";

#[test]
fn mutants_no_test_case_can_detect_are_skipped_or_reported_as_likely_equivalent() {
    let mut h = host();
    h.add_file("crash.p", OPTIONAL_CRASH);
    // counting the epoch down is not run; emptying the handler of the optional crash
    // runs, survives, and does not fail the check. Both change only a value, so they are
    // mutants only with `--strict`, which fails on every undetected mutant.
    assert_eq!(snappea(&mut h, &["check", "crash.p", "--strict", "--json"]), 0, "{}{}", h.stdout, h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let m = &v["mutation"];
    assert_eq!(m["undetected"], serde_json::json!([]), "{}", m);
    assert_eq!(m["equivalent"][0]["change"], "`epoch + 1` → `epoch - 1`", "{}", m);
    assert_eq!(m["likely_equivalent"][0]["change"], "removed `epoch = epoch + 1;`", "{}", m);
    assert!(m["likely_equivalent"][0]["reason"].as_str().unwrap().starts_with("fault model: every send of 'eCrash'"));
    // the console no longer counts the equivalent mutant (JSON lists it); it lists the likely
    // equivalent one, which is not an error
    assert_eq!(snappea(&mut h, &["check", "crash.p", "--strict", "--format", "text"]), 0);
    assert!(
        h.stdout.contains(
            "Likely equivalent, so they do not fail the check (a heuristic: review each one):\n  crash.p:10  "
        ),
        "{}",
        h.stdout
    );
    assert!(!h.stdout.contains("error[undetected-mutant]"), "{}", h.stdout);
    // without `--strict` neither is a mutant
    assert_eq!(snappea(&mut h, &["check", "crash.p", "--json"]), 0, "{}{}", h.stdout, h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["mutation"]["equivalent"], serde_json::json!([]), "{}", v["mutation"]);
    assert_eq!(v["mutation"]["likely_equivalent"], serde_json::json!([]), "{}", v["mutation"]);
    // a crash in every run is not optional: the empty handler is a gap (`--warn coverage`,
    // so that the mutant is what fails the check)
    h.add_file("crash.p", &OPTIONAL_CRASH.replace("if ($) { send s, eCrash; }", "send s, eCrash;"));
    let strict = ["check", "crash.p", "--warn", "coverage", "--strict", "--json"];
    assert_eq!(snappea(&mut h, &strict), 1, "{}", h.stdout);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["summary"]["status"], "mutation_failed");
    assert_eq!(v["mutation"]["undetected"][0]["change"], "removed `epoch = epoch + 1;`", "{}", v["mutation"]);
    // a removed assignment does not run without `--strict`
    assert_eq!(snappea(&mut h, &strict[..4]), 0, "{}", h.stdout);
}

/// A worker that counts to 3 by sending itself a step; the spec checks the final count
/// but not that the worker ever finishes.
const LOOP: &str = "event eStep;\n\
     event eDone: int;\n\
     machine Worker {\n\
       var count: int;\n\
       start state S {\n\
         entry { send this, eStep; }\n\
         on eStep do {\n\
           count = count + 1;\n\
           if (count < 3) { send this, eStep; } else { announce eDone, count; }\n\
         }\n\
       }\n\
     }\n\
     spec Done observes eDone {\n\
       start state S { on eDone do (n: int) { assert n == 3, \"wrong count\"; } }\n\
     }\n\
     machine Driver { start state S { entry { new Worker(); } } }\n\
     test tcWork [main=Driver]: assert Done in { Worker, Driver };\n";

#[test]
fn mutants_that_never_finish_are_stopped_and_counted_as_detected_by_the_step_bound() {
    let mut h = host();
    h.add_file("loop.p", LOOP);
    // forcing `count < 3` to true or making the count go down keeps every schedule
    // running to the step bound, while the worker always finishes without a change
    // (the forced condition runs by default; counting down only with `--strict`)
    let args = ["check", "mutation", "loop.p", "--warn", "mutation", "--json", "--strict"];
    assert_eq!(snappea(&mut h, &args), 0, "{}", h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let m = &v["mutation"];
    assert_eq!((m["mutants"].as_u64(), m["detected"].as_u64()), (Some(10), Some(4)), "{}", m);
    assert_eq!(m["detected_by_step_bound"], 2, "{}", m);
    let listed: Vec<_> = m["undetected"].as_array().unwrap().iter().map(|u| u["mutation"].clone()).collect();
    assert!(!listed.contains(&serde_json::json!("condition-true")), "{}", m);
    assert_eq!(snappea(&mut h, &args[..6]), 0, "{}", h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let m = &v["mutation"];
    assert_eq!((m["mutants"].as_u64(), m["detected"].as_u64()), (Some(7), Some(2)), "{}", m);
    assert_eq!(m["detected_by_step_bound"], 1, "{}", m);
    // the console has no counts, so it no longer says how many the step bound detected (JSON
    // does); a mutant detected that way is not listed as undetected
    assert_eq!(snappea(&mut h, &["check", "mutation", "loop.p", "--warn", "mutation", "--format", "text"]), 0);
    assert!(h.stdout.contains("error[undetected-mutant]: loop.p:6: Worker.S entry: "), "{}", h.stdout);
    assert!(!h.stdout.contains("`count < 3` replaced by"), "{}", h.stdout);
}

/// A lock server whose release frees the lock even when it hands it to a waiting client;
/// `{client}` is how each client uses the lock.
fn lock_model(client: &str) -> String {
    format!(
        "event eAcquire: machine;\n\
         event eRelease: machine;\n\
         event eGranted: machine;\n\
         machine LockServer {{\n\
           var free: bool;\n\
           var waiting: seq[machine];\n\
           start state Serving {{\n\
             entry {{ free = true; }}\n\
             on eAcquire do (c: machine) {{\n\
               if (free) {{ free = false; send c, eGranted, c; }} else {{ waiting += (sizeof(waiting), c); }}\n\
             }}\n\
             on eRelease do (c: machine) {{\n\
               var next: machine;\n\
               if (sizeof(waiting) > 0) {{ next = waiting[0]; waiting -= (0); send next, eGranted, next; }}\n\
               free = true;\n\
             }}\n\
           }}\n\
         }}\n\
         spec MutualExclusion observes eGranted, eRelease {{\n\
           var held: bool;\n\
           start state S {{\n\
             on eGranted do {{ assert !held, \"two clients hold the lock\"; held = true; }}\n\
             on eRelease do {{ held = false; }}\n\
           }}\n\
         }}\n\
         // snappea: driver\n\
         machine Client {{\n\
           var server: machine;\n\
           start state Init {{\n\
             entry (s: machine) {{ server = s; send server, eAcquire, this; }}\n\
             on eGranted do {{ {client} }}\n\
           }}\n\
         }}\n\
         machine TestDriver {{\n\
           start state Init {{\n\
             entry {{ var server: machine; server = new LockServer(); new Client(server); new Client(server); }}\n\
           }}\n\
         }}\n\
         // snappea-lint: allow no-progress-spec -- these tests are about the driver, not liveness\n\
         test tcTwoClients [main=TestDriver]: assert MutualExclusion in {{ TestDriver, Client, LockServer }};\n"
    )
}

#[test]
fn driver_limits_show_what_the_driver_never_did() {
    let mut h = host();
    h.add_file("lock.p", &lock_model("send server, eRelease, this;"));
    // off by default: the limits are long
    assert_eq!(snappea(&mut h, &["check", "lock.p", "--no-mutation", "--format", "text"]), 0, "{}", h.stderr);
    assert!(!h.stdout.contains("Driver limits"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["check", "lock.p", "--no-mutation", "--format", "text", "-v"]), 0, "{}", h.stderr);
    assert!(
        h.stdout.contains(
            "      Driver limits (held in every schedule):\n        each Client sends eAcquire, then eRelease, once each\n        creates 1 LockServer and 2 Client, never more\n      hint: if the real environment can do more, extend the driver to try it\n"
        ),
        "{}",
        h.stdout
    );
    assert_eq!(snappea(&mut h, &["check", "lock.p", "--no-mutation", "--json"]), 0, "{}", h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let d = &v["test_cases"][0]["driver"];
    assert_eq!(d["machines"], serde_json::json!(["Client", "TestDriver"]));
    assert_eq!(d["repeats"], false);
    assert_eq!(d["facts"][0]["kind"], "sequence");
    assert_eq!(d["facts"][0]["id"], "Client.sequence");
    assert!(d["facts"][0]["hint"].as_str().unwrap().contains("extend the driver"));
    assert_eq!(d["facts"][1]["kind"], "instances");

    // the limit was the gap: a client that acquires the lock again finds the bug
    h.add_file("lock.p", &lock_model("send server, eRelease, this; send server, eAcquire, this;"));
    assert_eq!(snappea(&mut h, &["check", "lock.p", "--no-mutation", "--json"]), 1, "{}", h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert!(v["test_cases"][0]["bug"]["report"].as_str().unwrap().contains("two clients hold the lock"));
    // no limits for a failing test case
    assert!(v["test_cases"][0].get("driver").is_none());

    h.add_file("lock.p", &lock_model("send server, eRelease, this;"));
    assert_eq!(
        snappea(&mut h, &["check", "lock.p", "--no-mutation", "--no-driver-limits", "--format", "text", "-v"]),
        0
    );
    assert!(!h.stdout.contains("Driver limits"), "{}", h.stdout);
}

#[test]
fn machines_under_ptst_are_drivers_and_are_not_mutated() {
    let mut h = MemHost::new("/w");
    h.threads = Some(Threads { available: 4, run: run_threads });
    let model = lock_model("send server, eRelease, this;").replace("// snappea: driver\n", "");
    let split = model.find("machine Client").unwrap();
    let test = model.find("// snappea-lint: allow no-progress-spec").unwrap();
    h.add_file("PSrc/Lock.p", &format!("{}{}", &model[..split], &model[test..]));
    h.add_file("PTst/Driver.p", &model[split..test]);
    // the model has undetected mutants, which fail the check; none is in the driver
    assert_eq!(snappea(&mut h, &["check", "--json"]), 1, "{}", h.stderr);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["summary"]["status"], "mutation_failed", "{}", v["summary"]);
    assert_eq!(v["test_cases"][0]["driver"]["machines"], serde_json::json!(["Client", "TestDriver"]));
    assert_eq!(v["test_cases"][0]["driver"]["facts"][0]["id"], "Client.sequence");
    let mutants = v["mutation"]["undetected"].as_array().unwrap();
    assert!(!mutants.is_empty());
    assert!(mutants.iter().all(|m| !m["file"].as_str().unwrap().contains("PTst")), "{}", h.stdout);
}

/// A server that keeps a log nothing reads, acks with an event nothing acts on, and a
/// test with no hot spec: one finding of each rule on the checked program.
const WEAK: &str = "event eReq: Client;\n\
     event eResp: int;\n\
     event eAck;\n\
     event eServed: int;\n\
     machine Server {\n\
       var served: int;\n\
       var log: seq[int];\n\
       start state S {\n\
         on eReq do (c: Client) {\n\
           served = served + 1;\n\
           log += (sizeof(log), served);\n\
           announce eServed, served;\n\
           send c, eResp, served;\n\
           send c, eAck;\n\
         }\n\
       }\n\
     }\n\
     spec Counted observes eServed {\n\
       var last: int;\n\
       start state S { on eServed do (n: int) { assert n == last + 1, \"skipped\"; last = n; } }\n\
     }\n\
     // snappea: driver\n\
     machine Client {\n\
       start state S {\n\
         entry (s: Server) { send s, eReq, this; }\n\
         on eResp do (n: int) { assert n > 0, \"no count\"; }\n\
         on eAck do { }\n\
       }\n\
     }\n\
     // snappea: driver\n\
     machine Driver {\n\
       start state S { entry { var s: Server; s = new Server(); new Client(s); } }\n\
     }\n\
     test tcServe [main=Driver]: assert Counted in { Server, Client, Driver };\n";

#[test]
fn lint_reports_state_events_and_progress_no_check_depends_on() {
    let mut h = host();
    h.add_file("serve.p", WEAK);
    assert_eq!(snappea(&mut h, &["check", "lint", "serve.p"]), 2);
    for (rule, at, text) in [
        ("unchecked-state", "serve.p:7:", "machine Server writes field 'log' 1 time, but no assertion"),
        ("unchecked-event", "serve.p:14:", "machine Server sends 'eAck', but no spec observes it"),
        ("no-progress-spec", "serve.p:34:", "test 'tcServe' waits for the model's responses"),
    ] {
        let found = h.stderr.find(&format!("error[{}]: {}", rule, text));
        let found = found.unwrap_or_else(|| panic!("no {} finding:\n{}", rule, h.stderr));
        assert!(h.stderr[found..].contains(at), "{} not at {}:\n{}", rule, at, h.stderr);
    }
    // the fields and events a check reads are not reported
    assert!(!h.stderr.contains("'served'"), "{}", h.stderr);
    assert!(!h.stderr.contains("'eResp'"), "{}", h.stderr);
    assert!(h.stderr.contains("help: if a wrong value would be a bug, check it"), "{}", h.stderr);

    // suppressions name the rule; a field takes one too
    let allowed = WEAK
        .replace("var log", "// snappea-lint: allow unchecked-state -- kept for debugging\nvar log")
        .replace("send c, eAck;", "// snappea-lint: allow unchecked-event -- acks are informational\nsend c, eAck;")
        .replace("test tcServe", "// snappea-lint: allow no-progress-spec -- safety only\ntest tcServe");
    h.add_file("serve.p", &allowed);
    assert_eq!(snappea(&mut h, &["check", "lint", "serve.p"]), 0, "{}", h.stderr);
}

#[test]
fn mutants_that_only_write_unchecked_state_are_not_run() {
    let mut h = host();
    h.add_file("serve.p", WEAK);
    // a removed write is a mutant only with `--strict`
    snappea(&mut h, &["check", "serve.p", "--warn", "lint", "--warn", "coverage", "--strict", "--json"]);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    // reported inside the whole handler body's removal, which nothing detects either
    let log = v["mutation"]["undetected"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|u| u["undetected_inside"].as_array().unwrap())
        .find(|u| u["line"] == 11)
        .unwrap_or_else(|| panic!("{}", v["mutation"]));
    assert_eq!(log["unchecked_variable"], "log");
    assert_eq!(log["schedules"], 0);
    // one client, one request: every schedule is the same run
    assert_eq!(v["test_cases"][0]["little_to_explore"], true, "{}", v["test_cases"][0]);
    snappea(&mut h, &["check", "serve.p", "--warn", "lint", "--warn", "coverage", "--format", "text"]);
    assert!(h.stdout.contains("hint: give the model something to get wrong"), "{}", h.stdout);
}

#[test]
fn a_timed_model_that_never_ends_says_it_was_sampled() {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    let mut h = host();
    // a real clock, so the time limit ends the search
    h.clock = || START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64();
    h.add_file(
        "ticker.p",
        "fun Elapse(lo: int, hi: int);\n\
         event eTick: int;\n\
         machine Ticker {\n\
           start state S {\n\
             entry { send this, eTick, 0; }\n\
             on eTick do (n: int) { Elapse(1000, 1000); send this, eTick, n + 1; }\n\
           }\n\
         }\n\
         test tcTicker [main=Ticker]: { Ticker };\n",
    );
    let args = ["check", "ticker.p", "--seed", "1", "--timeout", "1s", "--no-mutation", "--warn", "all"];
    snappea(&mut h, &[&args[..], &["--format", "text"]].concat());
    assert!(h.stdout.contains("note: timed model: clocks only grow"), "{}", h.stdout);
    snappea(&mut h, &[&args[..], &["--json"]].concat());
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["test_cases"][0]["time_tracked"], true, "{}", v["test_cases"][0]);
}

#[test]
fn a_search_near_the_memory_limit_stops_and_says_so() {
    let mut h = host();
    // resident memory already past three quarters of the limit: the search stops at once
    h.memory = Some(snappea::host::MemoryUse { resident: 800 << 20, limit: 1000 << 20 });
    // one worker checks before its first schedule; with more, the thread that watches them does
    let args = ["check", "tcFine", "coins.p", "--seed", "1", "-j", "1", "--no-mutation", "--warn", "all"];
    snappea(&mut h, &[&args[..], &["--format", "text"]].concat());
    assert!(h.stdout.contains("memory limit reached"), "{}{}", h.stdout, h.stderr);
    assert!(h.stdout.contains("hint: search stopped at 800 MB of 1000 MB memory; shrink bounds"), "{}", h.stdout);
    assert!(h.stdout.contains("The check did not finish: memory use neared the limit"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 1, "not a pass");
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let case = &v["test_cases"][0];
    assert_eq!(case["stopped_by"], "memory_limit", "{}", case);
    assert_eq!(case["memory_limit_reached"]["limit_mb"], 1000, "{}", case);
    assert_eq!(v["summary"]["safety"]["status"], "incomplete", "{}", v["summary"]);
    // upstream-compatible output keeps upstream's text for a stopped search
    compat(&mut h, &["check", "coins.p", "-tc", "tcFine", "--schedules", "100"]);
    assert!(h.stdout.contains("... Checker timed out."), "{}", h.stdout);

    // below the share, nothing changes
    h.memory = Some(snappea::host::MemoryUse { resident: 100 << 20, limit: 1000 << 20 });
    snappea(&mut h, &[&args[..], &["--json"]].concat());
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(v["test_cases"][0]["search_complete"], true, "{}", v["test_cases"][0]);
    assert!(v["test_cases"][0].get("memory_limit_reached").is_none(), "{}", v["test_cases"][0]);
}

#[test]
fn a_passing_check_reports_where_schedules_branch() {
    let mut h = host();
    snappea(&mut h, &["check", "tcFine", "coins.p", "--seed", "1", "--no-mutation", "--warn", "all", "--json"]);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let case = &v["test_cases"][0];
    assert_eq!(case["search_complete"], true, "{}", case);
    assert!(case.get("incomplete_reason").is_none(), "{}", case);
    assert!(case["branching"]["scheduling_points_with_choice"].is_number(), "{}", case);
}

#[test]
fn transition_pair_details_are_verbose_only() {
    let model = r#"
        machine Main {
            var viaA: bool;
            start state S { entry { if ($) { viaA = true; goto A; } else { goto B; } } }
            state A { entry { goto B; } }
            state B { entry { if (viaA) { goto D; } else { goto C; } } }
            state C { }
            state D { }
        }
        test tc [main=Main]: { Main };
    "#;
    for verbose in [false, true] {
        let mut h = host();
        h.add_file("pairs.p", model);
        let mut args = vec!["check", "pairs.p", "--no-mutation", "--warn", "lint", "--json-report", "result.json"];
        if verbose {
            args.push("-v");
        }
        assert_eq!(snappea(&mut h, &args), 0, "{} {}", h.stdout, h.stderr);
        assert!(h.stdout.contains("2 transition pairs not taken (informational"), "{}", h.stdout);
        assert_eq!(h.stdout.contains("never taken consecutively"), verbose, "{}", h.stdout);
        assert!(!h.stdout.contains("Not covered by the test case:"), "{}", h.stdout);
        let result: serde_json::Value = serde_json::from_str(&read(&h, "result.json")).unwrap();
        assert!(result["coverage"]["uncovered"]
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g["what"].as_str().unwrap().contains("never taken consecutively")));
    }
}

#[test]
fn typos_in_commands_options_and_test_names_get_suggestions() {
    let mut h = host();
    assert_eq!(snappea(&mut h, &["--format", "text", "chek"]), 2);
    assert!(h.stderr.contains("unknown command 'chek'; did you mean 'check'?"), "{}", h.stderr);
    assert_eq!(snappea(&mut h, &["--format", "text", "check", "--timout", "5s"]), 2);
    assert!(h.stderr.contains("unknown option '--timout'; did you mean '--timeout'?"), "{}", h.stderr);
    assert_eq!(snappea(&mut h, &["--format", "text", "check", "coins.p", "tcCoin"]), 2);
    assert!(h.stdout.contains("did you mean 'tcCoins'?") || h.stderr.contains("did you mean 'tcCoins'?"));
    assert_eq!(snappea(&mut h, &["--format", "text", "check", "coins.p", "src/"]), 2);
    let out = format!("{}{}", h.stdout, h.stderr);
    assert!(out.contains("to check files, pass .p or .pproj paths"), "{out}");
}

#[test]
fn auto_explains_each_parts_handoff_in_text_and_json() {
    let mut h = host();
    h.add_file("range.p", "machine Main { start state S { entry { var n: int; var i: int; while (i < 200) { n = n + choose(10000); i = i + 1; } } } } test tcMain [main=Main]: { Main };");
    let args = ["check", "range.p", "--effort", "low", "--no-mutation", "--warn", "all", "--seed", "7"];
    assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 0, "{}{}", h.stderr, h.stdout);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let case = &v["test_cases"][0];
    assert_eq!(case["search_complete"], false);
    let handoffs = case["auto_handoffs"].as_array().unwrap();
    assert!(!handoffs.is_empty(), "{case}");
    for (i, handoff) in handoffs.iter().enumerate() {
        assert_eq!(handoff["part"], i + 1);
        assert_eq!(handoff["reason"], "retained alternative limit reached");
        assert!(handoff["after_schedules"].as_u64().unwrap() >= 1);
        assert!(handoff["choices"].as_u64().unwrap() > 0);
    }
    assert_eq!(
        snappea(&mut h, &[&args[..], &["--format", "text", "--verbose"]].concat()),
        0,
        "{}{}",
        h.stderr,
        h.stdout
    );
    assert!(h.stdout.contains("auto tcMain: part 1 switched from exhaustive search to sampling after"), "{}", h.stdout);
    assert!(h.stdout.contains("retained alternative limit reached"), "{}", h.stdout);
}

#[test]
fn mutation_suppressions_do_not_capture_nested_statements_without_opt_in() {
    for nested in [false, true] {
        let id = if nested { "mutation-nested" } else { "mutation" };
        let source = COUNTER
            .replace(
                "total = total + n;",
                &format!("// snappea-lint: allow {id} -- guard scope\nif (n > 0) {{ total = total + n; }}"),
            )
            .replace(
                "announce eTotal, total;",
                "// snappea-lint: allow mutation:remove-not -- stale example\nannounce eTotal, total;",
            );
        let mut h = host();
        h.add_file("counter.p", &source);
        assert_eq!(
            snappea(
                &mut h,
                &[
                    "check",
                    "mutation",
                    "counter.p",
                    "--warn",
                    "mutation",
                    // the statement inside the `if` is an assignment: a mutant only with `--strict`
                    "--strict",
                    "--list-suppressions",
                    "--json-report",
                    "result.json"
                ]
            ),
            0,
            "{}{}",
            h.stdout,
            h.stderr
        );
        let report: serde_json::Value = serde_json::from_str(&read(&h, "result.json")).unwrap();
        let mutation = &report["mutation"];
        let suppressed = mutation["suppressed_details"].as_array().unwrap();
        assert_eq!(suppressed.len() as u64, mutation["suppressed"].as_u64().unwrap());
        assert!(suppressed.iter().any(|m| m["change"].as_str().unwrap().contains("whole `if")), "{mutation}");
        assert_eq!(suppressed.iter().any(|m| m["change"] == "removed `total = total + n;`"), nested, "{mutation}");
        assert!(suppressed.iter().all(|m| m["reasons"] == serde_json::json!(["guard scope"])));
        assert_eq!(mutation["stale_suppressions"].as_array().unwrap().len(), 1, "{mutation}");
        assert!(h.stdout.contains("matches no mutant of the selected test cases"), "{}", h.stdout);
        assert!(h.stdout.contains("blanket `allow mutation` suppressions"), "{}", h.stdout);
    }
}

#[test]
fn duplicate_announce_and_send_fails_lint_after_checking() {
    let mut h = host();
    let source = "event eDone: int;\n\
        machine Main { start state S { entry { var s: Server; s = new Server(); announce eDone, 42; send s, eDone, 42; } } }\n\
        machine Server { start state S { ignore eDone; } }\n\
        spec Guard observes eDone { start state S { on eDone do (n: int) { assert n == 42; } } }\n\
        test tcMain [main=Main]: assert Guard in { Main, Server };";
    h.add_file("duplicate.p", source);
    assert_eq!(snappea(&mut h, &["check", "duplicate.p", "--no-mutation", "--format", "text"]), 2);
    assert!(h.stderr.contains("announce-and-send"), "{}{}", h.stdout, h.stderr);
    assert!(h.stderr.contains("specs observe sends too"), "{}", h.stderr);
    // the test case still runs; coverage is skipped
    assert!(h.stdout.contains("Checking"), "{}", h.stdout);
    assert!(h.stdout.contains("but lint failed; coverage") && !h.stdout.contains("Coverage"), "{}", h.stdout);
    h.add_file("duplicate.p", &source.replace("announce eDone, 42; ", ""));
    assert_eq!(snappea(&mut h, &["check", "duplicate.p", "--no-mutation"]), 0, "{}{}", h.stdout, h.stderr);
}

#[test]
fn auto_completes_small_collection_models_alone_and_batched_across_seeds() {
    let mut h = host();
    h.add_file(
        "collections.p",
        r#"
        event eNext: int;
        machine Main {
            var history: map[int,int];
            start state S {
                entry { new Sender((dest = this, id = 10)); new Sender((dest = this, id = 20)); send this, eNext, 0; }
                on eNext do (n:int) {
                    history[n] = n;
                    assert sizeof(history) <= 7;
                    if (n < 4 && $) { send this, eNext, n+1; }
                }
            }
        }
        machine Sender { start state S { entry (p: (dest: machine, id: int)) { if ($) { send p.dest, eNext, p.id; } else { send p.dest, eNext, p.id+1; } } } }
        machine Other { start state S { entry { if ($) { print "left"; } } } }
        test tcOther [main=Other]: { Other };
        test tcCollection [main=Main]: { Main, Sender };
    "#,
    );
    for seed in ["1", "2", "7"] {
        for workers in ["1", "4"] {
            for batched in [false, true] {
                let mut args = vec![
                    "check",
                    "collections.p",
                    "--no-mutation",
                    "--warn",
                    "all",
                    "--workers",
                    workers,
                    "--seed",
                    seed,
                    "--json",
                ];
                if !batched {
                    args.push("tcCollection");
                }
                assert_eq!(snappea(&mut h, &args), 0, "{}{}", h.stdout, h.stderr);
                let report: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
                let case =
                    report["test_cases"].as_array().unwrap().iter().find(|c| c["name"] == "tcCollection").unwrap();
                assert_eq!(case["search_complete"], true, "seed {seed}, batch {batched}: {case}");
                assert!(case.get("auto_handoffs").is_none(), "{case}");
                let fields = case["collection_sizes"].as_array().unwrap();
                assert_eq!(fields.len(), 1);
                assert_eq!(fields[0]["field"], "history");
                assert_eq!(fields[0]["file"], "collections.p");
                assert!(fields[0]["max"].as_u64().unwrap() > 0);
                assert!(fields[0]["max"].as_u64().unwrap() <= 7);
            }
        }
    }
    assert_eq!(
        snappea(
            &mut h,
            &["check", "collections.p", "tcCollection", "--no-mutation", "--warn", "all", "--format", "text"]
        ),
        0
    );
    assert!(!h.stdout.contains("Sampled collection sizes"));
    assert_eq!(
        snappea(
            &mut h,
            &["check", "collections.p", "tcCollection", "--no-mutation", "--warn", "all", "--format", "text", "-v"]
        ),
        0
    );
    assert!(h.stdout.contains("Sampled collection sizes (elements): Main.history"), "{}", h.stdout);
    assert!(h.stdout.contains("do not prove growth"));
}

#[test]
fn suppressed_transition_differences_are_advisory_even_with_deny_mutation() {
    let mut h = host();
    h.add_file(
        "transition.p",
        r#"
        event eTimeout;
        machine Main { start state S { entry { new Node(); } } }
        // snappea-lint: allow mutation-nested -- intentional suppression fixture
        machine Node {
            start state Leader { entry { Leave(); } on eTimeout do Timeout; }
            state Follower { ignore eTimeout; }
            fun Leave() { goto Follower; }
            fun Timeout() { print "timeout"; }
        }
        test tcMain [main=Main]: { Main, Node };
    "#,
    );
    // a removed `goto` is a mutant only with `--strict`, and so is the advisory on its suppression
    let args = ["check", "mutation", "transition.p", "--warn", "lint", "--deny", "mutation", "--strict"];
    assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 0, "{}{}", h.stdout, h.stderr);
    let json: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let advisory = &json["mutation"]["suppression_advisories"][0];
    assert_eq!(advisory["event"], "eTimeout");
    assert_eq!(advisory["source_state"], "Node.Leader");
    assert_eq!(json["warnings"]["mutation_suppressions"], 1);
    assert_eq!(snappea(&mut h, &[&args[..], &["--format", "text"]].concat()), 0, "{}{}", h.stdout, h.stderr);
    assert!(h.stdout.contains("warning[suppressed-state-transition]"), "{}", h.stdout);
    assert!(h.stdout.contains("eTimeout: call Timeout versus ignore"), "{}", h.stdout);
    assert!(h.stdout.contains(", with warnings: mutation suppression advisories"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &[&args[..7], &["--json"]].concat()), 0, "{}{}", h.stdout, h.stderr);
    let json: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    assert_eq!(json["mutation"]["suppression_advisories"], serde_json::json!([]));
}

#[test]
fn behavioral_obligation_requires_actual_pending_overlap() {
    for (history, expected) in [
        ("announce Begin, 1; announce End, 1; announce Begin, 2; announce End, 2;", "not_reached"),
        ("announce Begin, 1; announce Begin, 2; announce End, 1; announce End, 2;", "reached"),
    ] {
        let mut h = host();
        h.add_file(
            "overlap.p",
            &format!(
                r#"
event Begin: int;
event End: int;
// snappea-lint: allow coverage -- exercise different histories in this regression
machine Main {{
    start state S {{ entry {{ {history} }} }}
}}
scenario ConcurrentPending observes Begin, End {{
    var a: bool;
    var b: bool;
    start state Waiting {{
        on Begin do (key: int) {{
            if (key == 1) {{ a = true; }} else {{ b = true; }}
            if (a && b) {{ goto Overlap; }}
        }}
        on End do (key: int) {{
            if (key == 1) {{ a = false; }} else {{ b = false; }}
        }}
    }}
    cold state Overlap {{ }}
}}
test tc [main=Main]: {{ Main }};
"#
            ),
        );
        snappea(&mut h, &["check", "overlap.p", "--no-mutation", "--warn", "lint", "--json"]);
        let result: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
        assert_eq!(result["behavioral_coverage"]["obligations"][0]["status"], expected, "{result}");
        assert_eq!(result["behavioral_coverage"]["obligations"][0]["required"], true);
        assert_eq!(result["coverage_exemptions"][0]["machine"], "Main");
    }
}

/// Specs one test violates in different schedules: an assertion in one, liveness in the
/// other, with a third spec hot alongside it.
const TWO_SPECS: &str = "event eReserve: int;\n\
     event eRelease;\n\
     event eDrainStart;\n\
     spec Reservations observes eReserve, eRelease {\n\
       start cold state Idle { on eReserve goto Owing; }\n\
       hot state Owing { on eRelease goto Idle; on eReserve goto Owing; }\n\
     }\n\
     spec Drain observes eDrainStart {\n\
       start cold state Running { on eDrainStart goto Draining; }\n\
       hot state Draining { }\n\
     }\n\
     spec NoBig observes eReserve {\n\
       start state S { on eReserve do (n: int) { assert n < 2, \"reservation too big\"; } }\n\
     }\n\
     machine Client {\n\
       start state S {\n\
         entry {\n\
           if ($) { announce eReserve, 1; announce eDrainStart; }\n\
           else { announce eReserve, 5; announce eRelease; }\n\
         }\n\
       }\n\
     }\n\
     // snappea-lint: allow no-model-machine -- CLI regression fixture keeps behavior in the entry machine\n\
     test tcBoth [main=Client]: assert Reservations, Drain, NoBig in { Client };\n";

const ASSERTION: &str = "Assertion Failed: two.p:13:43 reservation too big";

/// The `snappea check` arguments for `two.p`, then `more`.
fn check_two<'a>(more: &[&'a str]) -> Vec<&'a str> {
    let mut args = vec!["check", "two.p", "--no-mutation", "--warn", "all"];
    args.extend_from_slice(more);
    args
}

#[test]
fn check_reports_distinct_failures_of_one_test_case() {
    let out = "PCheckerOutput/tcBoth";
    for workers in ["1", "4"] {
        let mut h = host();
        h.add_file("two.p", TWO_SPECS);
        assert_eq!(snappea(&mut h, &check_two(&["-j", workers])), 1, "{}", h.stdout);
        // the first failure in full, the other as one line with its own replay command
        assert!(h.stdout.contains("      1 more distinct failure in this test case:\n      - "), "{}", h.stdout);
        assert!(h.stdout.contains(&format!("      Replay: snappea replay {out}/bug.schedule two.p\n")), "{}", h.stdout);
        assert!(
            h.stdout.contains(&format!("        Replay: snappea replay {out}/bug-2.schedule two.p\n")),
            "{}",
            h.stdout
        );
        assert!(h.stdout.contains(ASSERTION), "{}", h.stdout);
        assert!(h.stdout.contains("Reservations detected liveness bug in hot state 'Owing'"), "{}", h.stdout);
        assert_eq!(names(&h, out), ["bug-2.schedule", "bug-2.txt", "bug.schedule", "bug.trace.json", "bug.txt"]);
        // each schedule replays its own failure
        let assertion_first = h.stdout.contains(&format!("      {ASSERTION}\n      also hot"));
        for (file, liveness) in [("bug.schedule", !assertion_first), ("bug-2.schedule", assertion_first)] {
            assert_eq!(snappea(&mut h, &["replay", &format!("{out}/{file}"), "two.p"]), 1, "{}", h.stdout);
            assert_eq!(h.stdout.contains("liveness bug"), liveness, "{file}: {}", h.stdout);
        }
        assert!(read(&h, &format!("{out}/bug-2.txt")).contains("<ErrorLog> "));

        // JSON: the first failure as before, the others in `more_bugs`
        assert_eq!(snappea(&mut h, &check_two(&["--json", "-j", workers])), 1);
        let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
        let case = &v["test_cases"][0];
        assert!(case["bug"]["report"].is_string(), "{case}");
        assert!(case["bug"]["also_hot"].is_array(), "{case}");
        let more = case["more_bugs"].as_array().unwrap();
        assert_eq!(more.len(), 1, "{case}");
        assert_eq!(more[0]["schedule"], "PCheckerOutput/tcBoth/bug-2.schedule");
        assert_eq!(more[0]["trace"], "PCheckerOutput/tcBoth/bug-2.txt");
        assert!(more[0]["replay"].as_str().unwrap().starts_with("snappea replay PCheckerOutput/tcBoth/bug-2.schedule"));
        assert_ne!(more[0]["identity"]["kind"], case["bug"]["identity"]["kind"], "{case}");

        // `--max-bugs 1` stops at the first bug, as before, and removes the earlier
        // run's further failures
        assert_eq!(snappea(&mut h, &check_two(&["--max-bugs", "1", "-j", workers])), 1);
        assert!(!h.stdout.contains("more distinct failure"), "{}", h.stdout);
        assert!(h.stdout.contains("FAIL  tcBoth (bug found after "), "{}", h.stdout);
        assert!(!h.stdout.contains(" searched"), "{}", h.stdout);
        assert_eq!(names(&h, out), ["bug.schedule", "bug.trace.json", "bug.txt"]);
        assert_eq!(snappea(&mut h, &check_two(&["--json", "--max-bugs", "1", "-j", workers])), 1);
        let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
        assert!(v["test_cases"][0].get("more_bugs").is_none(), "{v}");
    }
}

#[test]
fn max_bugs_needs_at_least_one() {
    let mut h = host();
    h.add_file("two.p", TWO_SPECS);
    assert_eq!(snappea(&mut h, &check_two(&["--max-bugs", "0"])), 2);
    assert!(h.stderr.contains("'--max-bugs' needs at least 1"), "{}", h.stderr);
}

#[test]
fn a_liveness_failure_lists_every_hot_spec() {
    let mut h = host();
    let model = TWO_SPECS
        .replace(
            "if ($) { announce eReserve, 1; announce eDrainStart; }",
            "{ announce eReserve, 1; announce eDrainStart; }",
        )
        .replace("else { announce eReserve, 5; announce eRelease; }", "");
    h.add_file("two.p", &model);
    assert_eq!(snappea(&mut h, &check_two(&[])), 1, "{}", h.stdout);
    assert!(
        h.stdout.contains(
            "      Reservations detected liveness bug in hot state 'Owing' at the end of program execution.\n      also hot at this point: Drain in 'Draining'\n"
        ),
        "{}",
        h.stdout
    );
    // the other spec fails in the same execution, so it is no second failure
    assert!(!h.stdout.contains("more distinct failure"), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &check_two(&["--json"])), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let case = &v["test_cases"][0];
    assert_eq!(
        case["bug"]["also_hot"],
        serde_json::json!([{"spec": "Drain", "state": "Draining", "kind": "liveness"}])
    );
    assert_eq!(case["more_bugs"], serde_json::json!([]));
    // compat output is upstream's: no hot specs
    assert_eq!(compat(&mut h, &["check", "two.p", "-tc", "tcBoth", "-s", "5"]), 1, "{}", h.stdout);
    assert!(!h.stdout.contains("also hot"), "{}", h.stdout);
}

/// A client that retries a request three times; the server may answer only the third.
const RETRIES: &str = "event eReq: int;\n\
     event eResp;\n\
     event eTry;\n\
     spec Answered observes eReq, eResp {\n\
       start cold state Idle { on eReq goto Waiting; }\n\
       hot state Waiting { on eReq do {} on eResp goto Idle; }\n\
     }\n\
     machine Server {\n\
       start state S {\n\
         on eReq do (n: int) { if (n == 3 && $) { send this, eResp; } }\n\
         ignore eResp;\n\
       }\n\
     }\n\
     machine Client {\n\
       var s: Server; var n: int;\n\
       start state S {\n\
         entry { s = new Server(); send this, eTry; }\n\
         on eTry do { n = n + 1; send s, eReq, n; if (n < 3) { send this, eTry; } }\n\
       }\n\
     }\n\
     test tc [main=Client]: assert Answered in { Client, Server };\n";

#[test]
fn a_liveness_failure_shows_the_event_order_the_spec_saw() {
    let mut h = host();
    h.add_file("retries.p", RETRIES);
    let order = "      Events spec Answered saw since it was last in a cold state (event order only, not a cause):\n\
        \x20       Client(1): eReq with payload (1) in 'Idle'\n\
        \x20       -> hot state 'Waiting'\n\
        \x20       Client(1): eReq with payload (2) in 'Waiting'\n\
        \x20       Client(1): eReq with payload (3) in 'Waiting'\n\
        \x20       last event any machine took: Server(2) took eReq with payload (3) in 'S'\n\
        \x20       then no machine had work left; Answered is still in 'Waiting'\n";
    let args = ["check", "retries.p", "--no-mutation", "--warn", "all"];
    assert_eq!(snappea(&mut h, &args), 1, "{}", h.stdout);
    assert!(
        h.stdout.contains(&format!(
            "      Answered detected liveness bug in hot state 'Waiting' at the end of program execution.\n{order}      Replay: "
        )),
        "{}",
        h.stdout
    );
    assert_eq!(snappea(&mut h, &["replay", "PCheckerOutput/tc/bug.schedule", "retries.p"]), 1);
    assert!(h.stdout.contains(order), "{}", h.stdout);
    assert_eq!(snappea(&mut h, &["check", "retries.p", "--no-mutation", "--warn", "all", "--json"]), 1);
    let v: serde_json::Value = serde_json::from_str(&h.stdout).unwrap();
    let lines = v["test_cases"][0]["bug"]["event_order"].as_array().unwrap();
    assert_eq!(lines.len(), 7, "{lines:?}");
    // the report is the same whether the order was recorded or not
    assert_eq!(
        v["test_cases"][0]["bug"]["report"],
        "Answered detected liveness bug in hot state 'Waiting' at the end of program execution."
    );
    // compat output is upstream's: no event order
    assert_eq!(compat(&mut h, &["check", "retries.p", "-tc", "tc", "-s", "50"]), 1, "{}", h.stdout);
    assert!(!h.stdout.contains("Events spec"), "{}", h.stdout);

    // a deadlock names the order the first hot spec saw
    let deadlock = RETRIES.replace("if (n < 3) { send this, eTry; }", "receive { case eResp: { } }");
    h.add_file("retries.p", &deadlock);
    assert_eq!(snappea(&mut h, &args), 1, "{}", h.stdout);
    assert!(h.stdout.contains("Deadlock detected."), "{}", h.stdout);
    assert!(
        h.stdout
            .contains("        then every machine was waiting to receive an event; Answered is still in 'Waiting'\n"),
        "{}",
        h.stdout
    );
}

#[test]
fn an_assertion_lists_hot_specs_as_context() {
    let mut h = host();
    let model = TWO_SPECS.replace("if ($) { announce eReserve, 1; announce eDrainStart; }", "{ }").replace("else ", "");
    h.add_file("two.p", &model);
    assert_eq!(snappea(&mut h, &check_two(&[])), 1, "{}", h.stdout);
    assert!(
        h.stdout.contains(&format!(
            "      {ASSERTION}\n      also hot at this point (context; these specs have not failed): Reservations in 'Owing'\n"
        )),
        "{}",
        h.stdout
    );
}

/// What the sample of `snappea check` output in docs/checking-models.md and a run of
/// examples/model have in common: the lines, with every number (timings, schedule and
/// worker counts, coverage) and the peak memory masked.
fn sample_shape(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    for line in text.lines() {
        let mut out = String::new();
        let mut digits = false;
        for c in line.chars() {
            if c.is_ascii_digit() || (digits && c == '.') {
                if !digits {
                    out.push('N');
                }
                digits = true;
            } else {
                digits = false;
                out.push(c);
            }
        }
        let out = out.replace(", peak memory N MB", "").replace("schedules", "schedule").replace("workers", "worker");
        lines.push(out.trim_end().to_string());
    }
    lines
}

/// The documentation's sample output is what `snappea check` prints for examples/model.
#[test]
fn the_documented_check_output_matches_a_run_of_the_example_model() {
    fn now() -> f64 {
        static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
        START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64()
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/model");
    let mut h = MemHost::new("/w");
    h.threads = Some(Threads { available: 4, run: run_threads });
    h.clock = now;
    let mut dirs = vec![root.clone()];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path.strip_prefix(&root).unwrap().to_str().unwrap().to_string();
            if path.is_dir() && rel != "PCheckerOutput" {
                dirs.push(path);
            } else if rel.ends_with(".p") || rel.ends_with(".pproj") {
                h.add_file(&rel, &std::fs::read_to_string(&path).unwrap());
            }
        }
    }
    assert_eq!(snappea(&mut h, &["check"]), 1, "{}{}", h.stdout, h.stderr);
    let doc = include_str!("../../../docs/checking-models.md").replace("\r\n", "\n");
    let start = doc.find("```\n$ snappea check\n").expect("the sample in docs/checking-models.md") + 4;
    let sample = &doc[start..start + doc[start..].find("```").unwrap()];
    let sample = sample.strip_prefix("$ snappea check\n").unwrap();
    assert_eq!(
        sample_shape(sample),
        sample_shape(&h.stdout),
        "update the sample in docs/checking-models.md to this output:\n{}",
        h.stdout
    );
}

/// Options that only change what a check reports must leave the search alone: with them a
/// test case ends for the same reason, after as many schedules.
#[test]
fn reporting_options_do_not_change_the_search() {
    // long enough that the search splits into parts
    let model = "event eV: int;
        machine Main { start state Init { entry {
            var s: Server; var i: int;
            s = new Server();
            while (i < 4) { new Client(s); i = i + 1; }
        } } }
        machine Client { start state S { entry (s: Server) {
            send s, eV, choose(5); send s, eV, choose(5); send s, eV, choose(5);
        } } }
        machine Server {
            var log: seq[int];
            start state R { on eV do (v: int) { log += (sizeof(log), v); assert sizeof(log) < 13, \"too many\"; } }
        }
        test tc [main = Main]: { Main, Client, Server };";
    let searched = |option: Option<&str>| {
        let mut h = host();
        h.add_file("big.p", model);
        let mut args = vec!["check", "big.p", "--effort", "low", "--no-mutation", "--warn", "all", "--json"];
        args.extend(option);
        assert_eq!(snappea(&mut h, &args), 0, "{option:?}: {} {}", h.stdout, h.stderr);
        let json = &h.stdout[h.stdout.find("\n{\n").map_or(0, |at| at + 1)..];
        let case = &serde_json::from_str::<serde_json::Value>(json).unwrap()["test_cases"][0];
        (case["stopped_by"].clone(), case["schedules"].clone(), case["distinct_states"].clone())
    };
    let plain = searched(None);
    assert!(plain.1.as_u64() > Some(1000), "the search must be long enough to split: {plain:?}");
    for option in ["-v", "--inspect-trace", "--no-driver-limits"] {
        assert_eq!(searched(Some(option)), plain, "{option}");
    }
}
