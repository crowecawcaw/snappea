//! `--schedules`: with a fixed seed and schedule count a check gives the same result at
//! any worker count, and a time limit is only an outer bound that fails the check.
mod common;

use common::{run_threads, snappea};

use serde_json::Value;
use snappea::host::{MemHost, Threads};

/// Three clients add to a counter; a spec bounds the total. The search does not finish
/// in a few hundred schedules, and two changes go undetected.
const COUNTER: &str = "event eAdd: int;

machine Counter {
  start state S {
    on eAdd do (n: int) {
      announce eAdd, n;
    }
  }
}

spec Bounded observes eAdd {
  var seen: int;
  start state S {
    on eAdd do (n: int) {
      seen = seen + n;
      assert n >= 0 && seen <= 1000, \"total out of range\";
    }
  }
}

machine Client {
  start state S {
    entry (c: Counter) {
      var i: int;
      while (i < 6) {
        if ($) { send c, eAdd, choose(10); } else { send c, eAdd, 1; }
        i = i + 1;
      }
    }
  }
}

machine Main {
  start state S {
    entry {
      var c: Counter;
      c = new Counter();
      new Client(c);
      new Client(c);
      new Client(c);
    }
  }
}

test tcThree [main=Main]: assert Bounded in { Main, Counter, Client };
test tcAgain [main=Main]: assert Bounded in { Main, Counter, Client };
";

/// A host with four threads and `counter.p`.
fn host(model: &str) -> MemHost {
    let mut h = MemHost::new("/w");
    h.threads = Some(Threads { available: 4, run: run_threads });
    h.add_file("counter.p", model);
    h
}

fn json(h: &MemHost) -> Value {
    serde_json::from_str(&h.stdout).unwrap_or_else(|e| panic!("{e}: {}{}", h.stdout, h.stderr))
}

/// `v` without the times it took, which differ between runs.
fn without_times(v: &Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(
            m.iter()
                .filter(|(k, _)| !matches!(k.as_str(), "seconds" | "first_pass_seconds"))
                .map(|(k, x)| (k.clone(), without_times(x)))
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.iter().map(without_times).collect()),
        other => other.clone(),
    }
}

/// The JSON results of `args` with `-j 1`, `-j 2` and `-j 4`, without times.
fn at_worker_counts(h: &mut MemHost, args: &[&str]) -> Vec<Value> {
    ["1", "2", "4"]
        .iter()
        .map(|j| {
            snappea(h, &[args, &["-j", j, "--json"]].concat());
            without_times(&json(h))
        })
        .collect()
}

#[test]
fn a_fixed_seed_and_schedule_count_give_the_same_result_at_any_worker_count() {
    let mut h = host(COUNTER);
    let results = at_worker_counts(&mut h, &["check", "counter.p", "--seed", "7", "--schedules", "200"]);
    let first = &results[0];
    for r in &results[1..] {
        assert_eq!(r, first);
    }
    let summary = &first["summary"];
    assert_eq!(summary["schedules"], 200, "{summary}");
    assert_eq!(summary["outer_bound_reached"], false, "{summary}");
    assert_eq!(summary["outer_bounds"], serde_json::json!([]), "{summary}");
    for case in first["test_cases"].as_array().unwrap() {
        assert_eq!(case["schedules"], 200, "{case}");
        assert_eq!(case["workers"], 1, "{case}");
        assert_eq!(case["time_limit_reached"], false, "{case}");
        assert_eq!(case["coverage_stopped_growing"], false, "{case}");
    }
    // mutation testing ran on the count, and found the undetected changes
    let mutation = &first["mutation"];
    assert_eq!(mutation["fixed_schedules"], true, "{mutation}");
    assert_eq!(mutation["schedules_per_mutant"], 200, "{mutation}");
    assert_eq!(mutation["outer_bound_reached"], false, "{mutation}");
    assert!(!mutation["undetected"].as_array().unwrap().is_empty(), "{mutation}");
}

#[test]
fn check_mutation_with_a_schedule_count_gives_the_same_result_at_any_worker_count() {
    let mut h = host(COUNTER);
    let results = at_worker_counts(&mut h, &["check", "mutation", "counter.p", "--seed", "3", "--schedules", "150"]);
    for r in &results[1..] {
        assert_eq!(r, &results[0]);
    }
    assert_eq!(results[0]["mutation"]["schedules_per_mutant"], 150, "{}", results[0]["mutation"]);
}

#[test]
fn further_failures_are_searched_for_by_count_not_by_time() {
    // two assertions fail: the search for the second after the first ends with the count
    let buggy = COUNTER
        .replace("seen <= 1000", "seen <= 40")
        .replace("announce eAdd, n;", "assert n != 7, \"seven\";\n      announce eAdd, n;");
    let mut h = host(&buggy);
    let results = at_worker_counts(
        &mut h,
        &["check", "counter.p", "tcThree", "--seed", "5", "--schedules", "300", "--max-bugs", "2"],
    );
    for r in &results[1..] {
        assert_eq!(r, &results[0]);
    }
    let case = &results[0]["test_cases"][0];
    assert_eq!(case["result"], "bug", "{case}");
    assert_eq!(case["time_limit_reached"], false, "{case}");
}

/// A clock that moves one second each time it is read, so any time limit is reached.
fn ticking() -> f64 {
    static SECONDS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    SECONDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as f64
}

#[test]
fn a_time_limit_reached_before_the_schedule_count_fails_the_check() {
    for threads in [true, false] {
        let mut h = host(COUNTER);
        h.clock = ticking;
        if !threads {
            h.threads = None;
        }
        // coverage is not reached in so few schedules: that is reported apart
        let args = [
            "check",
            "counter.p",
            "--seed",
            "1",
            "--schedules",
            "100000",
            "--timeout",
            "100s",
            "--no-mutation",
            "--warn",
            "coverage",
        ];
        assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 1, "threads {threads}: {}", h.stdout);
        let summary = &json(&h)["summary"];
        assert_eq!(summary["status"], "outer_bound_reached", "{summary}");
        assert_eq!(summary["outer_bound_reached"], true, "{summary}");
        let bounds = summary["outer_bounds"].as_array().unwrap();
        assert_eq!(bounds.len(), 2, "{summary}");
        assert_eq!(bounds[0]["test_case"], "tcThree", "{summary}");
        assert_eq!(bounds[0]["limit"], "--timeout", "{summary}");
        assert!(bounds[0]["schedules"].as_u64().unwrap() < 100000, "{summary}");
        assert_eq!(snappea(&mut h, &args), 1);
        assert!(
            h.stdout.contains("Outer bound reached in ")
                && h.stdout.contains("tcThree (--timeout), tcAgain (--timeout)"),
            "{}",
            h.stdout
        );
        assert!(h.stdout.contains("a time or memory limit reached before --schedules 100000"), "{}", h.stdout);
    }
}

/// A clock that moves a millisecond each time it is read: a schedule of [`COUNTER`]
/// reads it a few dozen times, so mutation testing's 100-schedule searches of the
/// unchanged model take about a second each and its 1,000-schedule one about 11.
macro_rules! millis {
    () => {{
        fn millis() -> f64 {
            static READS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            READS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as f64 / 1000.0
        }
        millis
    }};
}

#[test]
fn a_mutation_time_limit_reached_before_the_schedule_count_fails_the_check() {
    let mut h = host(COUNTER);
    h.clock = millis!();
    // time for the searches of the unchanged model in turns, not for the longer one
    let args = ["check", "mutation", "counter.p", "--seed", "1", "--schedules", "100", "--mutation-timeout", "8s"];
    assert_eq!(snappea(&mut h, &[&args[..], &["--json"]].concat()), 1, "{}", h.stdout);
    let result = json(&h);
    let mutation = &result["mutation"];
    assert_eq!(mutation["outer_bound_reached"], true, "{mutation}");
    // the searches that set how a mutant's turns run were cut too, by the whole time limit:
    // tcThree's exact search used up what was left, so tcAgain's first search was cut
    assert_eq!(cut_searches(mutation), [("tcThree", "exact", "time_limit"), ("tcAgain", "first", "time_limit")]);
    let cuts = mutation["unchanged_search_cuts"].as_array().unwrap();
    assert_eq!(cuts[0]["schedule_budget"], 1000, "{mutation}");
    for cut in cuts {
        assert!(cut["schedules"].as_u64().unwrap() < cut["schedule_budget"].as_u64().unwrap(), "{cut}");
    }
    assert!(cuts[0]["schedules"].as_u64().unwrap() > 0, "{mutation}");
    let bounds = result["summary"]["outer_bounds"].as_array().unwrap();
    assert_eq!(bounds.last().unwrap()["limit"], "--mutation-timeout", "{}", result["summary"]);
    assert_eq!(snappea(&mut h, &args), 1);
    assert!(
        h.stdout.contains("note: the time limit stopped the searches of the unchanged model on tcThree, tcAgain"),
        "{}",
        h.stdout
    );
}

#[test]
fn without_a_schedule_count_the_unchanged_search_cut_is_reported_but_not_a_failure() {
    let mut h = host(COUNTER);
    h.clock = millis!();
    let args =
        ["check", "mutation", "counter.p", "--seed", "1", "--timeout", "2s", "--mutation-timeout", "2m", "--json"];
    snappea(&mut h, &args);
    let result = json(&h);
    let mutation = &result["mutation"];
    // a twentieth of the time limit: time for the searches in turns, not for the longer one
    assert_eq!(cut_searches(mutation), [("tcThree", "exact", "time_share"), ("tcAgain", "exact", "time_share")]);
    assert_eq!(mutation["fixed_schedules"], false, "{mutation}");
    assert_eq!(mutation["outer_bound_reached"], false, "{mutation}");
    assert!(result["summary"].get("outer_bound_reached").is_none(), "{}", result["summary"]);
    // the text of a run without --schedules is as before
    snappea(&mut h, &args[..args.len() - 1]);
    assert!(!h.stdout.contains("searches of the unchanged model"), "{}", h.stdout);
}

#[test]
fn an_exact_search_with_the_time_for_it_stops_only_at_its_schedule_budget() {
    let mut h = host(COUNTER);
    h.clock = millis!();
    for args in [
        &["check", "mutation", "counter.p", "--seed", "1", "--schedules", "100", "--mutation-timeout", "10m"][..],
        &["check", "mutation", "counter.p", "--seed", "1", "--timeout", "2s", "--mutation-timeout", "10m"][..],
    ] {
        snappea(&mut h, &[args, &["--json"]].concat());
        let mutation = &json(&h)["mutation"];
        // the search does not complete in 1,000 schedules, on any host
        assert_eq!(
            cut_searches(mutation),
            [("tcThree", "exact", "schedule_budget"), ("tcAgain", "exact", "schedule_budget")],
            "{args:?}"
        );
        for cut in mutation["unchanged_search_cuts"].as_array().unwrap() {
            assert_eq!(cut["schedules"], cut["schedule_budget"], "{cut}");
            assert_eq!(cut["schedule_budget"], 1000, "{cut}");
            assert_eq!(cut["timed"], false, "{cut}");
        }
        assert_eq!(mutation["outer_bound_reached"], false, "{mutation}");
    }
}

/// One client adds once: the search completes in a turn.
const ONCE: &str = "event eAdd: int;

machine Counter {
  start state S {
    on eAdd do (n: int) {
      announce eAdd, n;
    }
  }
}

spec Bounded observes eAdd {
  start state S {
    on eAdd do (n: int) {
      assert n >= 0, \"negative\";
    }
  }
}

machine Main {
  start state S {
    entry {
      var c: Counter;
      c = new Counter();
      send c, eAdd, choose(3);
    }
  }
}

test tcOnce [main=Main]: assert Bounded in { Main, Counter };
";

#[test]
fn a_search_that_completes_in_a_turn_is_not_cut() {
    let mut h = host(ONCE);
    h.clock = millis!();
    snappea(&mut h, &["check", "mutation", "counter.p", "--seed", "1", "--schedules", "100", "--json"]);
    let mutation = &json(&h)["mutation"];
    // mutants ran on tcOnce, so its unchanged model was searched
    assert!(mutation["mutants"].as_u64().unwrap() > 0, "{mutation}");
    assert_eq!((&mutation["not_tested"], &mutation["unreached"]), (&0.into(), &0.into()), "{mutation}");
    assert_eq!(mutation["unchanged_search_cuts"], serde_json::json!([]), "{mutation}");
    assert_eq!(mutation["outer_bound_reached"], false, "{mutation}");
}

/// `(test_case, search, reason)` of each of `mutation`'s cut searches of the unchanged model.
fn cut_searches(mutation: &Value) -> Vec<(&str, &str, &str)> {
    fn text(v: &Value) -> &str {
        v.as_str().unwrap_or_else(|| panic!("not a string: {v}"))
    }
    mutation["unchanged_search_cuts"]
        .as_array()
        .unwrap_or_else(|| panic!("{mutation}"))
        .iter()
        .map(|c| (text(&c["test_case"]), text(&c["search"]), text(&c["reason"])))
        .collect()
}

#[test]
fn schedules_needs_at_least_one() {
    let mut h = host(COUNTER);
    assert_eq!(snappea(&mut h, &["check", "counter.p", "--schedules", "0"]), 2);
    assert!(h.stderr.contains("'--schedules' needs at least 1 schedule per test case"), "{}", h.stderr);
}
