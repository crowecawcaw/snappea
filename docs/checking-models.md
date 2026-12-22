---
diataxis: reference
personas: ["application-developer", "coding-agent"]
questions:
  - "How do checks, exploration, coverage and mutation testing behave?"
  - "What makes a check fail?"
  - "What does a bug report say, and how do I read a runtime error, liveness or deadlock report?"
  - "Does a failing test case report every spec it violates, or only the first?"
  - "What do the scenario coverage terms mean, and when does a scenario fail a check?"
  - "What happens when a check nears its memory limit?"
  - "How do I get the same result on every host, e.g. for a CI gate?"
---

# Checking P models

Run `snappea` in a folder with a `.pproj` file:

```sh
snappea tests                                   # list the test cases
snappea check                                   # check every test, 10 seconds in all
snappea check tcMyTest                          # one test case
snappea check 'tcMy*' --timeout 5m               # matching tests, up to 5 minutes each
snappea check model.p tcMyTest                  # explicit sources
snappea replay PCheckerOutput/tcMyTest/bug.schedule
```

`snappea check` type-checks and [lints](linting.md) the sources before exploring
schedules. Unsuppressed lint findings fail the check, but its test cases still run and
report bugs. Mutation testing still runs when no test case failed, so one run lists
every gap; coverage is skipped. The exit status is 1 when a test
case failed, else 2. Run `snappea check lint` to inspect the findings without exploration. A project that lists
foreign (`.cs`, `.java`) files also fails, since snappea cannot run them and the check
would leave that code out; pass `--ignore-foreign-files` to check the P model anyway.
It selects search strategies automatically.
It starts with exhaustive search so small finite models can finish; with several
workers, each explores its own part of the schedules.
After each 1,024 controlled choices it checks whether the unexplored frontier is
small, state-cache pruning is keeping up with new states, or a shrinking frontier
is projected to finish within another 4,096 choices. If none applies, it releases
the exhaustive search and continues with an adaptive scheduling portfolio. Narrow frontiers
(up to 256 untried alternatives) get the bounded probe to reach deeper recovery stages. The 16,384-choice stall budget renews while cache pruning keeps up with new states;
workers share renewals and unused budget, since they share the state cache.
Memory is bounded per worker: once a worker has added a million states to the shared
state cache, or retains a million choice alternatives (`MAX_STATES` and
`MAX_ALTERNATIVES` in `checker/auto.rs`), auto hands off to the portfolio; hitting a
step bound does too.

The portfolio keeps separate guided-random and deliberate-delay corpora,
plus PCT trials with no, a few and many priority-change points (`PCT_DEPTHS` in
`checker/portfolio.rs`). Delays temporarily hold
one runnable actor while others execute; they release it if nothing else can run.
Their checkpoints distinguish the delayed actor, starting point, duration, ordering,
and whether the delay has ended. Delayed schedules and PCT schedules are unfair;
only the fair guided-random arm performs liveness temperature checks (exhaustive search
checks cycles instead; see below).

After actor contention, a bounded early pilot also explores these schedulers before
resuming a converging exhaustive search. Tiny finite searches finish before this
pilot starts. Several senders targeting one receiver favor priority ordering and a
larger pilot, capped at 512 schedules. Schedules that reach rarely reached points (a
machine handling an event in a state, a given number of times) and new failure sites
adjust later allocation, with execution work charged to each arm.
Every arm retains an exploration floor when those signals are uninformative.
Selection samples among scores instead of giving all exploitation work to one
slightly higher score; the initial send-target hint fades with experience.
Feedback also retains fresh sampling so it can escape unproductive seeds.

The portfolio continues sampling alongside a converging DFS search rather than
letting state-cache pruning monopolize the entire run. In full exploration, once
a concurrent execution fails, finding different failures becomes the priority:
three portfolio schedules run between DFS schedules, while DFS remains active.
Without a failure, sampling gets about a quarter of the work: a DFS schedule resumes
at a state saved along its path and so executes few choices, while a sample runs a
whole schedule, so samples become rarer than one in four schedules, but never rarer
than one in nine. Tiny finite
searches finish before this interleaving starts.

Automatic guided arms also retain prefixes at short-circuit condition edges,
before unrelated suffix choices can destroy useful progress. These bounded
checkpoints complement event-count prefixes. Explicit feedback and upstream
compatibility retain their existing mutation policies.

These heuristics do not guarantee that auto will outperform an explicit strategy
on every model or seed. Library callers can inspect allocation and novelty
scores in `CheckResult::scheduler_stats`.

Exhaustive search and the portfolio keep separate coverage novelty histories.
Revisiting either phase restores its history; replaying already-covered code does
not earn fresh novelty. The coverage report includes every schedule from both phases. Work budgets count controlled
scheduling and data choices, including replayed DFS prefixes, rather than elapsed
time or schedule counts.

The guided corpus keeps schedules that add statement/branch coverage, Boolean
expression outcomes, consecutive transition pairs, event-order features, scenario
progress, or a distinct failure site. Boolean expression edges also guide assignments
and returns outside the reported condition coverage of `if`/`while` guards. Reported
atomic condition outcomes overlap these expression and branch features; feedback
retains them in coverage reports without treating them as a second source of seed
novelty.
It mutates productive seeds immediately, mixing small input changes with resampled
continuations. Seeds of distinct failure sites remain available when searching for
other bugs. Stalled guidance increases fresh sampling while retaining a share for
mutations. The corpus and event-feature history are bounded.

Feedback also preserves the executed input and scheduling choices when an event
handler reaches a new repetition count. Half of subsequent attempts replay a
saved prefix and sample a fresh continuation; the other half use the coverage
corpus and fresh sampling above. Prefixes with no remaining choices stop being
sampled. Up to 256 checkpoints retain at most 262,144 random choices. This is
enabled for native random feedback, including automatic search after its
exhaustive phase. Compatibility mode retains its original behavior.

A completed exhaustive search ends the run early. Timed models are searched the same
way: the state cache compares clocks too, so a timed model that ends can finish its
search. One that loops never returns to an explored state, since clocks only grow; it
is sampled, and its test line says `timed model: sampled`
(`"incomplete_reason": "timed_model_sampled"` in JSON). Models with foreign functions
start directly with feedback, unless their implementation declares itself searchable
(`ForeignFunctions::searchable` in the [Rust library](library.md)). Stalling
changes strategy; it never certifies a model as safe.

Exhaustive search decides liveness from the graph of states it explored. A liveness
bug is an execution that goes on forever, is fair, and keeps a liveness monitor out of
its cold states while it keeps returning to a hot one. Fair means:

- **Scheduling**: a machine that can run at every step from some point on eventually
  runs.
- **Choices**: a choice that is made again and again (`$`, `$$`, `choose`, or a
  foreign `TryRandom*`, told apart by where it is in the code and how many values it
  has) eventually takes each of its values, as in upstream P and in sampled schedules.

So a timer whose `if ($)` keeps choosing not to fire, or a network that keeps choosing
to lose the retry, is not a liveness bug: a fair run eventually takes the other branch.
`$` and `$$` behave the same here. To check progress when losses can go on forever,
bound them with a counter (see `snappea guide faults`).

The verdict comes in two ways:

1. **On the way.** When a schedule returns to a state on its own path, the steps since
   that state form a cycle. If the monitor stayed out of cold states through it and the
   cycle alone is fair, the check fails at once. A retry loop that never succeeds is
   found on the first schedule that closes it, as cheaply as a deadlock.
2. **At the end.** While it explores, the search records each state where a liveness
   monitor is not cold and each transition between such states: which machine ran and
   which values its choices took. When every state has been explored, it splits that
   graph into strongly connected components and drops what fairness rules out: the
   transitions of a choice that never takes one of its values inside the component, and
   components where some machine can always run but never does. A component left over in
   which the monitor is hot is a fair cycle, made of possibly several loops through the
   same states (one loop taking `$` one way, another the other way), and the check fails
   with a schedule that reaches it and goes around it once. If none is left, liveness
   is verified.

Either way the report is the same:

```
Answered detected liveness bug in hot state 'Waiting': the last 6 steps return to an
earlier state, so the model can repeat them forever without the monitor entering a
cold state.
```

The saved schedule ends with the cycle and names its start in a `--snappea-lasso:<step>`
header; `snappea replay` checks that the end returns to that state. The verdict is the
same on any number of workers: they share one explored-state cache and their records
are combined before the analysis. Cycles through states where every liveness monitor is
cold do not count.

Liveness is verified only by a search that explored every state: one stopped by the
time limit, the depth bound or auto's handoff to sampling leaves it unverified, and the
test case is reported incomplete. The record costs memory only for tests with hot spec
states, roughly 100 bytes per explored state; a record that outgrows its budget (3
million states and transitions) is dropped, the search finishes for safety, and auto
continues with fair feedback search, which checks hot monitors' temperature
(`state exploration finished, but liveness remains unverified: ...`).

Exhaustive search does not try every order around a **local step**: a step that changes
only its own machine. Such a step sends nothing, runs no spec, creates or halts no
machine, and finds the event it looks for in its inbox, for example the part of a
handler before its first `send` of an event no spec observes. No other machine can
change what the step does or be changed by it, so running others first reaches the same
states; the search runs it at once and skips those orders. Specs see the same events in
the same order, so assertions, deadlocks and liveness verdicts are the same, through
fewer states: about half the schedules on the sample designs. It is off with time
tracking and foreign functions, whose effects a step does not record.

Exhaustive search does not try every value of a `choose(n)` the model cannot tell
apart. A fault injected with `choose(100) < 5` has two outcomes, so the search tries
one value on each side of 5, not 100. A key from `choose(10)` that the model only
stores, sends and compares for equality is either a key chosen before or a new one, so
three such choices have 5 outcomes, not 1000. Literals the value is compared with, and
the zero a field starts as, are tried too. The search tries every value of a `choose(n)`
whose value the model does arithmetic on, orders against another choice, uses as an
index, or compares as part of a formatted string. Values shown only in `print` or an
assertion message do not count as told apart, so a report from this search shows the
smallest value that fails. Sampling still draws from all `n` values.

The state cache leaves out fields, locals and event payloads that no assertion,
condition, send or spec depends on (the values the `unchecked-state` lint reports): such
a value cannot change what happens next, so a write-only counter neither keeps the
search from finishing nor hides a cycle.

By default the selected test cases **share 10 seconds**: each gets the time left divided
by the test cases left. A test case stops early (`coverage_stopped_growing` in JSON)
once its search settled: no schedule in the second half of its schedules reached new
coverage, after at least 200 schedules and a quarter of its share. The time it leaves
goes to the test cases after it. This keeps a check of a large
model fast enough to run after every change, but explores less: the Raft tutorial's
known bug is found in about 6 of 10 such runs, and every time with `--timeout 10s`.
`--timeout` gives each test case its own fixed limit instead, with no early stop; set
it before trusting a pass on a large model. A test case whose exhaustive search is
still running never stops early for coverage: finishing the search proves more than
sampling finds.

### Same result on every host

A time budget makes the result depend on the host. `--timeout`, the shared 10
seconds, the early stop once coverage stops growing, the search for further failures
(as long as the first bug took) and `--mutation-timeout` all measure time, so a slower
or busier machine explores fewer schedules: a verdict, a coverage gap or a mutant's
verdict can differ between a laptop and a CI runner, or between two runs on one runner.
The worker count matters too: worker `w` of a test case explores with seed
`seed + 673 * w`, so `-j 4` and `-j 8` explore different schedules.

`--schedules N` gives each test case a fixed number of schedules instead:

```sh
snappea check --seed 1 --schedules 2000 --timeout 10m --mutation-timeout 30m
```

With a fixed `--seed`, the result is then the same on every host and at any `-j`:

- Each test case explores up to N schedules on one worker. `-j` sets how many test
  cases are checked side by side, which changes only how long the check takes.
- No test case stops early for coverage, and the search for further failures
  (`--max-bugs`) ends with the count, not after a time.
- In mutation testing, each mutant gets up to N schedules on each test case that runs
  its code, instead of a budget learned from the other mutants. A mutant whose search
  completes, or that a test case detects, stops sooner.
- `--timeout` (per test case) and `--mutation-timeout` are only outer bounds, and
  there are none without them. Reaching one fails the check (exit 1): the result is
  then the host-dependent one the count was meant to avoid. JSON has
  `summary.outer_bound_reached` and `summary.outer_bounds`, which name each test case
  (`"limit": "--timeout"` or `"memory"`) or mutation testing
  (`"limit": "--mutation-timeout"`) that a limit stopped, and the text summary says
  `Outer bound reached`. Raise the limit, or lower N.

Without `--seed`, each run draws a new seed, so runs differ as they do without
`--schedules`. Pick N from a timed run: `-v` and JSON give each test case's
`schedules`. A test case whose search completes in fewer schedules is proved and stops
there, as without `--schedules`.

Each passing test case's line gives a verdict (`verdict` in JSON):

| Text | JSON | Meaning | What to do |
|---|---|---|---|
| `proved` | `proved` | Every schedule was checked. | Nothing. |
| `no bug found, search settled` | `settled` | Not every schedule, but the second half of the search reached no new coverage. | Nothing. For a proof, shrink the test. |
| `no bug found, still finding new behavior` | `finding_new_behavior` | New coverage was still turning up when the search stopped. | Run longer once, with the `--timeout` the hint gives. |
| `no bug found` | `unjudged` | The search stopped with nothing to judge by: memory ran out, or coverage was not tracked. | Follow the hint, if any. |

A settled search is evidence, not proof: it sampled a model too large to check in
full, and stopped finding anything new. Its note names the machines that are ready at
the most scheduling points; reduce those first to shrink the test. The hint for a
search that is still finding new behavior suggests at most `--timeout 1m`. One that
has not settled after longer is too large to, and the hint says to shrink or split
the test instead. The summary counts the test cases not proved, settled or not.
Schedule and worker counts are in JSON, and in the text with `-v`.

A passing test case that did not cover every schedule says why, with
`incomplete_reason` in JSON:

- `exhaustive_search_unfinished`: the exhaustive search was still running when time
  ran out (`untried_alternatives` counts those left on its current path). How much
  more time would finish it cannot be projected reliably: the state cache makes later
  branches much cheaper than earlier ones, and the search hands off to sampling at its
  memory bound (see above).
- `sampled`: auto handed off to sampling, or a sampling strategy was selected.
- `timed_model_sampled`: as above, for a timed model.
- `memory_limit`: the process neared its memory limit, so the search stopped
  (`memory_limit_reached` in JSON gives `used_mb` and `limit_mb`). The search stops at
  three quarters of the limit: the container's (cgroup) memory limit, or else the
  machine's memory. The hint suggests shrinking the test's bounds (fewer machines,
  retries or faults) or splitting the model into smaller test cases.

When auto abandons exhaustive search, `auto_handoffs` in JSON (and the text with
`-v`) report the reason and point of the handoff for each worker: its completed schedules (including
interleaved samples) and exhaustive choices. Reasons distinguish resource limits,
a large frontier that is not converging, a depth bound, non-repeatable execution,
and unverified liveness. Giving a parked search more time runs more samples; it
does not resume exhaustive search. Temporary sampling probes are not handoffs.

JSON shows where schedules branch, averaged per schedule: the scheduling points with
a choice, the machines ready to run at them, and the `$`/`choose` choices each machine
made (`branching`; `-v` prints it in the text). With `-v` the text also notes when
most schedules reach the same few states (`distinct_states` in JSON). Reduce the top machines first; see `snappea guide
modeling`. A timeout or early stop means the search is
incomplete, even if it found no bugs. A missing required coverage
point also fails the check, with the same status as a model bug; the report says when
coverage was not reached within the run budget. [What fails a check](#what-fails-a-check)
lists every exit status. The result distinguishes exhaustive completion from an
incomplete search.

With `-v`, text also lists the five largest observed top-level collection fields
(maps, sets and sequences), including spec/scenario fields. Per-test JSON `collection_sizes` lists all nonempty fields
with declaration `file`/`line`, `machine`, `field`, observed `min`/`max` element counts,
and `observations` (one field on one instance at one sampled point).

This evidence samples one in 32 scheduling points of the schedules the branching
counts sample, plus each such schedule's final snapshot. Ranges combine instances,
schedules and workers, including bounded/pruned prefixes; they can miss peaks.
Only lengths are retained, never elements or cached states. Nested collections and
locals are not profiled. A large range does not prove a collection grows forever,
estimate memory use, or establish that the field caused the large search. Use it to
locate history retained by the model and review whether the contract needs that
history; do not remove spec bookkeeping merely to make a search finish. Collecting
these statistics does not change state hashing, scheduling choices, or search limits.

### What fails a check

Exit status: 0 nothing failed; 1 a bug, a required coverage gap, an undetected
mutant, with --strict or --deny mutation an untested one, or with --schedules an
outer bound reached; 2 an error, or blocking lint findings with no bug.

Besides bugs, `snappea check` reports three kinds of findings. Each one either fails
the check or is reported as a warning:

| Check | Default | Silence one in the source |
|---|---|---|
| `lint` | blocking rules fail (exit 2, or 1 with a bug; coverage is skipped); advisory rules are off | `// snappea-lint: allow <rule> -- reason` |
| `coverage` | fails (exit 1) | `// snappea-lint: allow coverage -- reason` |
| `mutation` | fails (exit 1) on an undetected mutant a spec or another machine could see; other mutants are not run | `// snappea-lint: allow mutation[:<kind>] -- reason` |

Advisory lints such as `shared-spec-helper` report a risk that needs review, not a
proven defect, so they are not reported by default. Rule-list JSON identifies
them with `"severity": "advisory"`. See [linting](linting.md) for each rule's limits.

`--strict` turns on what is off by default and fails on it: advisory lint rules, and
the mutants that change only a value (a swapped operator, a removed assignment, a
flipped boolean, a dropped clause, a queue policy). Use it for a model that guards a
critical design. While iterating, the default findings are the ones that most often
mark a rule with no spec.

The console prints no counts of mutants or lint findings: one finding is a gap, and a
total invites working the number down. JSON keeps the counts.

The source comment is the way to accept an intended finding: it names one rule, covers
one declaration or statement, and carries its reason into code review. To change what
fails for a single run, use `--warn <check>` or `--deny <check>` (repeatable; `all`
names every check). They apply in order, and the last one naming a check wins, so
`--warn all --deny mutation` warns on all but mutation. Every check fails by default;
`--deny mutation` (or `--deny all`, which names it too) also fails on mutants left
untested, such as those the time limit stopped, so use it for a final check:

```sh
snappea check --warn lint        # run coverage and mutation testing before addressing lints
snappea check --warn coverage    # explore while the test suite is still being built
snappea check --warn mutation    # list undetected mutants without failing
snappea check --deny mutation    # also fail on mutants left untested
snappea check --strict           # also run low-priority mutants and advisory lints
```

A warned finding is still printed, labelled `warning`, and the final line says
`with warnings: ...`; the JSON result counts them under `warnings`. Fix or suppress
warnings before relying on a passing result. The [playground](../web/README.md) warns on all three
unless "Strict checks" is ticked.

Workers run in parallel, one per available CPU core by default; `-j N` limits resource
use. Workers split exhaustive search between them, each taking its own part of the
schedules, and share the states already explored. The first bug, or every worker
completing its part, stops the run. `--seed` sets their starting seeds, but worker
timing can change which bug wins and how many schedules run. Bug schedules record the
choices and replay exactly, whatever the worker count.

Schedule counts depend on the order the search tries alternatives, which the seed
sets. Without `--seed` each run picks a new seed, so `all N schedules` differs between
runs of the same model; the number of distinct states it reached (`distinct_states` in
JSON) does not, for a given worker count. With `--seed` and `-j 1`, a search that ends
before its time limit repeats its counts exactly. A time limit, the shared budget and
several workers make counts depend on timing; under the shared budget, which test
cases run together also changes each one's share. Paste `distinct_states`, or pass
`--seed` and `-j 1`, when a document needs a count readers can reproduce.
`-v` shows progress and statistics and uses one worker; its
`verbose.trace.json` keeps the first 500 schedules.

While a check runs, `snappea check` shows how far it has got on stderr. On a terminal
that is a status line, redrawn in place and cleared when each test case ends:

```text
Checking tcBank (2/5): 12,400 schedules, 3.1s of 10s
```

In CI (`CI` set) the same line prints every 30 seconds, so the log shows the run is
alive. Otherwise, as when an agent or script captures the output, nothing extra is
printed, and with `-v` the schedule log replaces it. `--progress off` turns it off.
`--progress json` writes each update as one line of JSON on stderr, for a harness or
agent watching a long check:

```json
{"phase":"check","test_case":"tcBank","test":2,"tests":5,"schedules":12400,"schedule_limit":null,"bugs":0,"workers":8,"elapsed":3.1,"time_limit":10.0,"done":false}
```

Mutation testing reports `{"phase":"mutation","detected":3,"mutants":12,...}`. The
last update of each phase has `"done":true` and the counts the result reports. Progress
never estimates time left: the fraction shown is against `--timeout` or the schedule
limit. The [playground](../web/README.md) and the [Rust library](library.md) get the
same updates.

Each test case's files go to `PCheckerOutput/<test>/`, replacing the previous run's:
`bug.txt`, `bug.schedule`, `bug.trace.json`, `bug-<n>.txt` and `bug-<n>.schedule`
for [further failures](#several-failures-in-one-test-case) and, for
scenario monitors, `scenario_coverage.json`. A failure includes its report and a
`snappea replay` command. `-o DIR` selects another output folder.

The native CLI no longer accepts schedule counts, strategy selection, exhaustive
mode selection, step bounds, or feedback-tuning options. `snappea-compat` retains
upstream's CLI, defaults, step bounds, and seeded streams, including the original
feedback mutation behavior. Its schedules replay with `snappea replay`, given the
step options that `snappea-compat check` was run with.

Time tracking (`--latency <file>[:<profile>]`, `--timed`) checks timeouts and latency
budgets; see [design/time](../design/time/RetryBudget/README.md).

### Errors and output

`snappea check` type-checks the sources itself. Each error shows its location, the
source lines around it and a suggested fix:

```
error: got type: string, expected: int
  --> a.p:6:11
  |
4 |   start state Init {
5 |     entry {
6 |       x = "hello";
  |           ^^^^^^^
7 |     }
  |
  = help: give it a value of the expected type, convert it (`e to int`, `n to float`, or `v as T` for an `any` value), or change the declared type
```

`snappea-compat` prints them as `p compile` does. `snappea check` prints one line per test case with its coverage and, for a bug, its report and the
`snappea replay` command that reproduces it. Then it lists the code no test case ran:

```
$ snappea check
Checking Inventory: 2 test cases
ok    tcAtomicReserve (proved, 1.22s)
      Coverage: 4/4 states, 46/54 statements, 8/12 branches, 9/17 event handlers, 13/18 condition outcomes, 1/4 transition pairs
FAIL  tcCheckThenReserve (bug found after 1 schedule; 15098 searched, 4 workers, 1.03s)
      Assertion Failed: PSpec/inventory.p:27:7 reservation exceeds available stock
      also hot at this point (context; these specs have not failed): OrdersAnswered in 'Waiting'
      Replay: snappea replay PCheckerOutput/tcCheckThenReserve/bug.schedule
      Coverage: 4/4 states, 49/54 statements, 8/12 branches, 14/17 event handlers, 11/18 condition outcomes, 3/4 transition pairs (partial: stopped after the bugs)
Coverage of all test cases: 4/4 states, 55/55 statements, 11/12 branches, 17/17 event handlers, 16/18 condition outcomes, 4/4 transition pairs
Informational condition coverage (does not fail the check):
  PSrc/Inventory.p:32  Inventory.Serving, on eReserveReq: condition req.order in reservations never true
Not covered, suppressed:
  PSrc/Inventory.p:49  Inventory.Serving, on eReleaseReq: condition req.order in reservations never false (suppressed: clients release only successful reservations)
  PSrc/Inventory.p:49  Inventory.Serving, on eReleaseReq: if (req.order in reservations) never false (suppressed: clients release only successful reservations)
Coverage includes partial results from test cases stopped by their bugs.
Safety: test expectations failed.
Behavioral coverage contract: passed.
Code coverage (raw): 4/4 states, 55/55 statements, 11/12 branches, 17/17 event handlers, 16/18 condition outcomes, 4/4 transition pairs
Code coverage (required after exemptions): 41/41 statements, 6/6 branches, 9/9 event handlers
A clean required coverage gate with exemptions does not establish complete code or behavioral coverage.
Mutation testing skipped: a test case failed.
  help: tcCheckThenReserve found a bug. If it is a negative control that should fail, put `// snappea: expect-bug "<failure text>"` before it; mutation testing then runs with the passing test cases. Otherwise fix the bug first.
1 of 2 test cases failed in 2.26s, peak memory 77 MB. Output: PCheckerOutput/
```

A test case that finds a bug writes its files to `PCheckerOutput/<test>/`, replacing
the previous run's: `bug.txt` (the buggy schedule's log), `bug.schedule` and
`bug.trace.json`, and `bug-2.txt`, `bug-2.schedule`, ... for further distinct failures. Scenario monitors also write `scenario_coverage.json` there. A `bug.trace.json` keeps at most 2,000,000 vector-clock entries; past that, a `ClockLimit` entry says so and later entries have no `clock`, so a long schedule that keeps creating machines does not need memory that grows with the square of its length. `-v` adds
upstream's progress and statistics. It exits with 0 when no bug is found, 1 when one
is, and 2 on any other error. `snappea <command> --help` lists the options.

The output is the text above. With `--json` (or `--format json`, or
`SNAPPEA_FORMAT=json`) it is JSON: per test case its result, schedules, bug report and `replay`
command, coverage and driver limits (`driver`); then the coverage of all test cases
with every uncovered entry, and the mutation testing results under `mutation`. When a
test case failed, `mutation` is skipped and `mutation.unexpected_failures` names the test
cases without `expect-bug` that found a bug. The
top-level `summary` says first what happened: `status` is `tests_failed`,
`coverage_failed`, `mutation_failed` (undetected mutants),
`mutation_incomplete` (mutants not tested, with `--strict` or in `check mutation`), `search_incomplete`
or `passed`, with counts for each outcome. `summary.uncovered` lists up to five required
sites that never ran (`uncovered_more` counts the rest). `mutants_undetected` counts
the mutants no test case caught that fail the check. `mutants_not_tested` and `mutants_under_searched` count
mutants the time limit left without a first turn or without their full budget,
`mutants_unreached` mutants of code no passing test case ran (counted as untested only in `check mutation`: `snappea check` reports that code as coverage gaps),
and `mutants_failed_to_run` mutants the checker could not run; they change `status` only
under `--strict` (and in `check mutation`), where an untested mutant is not a
pass. `skipped`
lists checks a pass did not include (`--no-mutation`, `--warn coverage`), and `note`
says in a sentence what a pass did not cover and what to run next.
`--format text|json` or `--json` chooses, as does `SNAPPEA_FORMAT=text|json`, and
`--json-report FILE` also writes the JSON to `FILE`. Every `snappea` command takes
these options, before or after the command (for example, `snappea --json check`).
Argument errors, including unknown options and missing values, also produce a JSON
error result and write `--json-report` when requested. JSON keys retain insertion order.

### Expected bugs and boundary tests

Declare test intent on its own comment line directly before a `test` declaration:

```p
// snappea: expect-bug "stale version overwrote current value"
test tcBroken [main=BrokenDriver]: assert VersionSafety in { BrokenDriver, Store };

// snappea: boundary -- retry after the operation has already completed
test tcRetryAfterDone [main=RetryDriver]: assert VersionSafety in { RetryDriver, Store };
```

`expect-bug` requires a nonempty JSON-quoted string. The test passes only when its
first reported failure message contains that exact, case-sensitive substring.
Source paths, excerpts, and suggested fixes are excluded from matching. A different
failure, or no failure, fails the test. Parse/load errors remain errors. Parameterized
expansions inherit the declaration's intent. Choose a distinctive failure message;
a broad prefix can accept an unrelated defect. For liveness failures, name the hot
state after the obligation (for example, `TransferPending`) so its report identifies
what did not complete.

The report distinguishes an exhaustive run with no bug (the expected flaw is
unreachable in this model and its bounds) from an incomplete run that did not find
it. JSON uses `result: expected_bug` or `expectation_failed`, with
`expected_bug.outcome` equal to `matched`, `wrong_failure`, `unreachable`, or
`not_found`. The actual bug report and replay remain available. A failure on the
first schedule gets an advisory reminder to check whether the control exercises
the intended flaw; it still passes when the message matches.

To check whether a negative control consistently finds the same defect, use explicit
seeds:

```sh
snappea check 'tcBug*' --expect-bug-seeds 1,2,3 --workers 1 --timeout 10s
```

`--expect-bug-seeds` accepts 2–32 distinct unsigned 32-bit seeds. It repeats only
selected tests marked `expect-bug`; positive tests still run once using `--seed` as
usual. Every repeated run must match its declared failure. Each seed gets its own
`<out>/<test>/seed-<N>/` replay/artifact directory so later runs do not overwrite
earlier evidence. `--timeout` applies to each seed run; without it, all runs share
the existing suite budget. Test-case counts include repeated runs, and each repeated
JSON test case carries `seed`. Use `--workers 1` to isolate seed effects; parallel
workers can change which failure is found first.

`expected_bug_seed_checks` groups the results by test case. `consistent` means all
requested seeds matched and reported the same captured identity; `different_failures`
is an advisory warning to inspect each seed's replay and split or tighten the control.
A broad matching-message prefix can still accept distinct defects. `incomplete` means
a seed did not match, found no bug, or produced a failure without a captured identity,
unless differing captured identities already establish `different_failures`. The
`all_matched` field and each run retain any unmatched outcomes in either case.
An unmatched run still fails the check; differing matching identities alone do not.
Consistency across selected seeds is evidence, not a guarantee for every schedule.

Each actual bug now exposes `bug.identity` when available: failure kind, machine/spec
type, state, and source file/line/column. Assertion, null-send, runtime-exception, and liveness
identities are captured at execution time; formatted message values, machine instance
numbers, source excerpts, and hints do not define identity. Failures without a captured
site (for example a deadlock involving several machines) report a null identity rather
than claiming to be the same defect. These comparisons do not add location/spec
matching syntax or counterfactual fault replay.

A matching expected-bug run contributes driver coverage. Its design/spec coverage
is reported separately in `expected_bug_design_coverage`; it cannot fill coverage
gaps in passing positive tests. Shared helpers used by a positive design are also
excluded from the negative driver's contribution. `expected_bug_driver_coverage`
reports the contributing scope, raw gaps and whether it was included. Driver code
used only by selected expected-bug tests is report-only: the expected failure may
stop it before a late reply or completion handler runs. Aggregate JSON exposes
those counts and gaps in `coverage.expected_bug_driver_only`, with `required: false`;
the console lists them separately. The ordinary raw totals still include this
matched negative-driver evidence. `coverage.required` and `uncovered_required`
include only components used by selected positive tests, so shared drivers and
helpers remain subject to the coverage gate. Meaningful negative-driver work must
still be modeled: on schedules that do not expose its flaw, a negative control
should complete normally rather than fail for an unrelated reason.

The per-test `coverage` field remains the raw coverage of that execution. Negative controls cannot satisfy
required scenario coverage for positive tests, and they never detect mutants:
mutation testing uses passing positive tests only.

`no-progress-spec` and `unplanned-driver-stage` apply to selected positive tests;
expected failures may deliberately be safety-only. Other lint rules still apply.
Selecting one test no longer runs these test-dependent rules for unselected tests;
standalone `check lint` checks the whole project with its declared intents.

`boundary -- reason` requires a nonempty reason and suppresses only the
low-diversity note ("checks little more than one run"). It does not change search,
coverage requirements, lint gates, mutation testing, or failures. Both directives
can precede the same test. Ordinary comments such as `// expect-bug: ...` are not
Snappea directives.

### Bug reports

A bug's report says what failed. `snappea-compat` prints upstream's text instead.

* An assertion: `Assertion Failed: <file:line:col> <message>`. `format`, `print`, assertion
  messages and the payloads in `bug.txt` show enum values by name (`Done`, not `2`).
* A runtime error, such as reading a missing map key, an index out of range, or sending
  to a null target: what went wrong in P terms, the machine and state, the source with
  the failing expression underlined, and a fix:

  ```
  error: map 'carts' has no key 1 (in Store(2), state 'Open')
    --> PSrc/Store.p:25:9
     |
  25 |   total = carts[cart] + 1;
     |           ^^^^^^^^^^^
     |
     = help: test `cart in carts` first, or add the key before reading it
  ```

* A liveness bug: the spec still in a hot state when the execution ended, then its
  fields, which show what it was still waiting for:

  ```
  Lifecycle detected liveness bug in hot state 'Running' at the end of program execution.
  Lifecycle's fields: open = {3}, closed = 0
  ```

* A deadlock: the machines waiting to receive, and each spec in a hot state with its
  fields. Match tests on the spec rather than on machine ids, which depend on creation
  order:

  ```
  Deadlock detected. RacyConsumer(3) is waiting to receive an event, but no other controlled
  tasks are enabled, while spec TakeBlocksOnlyWhenEmpty is in hot state 'ItemsOutstanding'
  (wants = {1: 1}, queued = [10], sleeping = {1}, outstanding = 1).
  ```

The JSON result has the same text in each failed test case's `bug.report`.

After a liveness bug or a deadlock, `snappea check` and `snappea replay` also list the
events the failing spec saw since it was last in a cold state, in order, then the last
event any machine took and how the run ended. For a deadlock, the spec is the first hot
one. Repeats in a row collapse to one line with a count. The first line is kept and the
latest ones are shown, so a finite retry budget running out appears in order. The list
gives the order of events, not a cause:

```
Answered detected liveness bug in hot state 'Waiting' at the end of program execution.
Events spec Answered saw since it was last in a cold state (event order only, not a cause):
  Client(1): eReq with payload (1) in 'Idle'
  -> hot state 'Waiting'
  Client(1): eReq with payload (2) in 'Waiting'
  Client(1): eReq with payload (3) in 'Waiting'
  last event any machine took: Server(2) took eReq with payload (3) in 'S'
  then no machine had work left; Answered is still in 'Waiting'
```

The JSON has the same lines in `bug.event_order` (and in each `more_bugs` entry, and in
`snappea replay --json`). The full log stays in `bug.txt` and `snappea replay -v`.

### Several failures in one test case

A test case often checks several specs. By default `snappea check` reports up to three
distinct failures per test case, so the first does not hide the others. Two additions
do this, both only in `snappea check` (`snappea-compat` keeps upstream's output):

* **Other hot specs at the failure.** When a bug is found, every other spec in a hot
  state at that moment is listed after the report, from the same execution at no
  extra search cost. After a liveness failure at the end of the run, or a repeating
  cycle that keeps several specs hot, those specs fail too:

  ```
  Reservations detected liveness bug in hot state 'Owing' at the end of program execution.
  also hot at this point: Drain in 'Draining'
  ```

  After an assertion or runtime error, a hot spec is only context: the execution
  stopped before it could cool down, so it has not failed:

  ```
  Assertion Failed: two.p:13:43 reservation too big
  also hot at this point (context; these specs have not failed): Reservations in 'Owing'
  ```

  After a potential liveness bug (a spec hot for too long in a fair schedule), another
  spec hot as long is listed as failing, the rest as context. A deadlock's report
  already names every hot spec, so no line is added; the JSON still lists them.

* **Further failures.** After the first bug the search goes on, looking for failures
  with a different signature, until it has `--max-bugs` of them (default 3). The
  signature of a liveness failure is its spec and hot state; of an assertion, its
  source location (`file:line:col`); of any other error, its kind and location (or,
  without one, such as a deadlock, the kind and the machine and state it stopped in).
  The same assertion failing with other values is the same failure. The first failure
  is reported in full as before (`bug.txt`, `bug.schedule`, `bug.trace.json`); each
  further one gets a line with its report's first line and its own replay command, and
  `bug-<n>.txt` and `bug-<n>.schedule`:

  ```
  FAIL  tcBoth (bug found after 1 schedule; 24 searched, 4 workers, 1.01s)
        Assertion Failed: two.p:13:43 reservation too big
        also hot at this point (context; these specs have not failed): Reservations in 'Owing'
        Replay: snappea replay PCheckerOutput/tcBoth/bug.schedule two.p
        1 more distinct failure in this test case:
        - Reservations detected liveness bug in hot state 'Owing' at the end of program execution.
          Replay: snappea replay PCheckerOutput/tcBoth/bug-2.schedule two.p
  ```

  The FAIL line then counts the schedules to the first bug and, after `searched`, all
  schedules explored.

How long the search goes on after the first bug: for as long as finding the first bug
took, at least one second, and never past the test case's time limit (`--timeout`, or
its share of the 10-second budget, which still stops early once coverage stops
growing). It stops at once when `--max-bugs` failures are found or the search is
complete. A test case that found a bug fails even when the search for more runs out of
time. So more failures may exist than are reported: a test case reports fewer than
`--max-bugs` failures when the time ran out first, not because there are no others.
Separate the specs into their own test cases, or fix the reported failures and check
again, to be sure.

`--max-bugs 1` stops each test case at its first bug, as earlier versions did; the hot
specs are still listed. Expected-bug tests (`// snappea: expect-bug`, also with
`--expect-bug-seeds`) always stop at their first bug: the test passes or fails on that
bug, and searching on would only spend time the other test cases share. Mutation
testing also stops each mutant's run at its first failure.

In JSON, `bug` describes the first failure as before, and adds `bug.also_hot`: the other
hot specs, each `{spec, state, kind}` where `kind` is `liveness` (it fails in the same
execution) or `hot` (context only). With `--max-bugs` above 1, each failed test case has
`more_bugs`, an array (possibly empty) of the further failures, each with `report`,
`identity`, `also_hot`, `schedule`, `trace` and `replay`.

## Coverage

The [coverage guide](https://snappea.dev/docs/coverage.html) explains the types of
coverage and how to use the gaps. In addition to statements, branches and handlers,
checks measure atomic condition outcomes in `if`/`while` decisions and consecutive
state-transition pairs on a single implementation-machine instance (not spec monitors).
Text output lists required gaps first, then informational condition gaps. Missing
transition pairs are summarized in one line; use `-v` for details or `--json` for
the complete list. These informational gaps do not fail the coverage gate. Structural transition pairs may be
unreachable because of guards or data constraints. Loaded components outside the
selected tests are listed separately, excluded from totals.

JSON adds `conditions`, `transition_pairs`, and `excluded_components` under the
suite's `coverage`; each test and observed spec has the first two counts as well.

Coverage counts what the explored schedules ran, in the machines and monitors each test
case includes: statements, both outcomes of each `if`, and the `do` and `goto` event
handlers of each state. Code that starts with `assert false` must never run, so it is
not counted, nor are functions only assertion messages call (such as a helper that names
a value for a message), which run only when an assertion fails. A bug stops a test case early, so its coverage is marked partial in
the console and with `coverage.partial: true` in JSON. The combined total includes
these results and is also marked partial when any test case finds a bug.

Scenario monitors (`scenario` declarations) appear in the console as a unified summary,
including scenarios that were never satisfied:

```text
Unified scenario coverage across 1 test case:
  1/2 scenarios covered in >=1 test case; 1 coverage gap.
  [covered] ConflictThenRetry: covered in 1/1 test cases (tcTwoClients); 53 total triggers, 6 satisfying timelines (summed per test case)
  [  GAP  ] RefusedTwice: never covered in any of 1 test case; best progress anywhere 2/3 states
```

- **total triggers**: explored schedules that satisfied the scenario (entered a `cold`
  state other than its start), summed over the test cases.
- **satisfying timelines**: distinct timelines among those schedules, summed over the
  test cases. A timeline abstracts a schedule by the order in which each machine received
  its events, so schedules that differ only in unrelated
  interleavings count once.
- **best progress anywhere N/M states**: the most distinct states of the scenario that
  one schedule entered, out of its M states.

Scenarios watch every test case without being selected with `assert ... in`, so they
are not listed as outside the selected tests. In `snappea check` a scenario ignores an
observed event its state does not handle; `snappea-compat` fails as upstream P does.
A scenario no selected test case satisfies is a required coverage gap: it is listed
under `Not covered`, counted in `summary.coverage_gaps` (and `summary.scenario_gaps`),
and fails the check. Accept an intended one with
`// snappea-lint: allow coverage -- reason` before the scenario. `snappea guide
scenario-monitors` shows how to write them.

JSON includes the scenario artifacts under `scenarios`
for the suite and for each test case with scenarios. The same artifacts are still
written to `scenario_coverage.json` for merging across runs.
Each covered scenario also includes `satisfyingExecution`: the shortest observed
history through its first acceptance, with `observedEvents`, `events`,
`acceptingState`, and `truncated`. Event lines identify the actor, payload, scenario
state, and scenario handler/state location. This is the scenario's observed history,
not a full replay or a globally shortest execution. At most 128 events and 1024
characters per event are retained; truncation is explicit. `-v` prints the evidence
with its test case. Older artifacts without evidence still load. See `snappea guide
scenario-monitors` for checking that the history distinguishes the intended race.

### Behavioral coverage contract

Native `snappea check` reports safety, behavioral coverage, raw structural
coverage, required structural coverage after exemptions, and broad exemptions
separately. JSON exposes `summary.safety`, `behavioral_coverage`, `coverage`, and
`coverage_exemptions`. Compatibility output and artifact schemas are unchanged.

A named scenario is required by default. A scoped `allow coverage -- reason`
on its declaration makes it optional; it remains visible in the contract.
Keep required evaluation observers in grader-owned source files passed alongside
the model, independent of candidate-authored monitors. Review their event history
and state transitions: author-written scenarios can be weak. No tooling can
validate a natural-language exemption reason or discover every meaningful race.

An obligation is reached if any selected positive test witnesses it. Expected-bug
tests do not satisfy obligations. Otherwise it is `not_reached` only when all
selected positive searches completed without unexpected failures, and
`unresolved` when any search is incomplete. Neither is a safety counterexample
or proof of unreachability outside the selected bounded workload.
Required missing and unresolved obligations fail the coverage gate (exit 1);
`--warn coverage` reports them without failing that gate. Optional obligations
do not fail it. Safety and mutation gates still apply independently.

Progress counts are observer-defined states visited in one schedule, not an
inferred semantic explanation or a percentage of completion. Witness test names
refer to the unchanged per-test scenario artifacts and their accepting event
histories; these histories are not full replay schedules.

Machine-wide exemptions print their declaration location, reason, and counts by
kind of raw uncovered point, including children collapsed in compact gap output.
JSON retains these counts even when zero. Prefer handler or branch scopes for
impossible routes and defensive guards. A passing required gate with exemptions
does not imply full branch coverage.

The default gate checks aggregate coverage across all selected test cases. It requires
all executable statements (including ordinary assertions), event handlers, and both
outcomes of each `if` branch. Condition-expression outcomes and consecutive transition
pairs remain advisory, as do monitor states (a spec or scenario state no schedule
entered is listed, but its handlers are what the gate counts). `assert false` paths keep their existing exclusion because they
must never run. Components outside the selected tests do not enter the totals. To accept
an intentional gap, place `// snappea-lint: allow coverage -- reason` before its
statement, handler, function, or machine; coverage suppressions need a reason and are
validated with the other scoped lint directives. A suppression before an `if` or `while`
also covers its condition outcomes. They remain in the raw coverage totals,
while `coverage.required` in JSON shows post-suppression counts.

Suppressed sites that never ran are listed under their own heading, each with its
reason, not as plain uncovered code:

```text
Not covered, suppressed:
  PTst/Tests.p:129  SwapHolder.Forwarding, on eLoadTop: never handled (suppressed: used only by tcBugPointerOnlyCas)
```

In JSON they are under `coverage.uncovered_suppressed`; `coverage.uncovered` holds the rest.

The list after the test cases names, for each piece of code that never ran, the
outermost one: a handler that was never triggered rather than each of its statements.
It shows the first 20 entries; the JSON result has them all.

Code that never runs is code the model was not checked on. Usually a test case is
missing (no test sends the event, or none reaches the state), or a test driver never
chooses the value that takes the branch; sometimes the code cannot run, which is worth
knowing too. Uncovered code in a spec monitor means the property it checks was never
exercised.

## Mutation testing

Coverage shows what ran; it does not show whether anything checked it. When every test
case passes, `snappea check` runs them again against mutants: copies of the model with
one small change. A mutant that every test case still passes marks code whose effect no
spec or assertion depends on:

```
$ snappea check
...
Mutation testing (1.8s)
error[undetected-mutant]: PSrc/Inventory.p:35: Inventory.Serving, on eReserveReq: the test cases still pass with this change: removed `send req.client, eReserveResp, ...`
  help: 'OrdersAnswered' observes eReserveResp but passes without it here: make a spec expect eReserveResp at this point (after the event that leads to it), or add one that does
error[undetected-mutant]: PSrc/Inventory.p:49: Inventory.Serving, on eReleaseReq: the test cases still pass with this change: removed the whole `if (req.order in reservations)` (and more undetected inside it:)
      PSrc/Inventory.p:53  removed `announce eReleased, (order = req.order, units = units);`
  help: no test case notices this code removed: add a spec or assertion on its effect
  help: a model with each change above passes every test case. Unless the changed model would still be correct in the real system, a check is missing: add it. Suppress one only with that argument: `// snappea-lint: allow mutation -- <why the changed behavior is still correct>`
  help: `allow mutation` covers only the statement after it; `allow mutation-nested` also covers the code inside it
No bugs found in 2.1s, but mutation testing failed: ...
```

By default only the mutants a spec or another machine could see are run: a removed
`send` or `announce`, an emptied body, a removed `if`, `while` or `foreach`, and an `if`
condition replaced by a constant. Each undetected one fails the check, and its help
names what would detect it; for a removed `send` or `announce` it names the specs that
observe the event. A body or branch that only updates variables counts as a value-level
change, like a removed assignment. `--strict` also runs the value-level mutants in the table below.
Mutation testing is skipped when only some test cases are selected, since a test case
left out may be the one that detects a mutant; `snappea check mutation TEST` runs it
on a selection.

With `--strict` the list also shows changes such as:

```
error[undetected-mutant]: PSrc/Inventory.p:24: Inventory.Init entry: the test cases still pass with this change: removed `stock = units;`
error[undetected-mutant]: PSrc/Inventory.p:32: Inventory.Serving, on eReserveReq: the test cases still pass with this change: `req.units <= stock` → `req.units < stock`
```

Here the specs catch overselling and an order that never gets an answer, but nothing
else: an inventory that starts with no stock, refuses an order that fits exactly,
reports a refusal as a success, or loses stock on release passes every test case. Each
line is a choice: add a spec or an assertion that the change would break (an assertion
that a refusal is justified, or that an order's answer matches the reservation), add a
test case that drives the code into the situation, or decide the code does not matter.

A mutant changes one place in the code of the machines under test:

| Mutation | Example |
| --- | --- |
| `remove-statement` | removes an assignment, collection update, `send`, `raise`, `announce`, `goto`, `new` or function call, or a whole `if`, `while` or `foreach` |
| `empty-body` | removes every statement of a function or handler body but its `return`s |
| `condition-true`, `condition-false` | replaces an `if` condition by `true` or `false` |
| `swap-operator` | `<` and `<=`, `>` and `>=`, `==` and `!=`, `+` and `-`, `&&` and `\|\|` |
| `drop-conjunct` | `a && b` becomes `a` or `b`, in separate mutants |
| `drop-disjunct` | `a \|\| b` becomes `a` or `b`, in separate mutants |
| `change-field` | sends `v + 1` (an `int`) or `!v` (a `bool`) in a payload field no selected spec reads; see below |
| `remove-defer` | removes one event from a state's `defer` declaration |
| `defer-to-ignore` | discards one deferred event instead of retaining it for a later state |
| `remove-ignore` | removes one event from a state's `ignore` declaration |
| `remove-not` | `!e` becomes `e` |
| `flip-boolean` | `true` becomes `false` and back |

`change-field` mutants exist only for the fields the
[`unused-payload-field`](linting.md#rules) lint reports, and only when the field's value is
written in a named-tuple literal in a `send` or `announce` of a machine under test. Rather
than guess whether a field matters, mutation testing sends a wrong value. When a test case
fails on it (a driver's assertion, or a spec that reads the field in another test), the
field is checked and nothing is reported. When none does, the mutant is undetected, and
its help names the spec handler that could check the field. Such a lint finding does not
fail the lint step of `snappea check`; it fails as an undetected mutant instead. With
`--no-mutation`, `snappea check lint`, or a field no mutant can change, it stays a lint
finding.

Queue-policy mutants run only when a passing test examined that policy for an
actual pending event (or matched it while handling a raised event). Merely entering
the state is not enough. An unhandled-event failure detects a removed policy;
a progress spec can detect a deferred request silently lost by `defer-to-ignore`.
Declarations listing several events produce separate mutants for each event.
These policies do not add required code-coverage points. Mutation suppressions
apply directly before `defer` or `ignore`, for example
`// snappea-lint: allow mutation:remove-ignore -- reason`.

Global functions declared under `PTst/` are test scaffolding and are not mutated,
even when design code calls them. Production helpers they call outside `PTst/`
remain eligible for mutation. Directory matching is case-insensitive.

Spec monitors and the [drivers](#driver-limits) are the tests, so they are not mutated,
and neither are assertions, `print` or format strings. Conditions on a choice (`$`,
`$$`, `choose`) are not forced, swapped or negated: the checker already explores every
choice, so that only relabels the branches. Only code a passing test case ran
is mutated (coverage lists the rest), and an `if` is forced only to the outcome a test
case did not take: forcing a condition that was always true changes nothing.

For untimed tests, mutation checking starts with up to four seeded random schedules
per eligible function mutation. Each worker runs the original model first, then compiles
the changed function and resumes from a checkpoint taken before that function was
entered. A seed that failed on the original model is discarded. A seed that never
reached the function needs no mutant run. These checkpoints live in memory for the
first pass. JSON reports its elapsed time as `first_pass_seconds`, executed mutant schedules
as `first_pass_schedules`, and
mutants caught in this pass as `first_pass_detections`.

Survivors proceed to adaptive search with their usual schedule budgets. Queue-policy
mutations, timed models, and tests whose original exhaustive search finished within
ten schedules start directly with adaptive search.
Each mutant runs only the test cases that ran the changed code, in turns, smallest
first: the test cases whose unchanged search was complete in the fewest schedules, then
the rest. First every mutant gets a turn of 10 schedules on each of its test cases:
most mutants a test case detects at all, it detects within a few schedules, so short
first turns find the test case that detects them sooner. A test case whose unchanged
search was complete in at most 1000 schedules instead gets one turn of up to 1000,
enough for the mutant's search to complete too, so its verdict there is exact. Then the
undetected ones get more turns, round robin over their test cases, each three times
longer than the last on that test case (at most 100 schedules), up to a budget per test
case learned from the first turns: 3 times the schedules that 95% of the detected
mutants needed, at least 100 and at most 1000 (1000 when fewer than 20 were detected).
Each test case gets the whole budget, so a large test case does not starve a small one
that would detect the mutant. When a turn's exhaustive search closed a cycle while a
liveness monitor was hot without settling whether a fair cycle can repeat forever, the
mutant's later turns on that test case run fair schedules, which check hot monitors'
temperature, so a mutant that loops without progress is found in a short turn. JSON gives it as `schedules_per_mutant`. `snappea check
mutation` then keeps giving undetected mutants turns, up to 1000 schedules per test
case, until its time limit: a deeper search for a CI gate, where `snappea check` stops
at the budget. When every undetected mutant's search was incomplete, JSON has
`deeper_search_may_detect: true`.

Removing a whole `if`, `while`, `foreach` or body is a *coarse* mutant: the other
mutants inside it change part of what it removes. A mutant inside one gets its first
turns with the others, but the rest of its budget only after every mutant outside an
undetected coarse mutant had its own. When no test case detects the coarse mutant, no
test case notices that code removed at all, which is the gap to close first, so the
undetected mutants inside it are listed with it: the console shows
`removed the whole body (3 statements) (and more undetected inside it:)` with each
one on its own line under it, and JSON lists them under the coarse mutant's
`undetected_inside`, each with its `file` and `line`. A mutant that only re-assigns the
value already there fails the check only with `--strict`. Given the time, every mutant
gets its full budget; when the time limit stops the run, what it cut first is the
confirmation of mutants inside a gap already found. The
seed is fixed, so a mutant gets the same verdict on every run and machine. A mutant can survive
because no test case reached the failing schedule within its schedules;
`search_complete: true` in JSON means every one of its test cases explored all of its
schedules, so no test case can detect it as written. Some mutants cannot be detected by
any test: `x < n` and `x <= n` behave the same if `x` never equals `n`.

Undetected mutants that stop the same behavior are listed together. A behavior is a
machine entering a state or handling an event in a state. After the search,
`snappea check` runs each failing survivor briefly with coverage on, next to the
unchanged model on the same seeds. When several survivors never do something that the
unchanged model always does, they form a group, such as removing a read request,
dropping the page fetch and emptying the reply handler, which all stop
`Reader entered 'Done'`. The group shows under one representative, the member that
stops the fewest behaviors:

```
error[undetected-mutant]: tree.p:27: Reader.Reading, on ePage: the test cases still pass with this change: removed the whole body (2 statements)
  note: 4 more undetected changes stop the same behavior, which the unchanged model's schedules of tcRead show and theirs never do: Reader entered 'Done'
      tree.p:11  Store.Serving, on eRead: removed `send r, eReadResp, 1;`
      ...
  help: one check may cover the group: make a spec or test case require that Reader entered 'Done'
```

The evidence is sampled schedules, not proof. A survivor that stops nothing, or
nothing another survivor stops, is listed on its own. Grouping is skipped when the
time limit was reached, since under-searched mutants are not survivors.

Forcing an `if` into an empty branch and removing that `if` produce the same mutant
program. Both source changes remain visible. When both request the same search, the
runner can use the completed turn for either.

Completed turns are shared in memory for the duration of the check. JSON reports
the number reused as `reused_turns`.

During an untimed mutation turn, the checker can take up to three in-memory snapshots
at scheduling boundaries in the first execution. When depth-first search chooses a
different continuation, the checker restores the deepest snapshot whose preceding
machine and data choices all match. Each snapshot belongs to the same mutant, test
case and turn. The scheduler still charges the shared decisions to its work budget.

A reached `announce` of a constant event is reported as an undetected mutation with
zero schedules if no monitor in the selected suite observes the event and the payload
only reads values or constructs tuples. Attached scenarios count as observers.
JSON identifies the event in `unobserved_announcement`.

Some changes do nothing in most states, so a mutant runs only the test cases where it
would change a value. While the test cases check the unchanged model, they record, for
each such mutant, whether its change would have changed a value: for `<`, `<=`, `>` and
`>=`, whether the operands were ever equal; for `+` and `-`, whether the right operand
was ever nonzero; for a removed assignment, whether it ever stored a value other than
the one already there (unless computing the value or where it goes has an effect: a
`new`, a choice, or a call to a foreign function or to a function that sends, raises,
announces, changes state, creates a machine, writes a field or makes a choice; removing
that removes the effect, so the mutant always runs); for a removed `+=` or `-=` on a set or map, whether the element
was ever missing or present. Dropping a pure clause from a condition uses the existing
condition probes when available. A conjunct must evaluate to false or a disjunct to
true for dropping it to change the outcome. A mutant whose change never would is not run: it is
undetected, with 0 schedules, and the console says why, for example
`` `c > 5` → `c >= 5` (never changes a value in the test cases: the operands are never
equal) ``. In JSON it has `changes_a_value: false`. Like coverage, this covers the
schedules the test cases explored, not every schedule: add a scenario that reaches
such a state, and the mutant runs. On Raft, about one surviving mutant in ten never
changes a value.

A mutant whose change only writes a variable no check depends on (the
[`unchecked-state`](linting.md#unchecked-state-and-events) analysis: no assertion,
condition, spec or sent event reads it, directly or through other variables) is not
run either: no test case can notice it. The console says `(only writes 'log', which no
check depends on: see the unchecked-state lint)` and JSON names the variable as
`unchecked_variable`. Only changes inside a plain assignment, append or map write whose
values involve no call, `new`, choice or operation that can fail are skipped.

Some mutants no test case can detect, as the code shows. They are not run, and JSON
lists them under `mutation.equivalent`
with a `reason`:

- removing an `if` with an empty branch (or no `else`) whose condition is a bare `$` or
  `choose()` (or its negation): the checker already explores the run that skips the
  branch, as in fault injection like `if ($) { return; }`;
- removing the only statement of such an `if`'s non-empty branch, as `send` in
  `if ($) { send c, eResp; }`: the same program as removing the whole `if`;
- swapping `>` and `>=` (or `<` and `<=`) in a guard whose branch only assigns one
  compared value to the other, `if (a > b) { b = a; }`: at equality it assigns the value
  already there;
- swapping `+` and `-` in the one increment `f = f + 1` of an `int` field whose values
  are only copied (into variables, named tuple fields, parameters and event payloads),
  compared with `==` or `!=` against each other or 0, and reset to 0: a version, tag or
  epoch. Counting down gives values as new as counting up.

One more kind runs, and if no test case detects it, it is reported as likely equivalent
instead of undetected (`Likely equivalent, not counted as undetected` in the console,
`mutation.likely_equivalent` in JSON), so `--deny mutation` does not fail on it. This is
a heuristic, so it is narrow, and each one comes with the exact suppression comment that
accepts it and where to put it (`suppression` and `accept` in JSON):

```
Likely equivalent, not counted as undetected (a heuristic: review each one):
  crash.p:10  Server.S, on eCrash: removed the whole body (2 statements) (fault model: ...)
      if you agree, add this line directly before line 10: `// snappea-lint: allow mutation:empty-body -- ignoring 'eCrash' is the same as it never being sent`
```

Add the line if the handler doing nothing really is the same as the event never
arriving; if its effect matters when the event does arrive, add an assertion or spec
that checks it instead. The rule: the mutant empties a `do` handler, removes its one
statement, or empties a function that is only ever the one statement of such handlers;
the function runs nowhere else; and every event the handler handles is optional in every
test case that ran the mutant. An event is optional in a test case when every `send` of
it in the test case's machines is the only statement of one branch of an `if` on a bare
`$` or `choose()` whose other branch is empty, such as a crash injected with
`if ($) { send server, eCrash; }`; no spec observes it; and no machine of the test case
sends an event computed at run time. A handler that does nothing is then the history
where the fault never happened. An event sent in both branches
(`if ($) { send s, eWrite, 1; } else { send s, eWrite, 2; }`), next to other statements
in its branch, by a `raise`, or unconditionally anywhere in the test case is always
delivered, so its handler's mutants are reported as undetected.

When an undetected mutant changes code under a `$` or `choose()` condition, the console
adds a hint: code like that is often fault injection in a machine that stands in for the
environment, which should be marked `// snappea: driver` so it is not mutated. `snappea
guide faults` has recipes for timers, crashes and lossy networks as drivers.

A mutant that keeps the model from finishing is stopped early. Before the mutants run,
each test case runs 100 schedules of the unchanged model. When at most 40% of those
reach the step bound and a mutant's do far more often, the mutant stops and counts as
detected by the step bound: at least 90% of at least 10 schedules, or sooner, its first
schedules all at the bound, as many in a row as the unchanged model would reach less
than 1% of the time (2 when it never does). Such a change, like an increment
turned into a decrement in a retry loop, breaks the model too badly to be a useful
finding, and running it out costs more than every other mutant. The console adds one
line, `3 of them because nearly every schedule ran to the step bound: the change made
the model loop without finishing.`, and JSON has the count as `detected_by_step_bound`.
A liveness spec (a hot state the loop never leaves) reports such a loop as a bug
instead, often on the first schedule that closes the loop. A model whose schedules mostly reach the
bound anyway, such as a server that never stops, has none. Those 100 schedules also set
each test case's step bound for its mutants: 10 times the longest of them that ended,
with the liveness threshold scaled to match, when the unchanged model still passes with
them. A mutant that loops then stops at that
bound in milliseconds instead of running to the full bound. The same 100 schedules
bound what a mutant's schedule may do in other ways, each at 10 times the most the
unchanged model did: the work of one step (a `while` whose counter no longer moves),
the machines created (a loop of `new` that never ends) and the events queued for one
machine (a loop of `send` that never ends). A mutant past one of them fails, so a test
case detects it, in milliseconds rather than the seconds or minutes each of its
schedules would take as the machines or events pile up.

`snappea check mutation [SOURCE...] [TEST...]` runs mutation testing alone: it runs
the test cases, then the mutants, and reports neither coverage nor scenarios. It has a
5 minute time limit by default and exits with 1 when a mutant goes undetected, when a
mutant was not tested, or when a test case fails, so CI can require every mutant to be
detected or suppressed. It prints `Every mutant was detected` only when every mutant
was tested. A mutant is not tested when the time limit came before its first turn or
stopped it short of its budget, when the checker could not run it, or when it is in
code no passing test case ran:

```
Not tested: 4 mutants in code no passing test case ran, so no test case can detect them:
  h.p:9  Server.S, on eReset (4 mutants)
Mutation testing incomplete in 0.04s: 4 mutants in code no passing test case ran.
```

Add a test case that runs that code, or mark code that need not run with
`allow coverage` and a reason; its mutants are then not counted. `--warn mutation`
reports untested and undetected mutants without failing. A test case named `lint` or
`mutation` is selected with a glob (`snappea check 'mutation*'`).

In `snappea check`, mutation testing stops at its time limit, 30 seconds by default
(`--mutation-timeout 2m` changes it, `--no-mutation` skips it). Because the schedules
go round robin, a run the time limit stops has given every mutant about the same share:
on a large model, each may get only its first turns. A mutant no test case has detected
yet, but that the time limit stopped before its budget on a test case whose search was
incomplete, has no verdict: it is listed under `Not fully tested` with its schedules
(`(only 10 schedules)`) and in JSON under `mutation.under_searched`, not as undetected.
The fix is a higher `--mutation-timeout`, not an assertion. When the time limit stops
the first turns, the budget is still the one the run would have used (JSON
`schedules_per_mutant`). Before the mutants, mutation testing searches each test case
without a change for up to 1,000 schedules, within a twentieth of the time limit: a
test case whose search completes there gets each mutant's search to completion too. A
search of the unchanged model that stopped before it completed is listed in
`mutation.unchanged_search_cuts`, each with its `test_case`, `search` (`first` and
`capped`: the 100-schedule searches, which a turn that ends incomplete does not cut;
`exact`: the 1,000-schedule one), `reason` (`time_limit`: the time limit; `time_share`:
the twentieth of it, for `exact` only; `schedule_budget`: the 1,000 schedules ran;
`bug`: a bug with the step bounds mutation testing learned, which it then does not use),
`timed` (a time limit stopped it, so the result depends on the host), `schedules` (how
many ran; on a time cut the last may be partial) and `schedule_budget`. Give a search a
time limit stopped more time for verdicts that do not depend on the host, or use
`--schedules` (see
[Same result on every host](#same-result-on-every-host)), with which that search gets
the whole time limit, and a cut there is an outer bound reached. In `snappea check`, code no passing test case ran is a coverage
gap, so its mutants are listed but change nothing. A mutant the checker cannot run
(a snappea bug) is listed with its error under `mutation.failed_to_run`; it is neither
detected nor undetected. Mutation testing is skipped when a test case fails: fix the bug
first. Undetected mutants fail the check (exit 1) unless `--warn mutation` is given;
untested ones fail only `--deny mutation`, `snappea check mutation` and `--strict`. The JSON result has every undetected mutant under `mutation.undetected`, with
its `file`, `line`, `context`, `mutation`, `change`, `test_cases`, `schedules`,
`search_complete`, `changes_a_value`, `unchecked_variable`, `group` (an index into
`survivor_groups`, or null) and, for a coarse mutant, the undetected mutants inside it
(`undetected_inside`); `undetected_inside_undetected` counts those. `survivor_groups`
lists each group's `missing` behaviors, `test_cases` and `members` (the representative
first). `unreached` counts
the mutants of code no passing test case ran and `unreached_code` lists where they are;
`complete` is false when a mutant of the code that ran has no verdict.

### Suppressing a mutant

A suppression applies only to mutations directly on the following statement or
declaration. Mutations in nested statements remain active. Before a statement, it
covers the mutants of that statement (removing it, forcing its condition, changing its
expressions), not those of the statements inside it. Before a function or handler, it
covers only the mutants of the declaration itself: `empty-body`, which removes the
whole body. Before a machine or state, it covers no function code. Opt into a nested
scope with `allow mutation-nested:<kind>` (or blanket `mutation-nested`), and give a
reason.

A suppression that matches no mutant is reported in every run, with what to write
instead:

```
warning: m.p:6: `allow mutation` matches no mutant of the selected test cases
  help: did you mean `allow mutation-nested`? ...
```

Use `--list-suppressions` to inspect every suppressed mutant and stale directive;
JSON includes `suppressed_details` and `stale_suppressions` (each with a `help`)
alongside the count.

A suppressed `remove-statement` on `goto` also produces a
`suppressed-state-transition` advisory when a possible source state and the target
state declare different handlers. It names an event, both states, and their handling
policies or functions. The analysis follows helper calls and receive cases; these
are possible source states, not a claim that the current tests exercised each one.
Exercise the named event before and after the transition when reviewing the
suppression. Different handlers do not prove different behavior, and no advisory
does not prove equivalence (entry actions and field values can also matter).

These advisories appear in ordinary mutation text output and JSON
`mutation.suppression_advisories`, with a count in `warnings.mutation_suppressions`.
They never fail a check, including with `--deny mutation`, and do not change which
mutants are suppressed. They describe suppressed goto mutants reached by passing
tests; they are not emitted when mutation testing is skipped.


When a change cannot or need not be detected, say so with the
[lint suppression comment](linting.md#suppress-intentional-findings), on its own line
before the statement (or, with `mutation-nested`, the handler, function or machine
around the code):

```p
// snappea-lint: allow mutation:swap-operator -- an order of exactly the stock may be refused: the contract only forbids overselling
if (req.units <= stock && !(req.order in reservations)) {
```

`mutation` allows every kind of mutant in the code it covers; `mutation:<kind>` allows
one kind (the IDs in the table above), and `mutation:<kind>,<kind>` several, as in
`allow mutation:remove-statement,condition-false -- reason`. The reason is required, and
it says why the changed model would still be correct in the real system, not that the
tests do not notice the change: mutation testing already showed that.

Suppression is the right answer for best-effort operations: cancelling a timer, warming
a cache, sending a hint. The design must be correct with or without them, so no test
case can detect their removal, and the reason says so. Suppressed mutants do not run and are counted as
suppressed. A misspelled kind fails linting, so it cannot silently allow nothing.

## Driver limits

A test can only find bugs in what its driver makes happen. With `-v`, a passing test
case lists the limits its driver kept in every schedule it explored (`--json` always
has them):

```
ok    tcTwoClients (proved, 0.01s)
      Coverage: 19/19 statements, 4/4 branches, 5/5 event handlers, 4/4 condition outcomes
      Driver limits (held in every schedule):
        each Client sends eAcquire, then eRelease, once each
        creates 1 LockServer and 2 Client, never more
      hint: if the real environment can do more, extend the driver to try it
```

Here every client acquires the lock once and releases it once. A lock server that breaks
when a client acquires it again passes this test with full coverage. Each limit is a
choice: if real clients can do it, extend the driver (a loop, more clients, a `$` or
`choose`); if they cannot, the limit is part of the design, and worth knowing.

The driver is the test case's main machine, the machines declared under a `PTst`
folder, and machines marked with a comment on the line before them:

```p
// snappea: driver
machine Client { ... }
```

The limits are of these kinds, most telling first:

| Kind | Example |
| --- | --- |
| `sequence` | `each Client sends eAcquire, then eRelease, once each` |
| `order` | `no Client sends eAcquire after eRelease`; `User sends eRegister once, before everything else; no schedule runs without it` |
| `instances` | `creates 1 LockServer and 2 Client, never more` |
| `count` | `each Client sends eWithdraw at most twice` (only when it is at most twice: every driver stops somewhere, and higher limits rarely matter) |
| `values` | `Proposer is only created with proposerId = 1 or 2`; `eWithdraw is always sent with amount = 10` |

The console shows the first 5; JSON has every one under `driver.facts`, each with its
`kind`, a stable `id` and a `hint`, and the machines treated as the driver under
`driver.machines`. Only events a driver sends to a machine that is not a driver count,
and only `bool`, `int`, enum and `string` payload values. A search that stops before
the end says "explored schedules": the limits held in what it ran. When the search
found a cycle or hit the step bound, the driver may repeat without limit: no counts or
orders are listed then, and `driver.repeats` is true. Driver limits are not listed for a
test case that failed, and never change the exit status. `--no-driver-limits` turns them
off.

A passing test case whose search explored every schedule, and whose schedules reach
few states beyond one run (at most 3 distinct states per step of the longest
schedule), gets a note:

```
ok    tcServe (proved, 0.00s)
      note: every schedule reaches nearly the same states, so this test checks little more than one run would
      hint: give the model something to get wrong: a second client, concurrent requests, a failure, or a choice
```

The model has nearly one behavior under this test, so the search has little to find:
one client sending one request is a unit test, not a concurrency check. JSON has
`little_to_explore: true` on the test case. The note never changes the exit status.

For installation and a first model, see the [command line guide](https://snappea.dev/docs/cli.html).
For checking application events and logs, see [snappea observe](observe.md).

### Inspect a failing execution

Add `--inspect-trace` to `snappea check` to include
source statements, machine fields, active-frame locals, and recorded writes in
the failing execution's `bug.trace.json`. For example:

```sh
snappea check Model.p tcMain --inspect-trace
```

The Playground uses these captures for its walkthrough and variable history.
Captures are taken while replaying the first failing schedule, so exploration
uses the same model and scheduler. The normal trace format is unchanged without
this option. Captures stop after 10,000 snapshots; long value previews are marked
with an ellipsis. These snapshots describe the model execution, not application
runtime state.

## From bounded models to application regressions

`snappea guide example cas-queue --out /tmp` exports an independent FIFO/retry
contract, realistic load/CAS clients, and saved Python regressions. The shared spec
checks actual sequential calls; key-independent fixtures force concurrent races
and assert the requested interference occurred. `snappea guide example blob-publication --out /tmp` separates immutable staging writes from one root CAS and tests recovery
and stale-candidate rebuilding. Follow each exported README for bounds and commands.

Inspect `summary.incomplete`, `summary.coverage_gaps`, `summary.mutants_undetected`
and skipped checks in JSON results. A successful exit alone does not mean exhaustive
exploration or that required quality gates ran. The examples' model checks require
complete search and zero gaps without warning overrides; Python tests validate
selected implementation histories separately.
