# IPC contract — Desktop ⇄ Rust ⇄ DeskDive Engine

Two distinct boundaries:

1. **Tauri IPC:** React frontend to the DeskDive Desktop Rust backend.
2. **Engine CLI:** Desktop Rust backend to the pinned DeskDive Engine
   **v0.6.0-rc1** (tag commit `02b6e216b147172478a58745b69d2b2d3a60d10b`,
   Windows archive SHA-256
   `515bef24c187358bf72d10b70ce25874984bbec59a912b57f3a2723924268c12`,
   pinned in `scripts/fetch-engine.mjs`).

Engine v0.6 removed the daemon/IPC-v2 transport; there is no Engine IPC
socket Desktop speaks. The only local IPC left upstream is the stop/ping
listener behind `deskdive stop`, which Desktop reaches through the CLI.
Upstream inventory: [engine-capability-map.md](./engine-capability-map.md).

## 1. Tauri commands (registered in `src-tauri/src/lib.rs`)

| Command | Args | Returns |
|---|---|---|
| `engine_run` | `{ kind, configuredPath }` | `EngineRunResult` |
| `engine_connect` | `{ host, configuredPath }` | `EngineRunResult`, kind `connect:<host>` |
| `engine_disconnect` | `{ host, configuredPath }` | `EngineRunResult`, kind `disconnect:<host>` |
| `engine_task_run` | `{ prompt, mode, configuredPath }`, mode ∈ `run\|plan\|guide` | `EngineTaskResult` or error string |
| `engine_task_stop` | `{ configuredPath }` | `EngineRunResult` for `--json stop` |
| `engine_record` | `{ durationSecs, fps, configuredPath }` | `EngineRecordResult` or error string |
| `bar_resize` / `bar_show` / `bar_list_monitors` / `bar_set_monitor` | Notch window control | — |
| `prefs_get` / `prefs_set` | Desktop-only preferences (no Engine secrets) | prefs object |

`EngineRunResult = { kind, ok, code, stdout, stderr, durationMs, timedOut }`
(camelCase). `code: null` + `ENGINE_NOT_FOUND` in stderr means the engine
binary was not found. Probe success appends `DeskDive at <path>` to stderr.

`EngineTaskResult = { outcome, mode, topology, text, speech, turnsExecuted,
effectsCount, dispositions[], durationMs }` — a projection of the v0.6
RunReport. Raw effect payloads (which can contain typed text) and the
report's `reasoning` field never reach the frontend.

`EngineRecordResult = { outputPath, framesWritten, fileBytes, durationMs }`.

Tauri event: `engine-task-state` `{ state, outcome?, durationMs?, generation }`
for Notch synchronization; stale generations are ignored by the Notch.
There is no event-stream or recording-state event in v0.6.

## 2. Engine argv allowlist (Rust, closed)

`engine_run` kinds (`src-tauri/src/engine/runner.rs`):

| kind | argv | timeout |
|---|---|---|
| `probe` | `--version` | 15 s |
| `help` | `--help` | 15 s |
| `doctor` | `--json doctor` | 15 s |
| `doctor_auth` | `--json doctor --auth` | 15 s |
| `self_check` | `--json self-check` | 30 s |
| `stop` | `--json stop` | 15 s |
| `mcp_config` | `mcp --print-config` | 15 s |

Typed commands:

| Command | argv | Validation |
|---|---|---|
| connect/disconnect | `--json connect\|disconnect <host>` | host ∈ seven-value allowlist (`claude-code`, `codex`, `gemini-cli`, `opencode`, `cursor`, `antigravity`, `github-copilot`); aliases rejected. 30 s. |
| task | `--json run\|plan\|guide -t <prompt>` | mode allowlist; prompt non-empty, ≤ 8 KiB, no NUL; single-flight (`TASK_BUSY`); 600 s timeout. |
| record | `--json record -o <path> --duration-secs <n> --fps <n>` | duration 1–60, fps 1–30; output path chosen natively (Videos → Downloads → temp), never from the frontend; timeout duration + 60 s. |

Rules, no exceptions: `std::process::Command` with separated argv, never a
shell, stdin null, stdout/stderr each capped at 1 MiB with a truncation
marker, child killed and reaped on timeout, at most two concurrent heavy
runs. The task prompt is the sole user input in argv (Engine v0.6 has no
non-argv prompt channel); it is never logged, never echoed in error/timeout
messages, and never stored in Desktop history or preferences.

## 3. Engine reply shapes Desktop parses

- connect/disconnect: `{"outcome":"added|updated|already_connected|removed|already_disconnected","path":"…"}` — anything else (including the v0.5.2 bare string) is `unknown`, never guessed success.
- stop: `{ok,message,held_after}` (live session) or
  `{ok:true,ipc_connected:false,note,held_after}` (no listener; local
  emergency release). The two are distinguished in the UI.
- doctor: `{config:{ok,path,detail},auth_checked,credentials_ok,
  display:{graphical,native_wayland,capture_ready},
  audio:{echo_cancellation},ffmpeg:{available,path,…}}`. Credentials are
  `unknown` until `auth_checked` is true.
- task RunReport and record result: see §1; malformed reports are errors,
  never fabricated success. Outcome mapping: plan/guide → `planned`;
  any `cancelled` → `cancelled`; `interrupted` → `stopped`;
  `blocked`/`rejected` → `failed`; `applied_unverified` →
  `applied_unverified`; otherwise `completed`.

## 4. Removed surfaces (do not re-add without an Engine API)

Daemon/session control, event stream, provider/credential/history/usage/
memory management, runtime settings, IPC observation, microphone
list/test, recording lifecycle/status. The UI explains each removal where
the feature used to live. Config is `version = 3`; Desktop never writes it
and never writes a v1 config for the new Engine.
