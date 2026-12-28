//! MCP host registration (`deskdive connect <host>`, plan §6.5).
//! Only the six hosts in the IPC contract can ever reach argv.

use std::path::Path;
use std::time::Duration;

use super::runner::run_argv;
use super::types::EngineRunResult;

/// The complete host allowlist, mirroring `CONNECT_HOSTS` in adapter.ts.
pub const ALLOWED_HOSTS: [&str; 6] = [
    "claude-code",
    "codex",
    "opencode",
    "cursor",
    "antigravity",
    "github-copilot",
];

pub fn is_allowed_host(host: &str) -> bool {
    ALLOWED_HOSTS.contains(&host)
}

/// argv for a host, or `None` when the host is not allowlisted.
pub fn argv_for_host(host: &str) -> Option<[&str; 2]> {
    if is_allowed_host(host) {
        Some(["connect", host])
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
    fn exactly_the_six_contract_hosts_are_allowed() {
        for host in [
            "claude-code",
            "codex",
            "opencode",
            "cursor",
            "antigravity",
            "github-copilot",
        ] {
            assert!(is_allowed_host(host), "{host} must be allowed");
            assert_eq!(argv_for_host(host), Some(["connect", host]));
        }
        assert_eq!(ALLOWED_HOSTS.len(), 6);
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
}
