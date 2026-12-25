// Messages between the UI and the worker that runs the WebAssembly `p` tool.
import type { Progress } from "../../crates/snappea-wasm/js/snappea.mjs";

export type { Progress };

export type Files = Record<string, string>;

export interface CompileRequest {
  kind: "compile";
  files: Files;
}

/** `snappea check --effort`. */
export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface CheckRequest {
  kind: "check";
  files: Files;
  testCase: string;
  effort: Effort;
  seed: number;
  /** Fail on lint findings and coverage gaps, as the CLI does; otherwise report them as warnings. */
  strict: boolean;
  extraArgs: string[];
}

/** A command typed in the console, e.g. `["tests"]` or `["check", "tcMain", "--seed", "4"]`. */
export interface RunRequest {
  kind: "run";
  files: Files;
  args: string[];
}

export type Request = CompileRequest | CheckRequest | RunRequest;

export interface Diagnostic {
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface CompileResult {
  kind: "compile";
  ok: boolean;
  console: string;
  diagnostics: Diagnostic[];
  tests: string[];
  model?: import("./model/types").ModelInfo;
  millis: number;
}

export interface ScheduleSamples {
  total: number;
  bugs: number;
  limit: number;
  samples: { number: number; outcome: "completed" | "bounded" | "failed"; steps: number; trace: string }[];
}

export interface CheckResult {
  schedules?: ScheduleSamples;
  kind: "check";
  ok: boolean; // compiled and ran (bug or not)
  bug: boolean;
  exitCode: number;
  console: string;
  diagnostics: Diagnostic[];
  testCase: string;
  /** The buggy schedule's JSON trace (`bug.trace.json`). */
  traceJson?: string;
  /** The buggy schedule's text log (`bug.txt`). */
  traceText?: string;
  /** Replayable schedule file. */
  schedule?: string;
  millis: number;
}

export interface RunResult {
  kind: "run";
  exitCode: number;
  /** stdout and stderr, in that order. */
  console: string;
}

export type Result = CompileResult | CheckResult | RunResult;

export interface WorkerReply {
  id: number;
  result?: Result;
  error?: string;
  /** A snapshot of the running check; more replies follow. */
  progress?: Progress;
}
