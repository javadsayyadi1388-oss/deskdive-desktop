# DeskDive Desktop — Rust backend (Tauri 2)

Implements the IPC contract in `../docs/ipc-contract.md` exactly. The
frontend uses `window.__TAURI__.core.invoke` / `window.__TAURI__.event.listen`,
so `tauri.conf.json` sets `app.withGlobalTauri = true`.

Pinned Engine: **v0.6.0-rc1** (release candidate), bundled as a sidecar by
`../scripts/fetch-engine.mjs` with SHA-256 verification against the upstream
release `SHA256SUMS`.

## Commands

| Invoke | Args | Returns |
| --- | --- | --- |
| `engine_run` | `{ kind, configuredPath }`, kind ∈ `probe\|help\|doctor\|doctor_auth\|self_check\|stop\|mcp_config` | `{ kind, ok, code, stdout, stderr, durationMs, timedOut }` |
| `engine_connect` / `engine_disconnect` | `{ host, configuredPath }`, host ∈ seven-value allowlist incl. `gemini-cli` | same shape, kind `connect:<host>` |
| `engine_task_run` | `{ prompt, mode, configuredPath }`, mode ∈ `run\|plan\|guide` | task result projection or error string; single-flight |
| `engine_task_stop` | `{ configuredPath }` | run result for `--json stop` |
| `engine_record` | `{ durationSecs, fps, configuredPath }` | record result or error string; output path chosen natively |
| `bar_resize` / `bar_show` / `bar_list_monitors` / `bar_set_monitor` | Notch window control | — |
| `prefs_get` / `prefs_set` | Desktop-only prefs | prefs object |

Event: `engine-task-state` `{ state, outcome?, durationMs?, generation }`.

Notes:

- Engine v0.6 removed the daemon/IPC-v2 shell, event stream and management
  CLI; those bridges were deleted, not stubbed. See
  `../docs/feature-coverage.md`.
- The task prompt travels as a CLI argument (the only channel v0.6 offers);
  it is capped at 8 KiB, never logged and never echoed in errors.
- Probe success appends `DeskDive at <path>` to stderr; engine-missing
  failures have `code: null` and `ENGINE_NOT_FOUND` in stderr.
- Pure engine logic is unit-tested headless: `cargo test --no-default-features`.
  The GUI build needs WebKitGTK on Linux / WebView2 on Windows; Windows CI is
  the real GUI compile gate.
