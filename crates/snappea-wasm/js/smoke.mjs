// Node smoke test: node smoke.mjs path/to/snappea_wasm.wasm
import { readFile } from "node:fs/promises";
import { loadP } from "./snappea.mjs";

const p = await loadP(await readFile(process.argv[2]));
const model = `
event Ping; event Pong;
machine Main {
  var other: machine;
  start state Init { entry { other = new Echo(this); send other, Ping; } on Pong goto Done; }
  state Done { entry { assert false, "reached done"; } }
}
machine Echo { var m: machine; start state S { entry (x: machine) { m = x; } on Ping do { send m, Pong; } } }
`;
const r = p.run(["check", "pingpong.p", "--effort", "low"], { "/work/pingpong.p": model }, { seed: 1 });
process.stdout.write(r.stdout);
const trace = r.files["/work/PCheckerOutput/DefaultImpl/bug.txt"] ?? "";
if (r.exitCode !== 1 || !trace.includes("<ErrorLog> Assertion Failed")) throw new Error("expected a bug");
// A finite safe model should finish its exhaustive search at any effort.
const safe = p.run(["check", "safe.p", "--effort", "low"], {
  "/work/safe.p": "// snappea-lint: allow no-model-machine -- single-machine fixture tests exhaustive search completion\nmachine Main { start state Init { } }",
}, { seed: 1 });
if (safe.exitCode !== 0 || !safe.stdout.includes("(proved,")) {
  throw new Error(`expected exhaustive completion: ${safe.stdout}${safe.stderr}`);
}
// A timed model that loops never repeats a state (its clock only grows), so it is
// sampled: a safe run must stop by itself as incomplete.
const busy = p.run(["check", "busy.p", "--timed", "--effort", "low", "--json-report", "busy.json"], {
  "/work/busy.p": "fun Elapse(lo: int, hi: int);\nevent eTick;\n// snappea-lint: allow no-model-machine -- single-machine fixture tests a timed search that cannot finish\nmachine Main { start state Init { entry { send this, eTick; } on eTick do { Elapse(1000, 1000); send this, eTick; } } }",
}, { seed: 1 });
const busyReport = JSON.parse(busy.files["/work/busy.json"]);
if (busy.exitCode !== 0 || busyReport.summary.status !== "search_incomplete"
    || busyReport.summary.incomplete !== 1 || !busy.stdout.includes("not proved")) {
  throw new Error(`expected an incomplete search: ${busy.stdout}${busy.stderr}`);
}
// onProgress sees the check while it runs; the last snapshot has the final count.
const seen = [];
const counted = p.run(["check", "safe.p", "-v", "--effort", "low"], {
  "/work/safe.p": "// snappea-lint: allow no-model-machine -- single-machine fixture tests progress snapshots\nmachine Main { start state Init { } }",
}, { seed: 1, onProgress: (s) => seen.push(s) });
const last = seen.filter((s) => s.phase === "check").at(-1);
if (!last?.done || last.test_case !== "DefaultImpl" || !counted.stdout.includes(`(proved, ${last.schedules} schedule`)) {
  throw new Error(`expected progress snapshots: ${JSON.stringify(seen)} ${counted.stdout}`);
}
console.log("smoke test OK");
// Parser-derived diagrams and replay inspection work for arbitrary editor sources.
const files = { "/work/pingpong.p": model };
const diagram = JSON.parse(p.run(["playground-model"], files).stdout);
if (diagram.machines.find(m => m.name === "Main")?.states.length !== 2) throw new Error("missing parsed states");
const inspected = p.run(["check", "pingpong.p", "--inspect-trace", "--effort", "low"], files, { seed: 1 });
const entries = JSON.parse(inspected.files["/work/PCheckerOutput/DefaultImpl/bug.trace.json"]);
if (!entries.some(e => e.details.inspection?.source.file === "pingpong.p")) throw new Error("missing source capture");
if (!entries.some(e => e.details.inspection?.write?.name === "other")) throw new Error("missing recorded assignment");
console.log("diagram and inspection smoke test OK");
