//! Engine bridge: discovery, allowlisted execution, MCP connect, and the
//! live event stream. This module has no Tauri dependency so it can be
//! unit-tested headless (`cargo test --no-default-features`).

pub mod connect;
pub mod discovery;
pub mod events;
pub mod ipc_v2;
pub mod management;
pub mod runner;
pub mod types;
