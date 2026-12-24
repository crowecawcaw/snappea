//! Systematic testing of P programs.
//!
//! The checker interprets a [`crate::sema::Program`] directly (no code generation)
//! under a controlled, deterministic scheduler, reproducing the behaviour of
//! the upstream P checker (`PChecker`) closely enough that the same bugs are
//! found and the same trace lines are produced.
//!
//! No threads or process APIs, and no file access outside
//! [`observe_inputs::StdFiles`], so it compiles to `wasm32`.

mod auto;
pub mod branching;
pub mod bytecode;
pub mod checked;
pub mod code_coverage;
pub mod compile;
pub mod coverage;
pub mod driver_facts;
pub mod effort;
pub mod engine;
pub mod equivalent;
pub mod exhaustive;
pub(crate) mod fairness;
pub(crate) mod feedback;
pub(crate) mod flow_lints;
pub mod foreign;
pub(crate) mod interp;
pub(crate) mod javafmt;
pub mod jsonlog;
pub mod mutation;
pub(crate) mod mutation_screen;
pub mod observe;
pub mod observe_inputs;
pub mod observe_json;
pub mod observe_report;
mod portfolio;
pub mod random;
pub mod report;
pub(crate) mod rl;
pub mod rounds;
pub mod runtime;
pub(crate) mod statehash;
pub mod strategy;
pub mod symmetry;
pub mod time;
pub mod timeline;
pub mod value;
pub(crate) mod xmllog;
