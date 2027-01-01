//! Engine bridge: discovery, allowlisted CLI execution, MCP host
//! connect/disconnect, one-shot tasks and one-shot recording against the
//! pinned Engine v0.6.0-rc1 CLI. This module has no Tauri dependency so it
//! can be unit-tested headless (`cargo test --no-default-features`).
//!
//! Engine v0.6 removed the daemon/IPC-v2 transport, the events stream and
//! the provider/credential/history/usage/memory CLI groups that v0.5.2
//! exposed; those bridges were deleted rather than left as dead controls.

pub mod connect;
pub mod discovery;
pub mod record;
pub mod runner;
pub mod task;
pub mod types;
