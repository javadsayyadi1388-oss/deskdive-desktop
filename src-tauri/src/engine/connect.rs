//! MCP host registration (`deskdive connect <host>`, plan §6.5).
//! Only the seven hosts in the Engine v0.6 CLI can ever reach argv.

use std::path::Path;
use std::time::Duration;

use super::runner::run_argv;
use super::types::EngineRunResult;

/// The complete host allowlist, mirroring `CONNECT_HOSTS` in adapter.ts.
pub const ALLOWED_HOSTS: [&str; 7] = [
    "claude-code",
    "codex",
    "gemini-cli",
    "opencode",
    "cursor",
    "antigravity",
    "github-copilot",
];

pub fn is_allowed_host(host: &str) -> bool {
    ALLOWED_HOSTS.contains(&host)
}

/// argv for a host, or `None` when the host is not allowlisted.
pub fn argv_for_host(host: &str) -> Option<[&str; 3]> {
    if is_allowed_host(host) {
        // --json returns {"outcome": "added"|"updated"|"already_connected",
        // "path": "..."} instead of localized text (Engine v0.6).
        Some(["--json", "connect", host])
    } else {
        None
    }
}

/// Connect can write config files in the host app, so it gets the longer
/// 30 s budget. stdin is null (runner), so an interactive prompt in the
/// engine fails fast instead of hanging the UI.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);

pub fn run_connect(exe: &Path, host: &str) -> EngineRunResult {
    let kind = format!("connect:{host}");
    match argv_for_host(host) {
        Some(argv) => run_argv(exe, &kind, &argv, CONNECT_TIMEOUT),
        None => EngineRunResult::failure(
            kind,
            format!("ENGINE_BAD_HOST: unsupported connect host: {host}"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exactly_the_seven_v06_hosts_are_allowed() {
        for host in [
            "claude-code",
            "codex",
            "gemini-cli",
            "opencode",
            "cursor",
            "antigravity",
            "github-copilot",
        ] {
            assert!(is_allowed_host(host), "{host} must be allowed");
            assert_eq!(argv_for_host(host), Some(["--json", "connect", host]));
        }
        assert_eq!(ALLOWED_HOSTS.len(), 7);
    }

    #[test]
    fn other_hosts_are_rejected() {
        for host in [
            "",
            "claude",
            "Claude-Code",
            "codex --force",
            "codex;calc",
            "--help",
            "../codex",
            "github_copilot",
            "gemini",
            "copilot",
            "open-code",
        ] {
            assert!(!is_allowed_host(host), "{host:?} must be rejected");
            assert_eq!(argv_for_host(host), None);
        }
    }

    #[test]
    fn bad_host_never_spawns() {
        let result = run_connect(Path::new("/nonexistent/deskdive"), "evil");
        assert!(!result.ok);
        assert_eq!(result.kind, "connect:evil");
        assert!(result.stderr.contains("ENGINE_BAD_HOST"));
    }

    #[test]
    fn disconnect_uses_the_same_closed_host_allowlist() {
        for host in ALLOWED_HOSTS {
            assert_eq!(
                argv_for_disconnect(host),
                Some(["--json", "disconnect", host])
            );
        }
        for host in ["", "codex --force", "../cursor", "Claude-Code"] {
            assert_eq!(argv_for_disconnect(host), None);
        }
    }

    #[test]
    fn bad_disconnect_host_never_spawns() {
        let result = run_disconnect(Path::new("/nonexistent/deskdive"), "evil");
        assert!(!result.ok);
        assert_eq!(result.kind, "disconnect:evil");
        assert!(result.stderr.contains("ENGINE_BAD_HOST"));
    }
}

/// argv for a host disconnect, or None when the host is not allowlisted.
pub fn argv_for_disconnect(host: &str) -> Option<[&str; 3]> {
    if is_allowed_host(host) {
        Some(["--json", "disconnect", host])
    } else {
        None
    }
}

pub fn run_disconnect(exe: &Path, host: &str) -> EngineRunResult {
    let kind = format!("disconnect:{host}");
    match argv_for_disconnect(host) {
        Some(argv) => run_argv(exe, &kind, &argv, CONNECT_TIMEOUT),
        None => EngineRunResult::failure(
            kind,
            format!("ENGINE_BAD_HOST: unsupported disconnect host: {host}"),
        ),
    }
}
