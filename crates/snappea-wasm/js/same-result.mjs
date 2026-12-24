// Checks that a result does not depend on the machine: each model is checked by the native
// binary on one and on three workers, and by the 32-bit wasm module, and must give the
// same JSON and the same files. Run it from the folder that holds every model.
//
// node same-result.mjs path/to/snappea path/to/snappea_wasm.wasm MODEL_DIR...
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { loadP } from "./snappea.mjs";

const [native, wasm, ...models] = process.argv.slice(2);
if (!models.length) throw new Error("usage: node same-result.mjs SNAPPEA WASM MODEL_DIR...");
const ARGS = ["check", "--effort", "low", "--warn", "all", "--json"];
const OUT = "PCheckerOutput";
const p = await loadP(readFileSync(wasm));

/** Every file below `dir` whose relative path passes `keep`: {relative path: text}. */
function read(dir, keep = () => true) {
  const files = {};
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (keep(name) && statSync(path).isFile()) files[relative(dir, path)] = readFileSync(path, "utf8");
  }
  return files;
}

/** The parts of a result that may differ: how long it took and where it was written. */
const VARIES = /seconds$|^peak_memory|^output/;
const stable = (json) =>
  JSON.stringify(JSON.parse(json, (key, value) => (VARIES.test(key) ? undefined : value)), null, 1);

function runNative(dir, workers) {
  const out = mkdtempSync(join(tmpdir(), "snappea-"));
  try {
    const r = spawnSync(resolve(native), [...ARGS, "-j", workers, "-o", join(out, OUT)],
      { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status !== 0 && r.status !== 1) throw new Error(`${dir}: exit ${r.status}\n${r.stdout}${r.stderr}`);
    // replay commands name the output folder
    return { "(json)": stable(r.stdout.replaceAll(join(out, OUT), OUT)), ...read(join(out, OUT)) };
  } finally {
    rmSync(out, { recursive: true });
  }
}

function runWasm(dir) {
  // a project may use files of a folder next to it, so all of them are mounted
  const root = resolve(process.cwd());
  const cwd = `/work/${relative(root, resolve(dir))}`;
  const files = {};
  const mount = (folder) => {
    for (const [name, text] of Object.entries(read(folder, (n) => /\.(p|pproj|toml)$/.test(n) && !n.includes(OUT)))) {
      const path = `/work/${relative(root, resolve(folder, name))}`;
      if (path in files) continue;
      files[path] = text;
      for (const [, target] of text.matchAll(/>\s*(\.\.[^<]*?)\s*</g)) {
        const at = resolve(folder, name, "..", target);
        mount(statSync(at).isDirectory() ? at : resolve(at, ".."));
      }
    }
  };
  mount(dir);
  const r = p.run(ARGS, files, { cwd });
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(`${dir}: wasm exit ${r.exitCode}\n${r.stdout}${r.stderr}`);
  const prefix = `${cwd}/${OUT}/`;
  const written = Object.entries(r.files).filter(([k]) => k.startsWith(prefix));
  return {
    "(json)": stable(r.stdout.replaceAll(`${cwd}/${OUT}`, OUT)),
    ...Object.fromEntries(written.map(([k, v]) => [k.slice(prefix.length), v])),
  };
}

/** The first difference between two runs, or undefined. */
function difference(a, b) {
  for (const file of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[file] === b[file]) continue;
    if (a[file] === undefined || b[file] === undefined) return `${file}: written by only one`;
    const [x, y] = [a[file].split("\n"), b[file].split("\n")];
    const line = x.findIndex((l, i) => l !== y[i]);
    return `${file}:${line + 1}\n  ${x[line]}\n  ${y[line]}`;
  }
}

let failed = false;
for (const dir of models) {
  const one = runNative(dir, "1");
  for (const [name, run] of [["3 workers", () => runNative(dir, "3")], ["wasm", () => runWasm(dir)]]) {
    const diff = difference(one, run());
    failed ||= !!diff;
    console.log(diff ? `DIFFERENT  ${dir}: 1 worker and ${name}: ${diff}` : `same  ${dir}: 1 worker and ${name}`);
  }
}
if (failed) {
  console.error("error: a result depends on the machine or the number of workers\n"
    + "help: look for a value taken from time, thread order, usize width, hashing or a platform math function");
  process.exit(1);
}
