# IPC contract — Desktop ⇄ Rust ⇄ DeskDive Engine

This document describes two distinct boundaries:

1. **Tauri IPC:** React frontend to the DeskDive Desktop Rust backend.
2. **Engine IPC/CLI:** Desktop Rust backend to the pinned DeskDive Engine v0.5.2.

Do not confuse a Tauri command with an Engine command. The authoritative upstream capability inventory and binary provenance are in [engine-capability-map.md](./engine-capability-map.md).

## 1. Pinned Engine and compatibility

- Upstream: [lymvista/DeskDive](https://github.com/lymvista/DeskDive)
- Pinned version: `v0.5.2`
- Tagged source commit: `629a2292328dca6d7052e32d193662d581e40d87`
- Windows x64 archive SHA-256: `87f4403df4c82e10c890abe1c32ebd64fa3e3fb4b57b97002eb52a923bbed8b1`
- Pin in source: `scripts/fetch-engine.mjs`.

The exact CLI command list, IPC v2 schema, event schema, host protocol, platform constraints, and release evidence are recorded in [engine-capability-map.md](./engine-capability-map.md).

## 2. Current Tauri IPC (main branch baseline)

The current Tauri backend registers these commands in `src-tauri/src/lib.rs`:

| Command | Args | Purpose |
|---|---|---|
| `engine_run` | `{ kind, configuredPath }` | Run one of the fixed one-shot diagnostics below. |
| `engine_connect` | `{ host, configuredPath }` | Register one host from the closed six-host allowlist. |
| `start_events` | `{}` | Start the current event reader. This currently uses the incorrect long-lived-child assumption described in §5. |
| `stop_events` | `{}` | Stop the current event reader; idempotent. |
| `prefs_get` | `{}` | Read Desktop-only preferences (no Engine secrets). |
| `prefs_set` | `{ prefs }` | Persist Desktop-only preferences (no Engine secrets). |

The Tauri event name currently used is `engine-event`; payload type is `{ line: string; done?: boolean; error?: string }`.

### Fixed `engine_run` allowlist

| kind | exact argv |
|---|---|
| `probe` | `["--version"]` |
| `help` | `["--help"]` |
| `doctor` | `["doctor", "--json"]` |
| `doctor_auth` | `["doctor", "--json", "--auth"]` |
| `self_check` | `["self-check"]` |

### Fixed `engine_connect` host allowlist

`claude-code`, `codex`, `opencode`, `cursor`, `antigravity`, `github-copilot`.

No generic command kind, free-form host, shell, or frontend-supplied argv is allowed.

### Current result shape

`EngineRunResult` returns `kind`, `ok`, `code`, `stdout`, `stderr`, `durationMs`, `timedOut`. Ordinary Engine failures resolve to a structured failure result; bridge-level errors may reject. The Rust runner caps stdout and stderr independently at 1 MiB and reports truncation.

### PR #25 feature-branch delta (not yet merged)

The feature branch `work/engine-audit-spatial-workbench` adds a typed Tauri command:

| Command | Args | Purpose |
|---|---|---|
| `engine_disconnect` | `{ host, configuredPath }` | Invoke the pinned Engine's exact `disconnect <host>` operation for one of the six allowlisted hosts. |

The Rust bridge uses the same closed `ALLOWED_HOSTS` set and 30-second fixed timeout as connect. The only process arguments are the constant subcommand `disconnect` and the validated host; there is no frontend-provided argv or generic shell facility. Frontend state records the operation as `disconnect:<host>`, and the UI requires explicit confirmation before removing the host registration.

This branch addition remains **unverified** until the head commit passes CI and a Windows manual test confirms registration is removed in the selected host app. This subsection describes PR work, not the current `main` branch baseline.

The branch also adds `engine_observe`, a one-shot authenticated observation request:

| Command | Args | Purpose |
|---|---|---|
| `engine_observe` | `{ monitorId?, configuredPath? }` | Request one `Observe(CaptureRequest)` frame from the pinned Engine and return typed screen metadata. |

The CaptureRequest is bounded to a maximum requested raster of 1600×900. The monitor identifier is optional and validated before the IPC request. The client does not request `jpeg_bin_v1`; the v0.5.2 image serializer therefore returns the JPEG as a MessagePack byte sequence, which is decoded into a Rust byte vector. Desktop validates JPEG markers and caps the image at 16 MiB before returning a data URL to the React view. The result includes observation ID, desktop bounds, monitor metadata, optional active-window metadata and pointer state.

This is deliberately a **single explicit snapshot**, initiated by the user's Capture button. It does not start continuous screen capture or background recording. The image is kept in the current Live view state and is not written to Desktop history or preferences. The UI currently offers monitor selection based on metadata returned by the first capture; full monitor selection before the first capture, streaming, cross-platform transports and manual Windows verification remain future work. Do not mark the Live observation issue complete until the head commit passes CI and the capture/permission behavior is manually tested on Windows.

The feature branch also adds `engine_voice_manage`, a closed microphone-diagnostics wrapper around the pinned Engine CLI:

| Action | Exact argv shape | Result |
|---|---|---|
| `list` | `--json doctor --list-microphones` | Engine-returned microphone IDs and display names. |
| `test` (default device) | `--json doctor --test-microphone` | Engine-run local three-second microphone test report. |
| `test` (selected device) | `--json doctor --test-microphone=<validated-id>` | Same report for one enumerated microphone ID. |

The operation and device ID are validated; the ID is passed as one separated process argument and cannot create extra argv entries. The diagnostic uses the Engine's own audio implementation, and upstream documents that it does not save or upload captured audio. The Desktop Voice panel therefore verifies device enumeration and local input only. Persistent voice conversation / speech-to-text / spoken model responses are not wired into the Desktop session yet and are not represented as implemented.

The feature branch also exposes the exact v0.5.2 `UpdateSettings(RuntimeSettingsPatch)` request and `Settings(RuntimeSettings)` response through typed Tauri commands:

| Field (wire name) | Accepted values / validation |
|---|---|
| `mode` | `standard`, `step_confirm`, `dry_run`, `guide` |
| `pacing` | `calm`, `standard`, `fast` |
| `motion_trail` | boolean |
| `skin` | non-empty local identifier, max 64 ASCII alphanumeric / `-` / `_` / `.` |
| `locale` | `en`, `zh-CN`, `ja`, `ko`, `es`, `pt-BR`, `ru`, `de`, `tr` (the Engine does not accept `fa` in this release) |
| `hud_anchor` | `top-left`, `top-right`, `middle-left`, `middle-right`, `bottom-left`, `bottom-right` |
| `hud_style` | `companion`, `pill`, `tray-only` |
| `muted` | boolean |

The branch reads the authoritative settings revision from `StatusCurrent` and applies a non-empty, closed-field patch only. Execution-mode changes require explicit UI confirmation. These settings are daemon-owned runtime state, not Desktop-only preferences.

This API does **not** expose general ReviewPolicy, protected-app allowlist, excluded-app, physical-takeover, or arbitrary policy editing. Those remain Engine-owned and must not be presented as live editable settings in Desktop. The runtime settings bridge still requires exact MessagePack tests, latest-head CI and Windows manual read/update/restart verification before issue acceptance.




The branch also adds `engine_memory_manage` for the Engine's authenticated Memory IPC v2 operations:

| Action | Exact Engine IPC request | Safety / semantics |
|---|---|---|
| `list` | `MemoryRead { profile? }` | Reads the Engine-selected profile snapshot. |
| `add` | `MemoryAppend { profile?, entry }` | Entry is capped at 1,500 characters and must not be blank or contain NUL; Engine validation remains authoritative. |
| `forget` | `MemoryForget { profile, revision, index }` | Requires the prior profile+revision snapshot, so the Engine rejects stale edits rather than deleting against changed data. |
| `reload` | `MemoryReload` | Asks the Engine to reload its active profile after external editing. |

Memory text travels only inside the authenticated current-user IPC v2 pipe. It is not sent through process arguments, environment variables, Desktop command history, or logs. The Memory UI keeps the current snapshot in view state only. The pinned Engine exposes append/forget/reload, not a generic full-document replacement API; full document editing therefore remains in the Engine-configured external editor. Branch CI and Windows manual IPC tests are still required before this bridge is considered verified.



## 3. Engine v0.5.2 local IPC v2 target contract

This is the Engine-side protocol that new Desktop bridges must implement. Its canonical schema is upstream tagged source, not a locally invented variant.

### Wire transport

- `IpcWireRequest { protocol_version, request, jpeg_bin_v1? }`
- Protocol version: v2.
- Frame: 4-byte big-endian u32 length followed by a named MessagePack object.
- Request cap: 1 MiB; response cap: 64 MiB in upstream source. Desktop must enforce bounds before allocation.
- Windows: local named pipe `\\.\pipe\deskdive-ipc-{current-user-SID}`; Engine locks the pipe to the current SID, rejects remote clients and verifies peer ownership.
- Unix: local runtime Unix socket with owner and permission checks; resolve it using the upstream runtime-scope algorithm.
- `StatusCurrent` returns the current status projection and Engine instance metadata. Validate protocol and instance before any capability-dependent operation.

### Current Desktop Task path: PromptWithReport

The first Windows Desktop implementation uses the exact v0.5.2 `IpcRequest::PromptWithReport { text, nonce }` request. The client:

1. Opens the current-user named pipe at the Engine's documented endpoint and verifies the pipe owner SID.
2. Requests `StatusCurrent`, reads `status.instance.nonce` and verifies the IPC protocol version.
3. Ensures the resident daemon is running using the fixed allowlisted invocation `daemon start` (never a user-supplied command).
4. Sends `PromptWithReport` with that nonce and the prompt inside the bounded MessagePack frame. Prompt text is never added to process arguments, environment variables or logs.
5. Reads a real `PromptReport` terminal outcome and the authoritative session ID/status. The UI distinguishes completed, planned, applied-unverified, cancelled, failed and stopped outcomes.

The current bridge is Windows-only and still requires CI plus a manual Windows handshake/task/stop test before it is considered verified. It is a synchronous request/reply path with a separate 30-minute Task timeout and 20-second status/stop timeout. The UI can poll current Session status while the request is in flight; this does not represent step-level progress.

### Optional shell_v1 Task lifecycle

The Engine also has an additive `shell_v1` capability. The separate `IpcRequest::Shell(ShellRequest)` contract is only available after `StatusCurrent` reports `shell_v1=true`:

```text
ShellRequest:
  Select { profile: string }
  Start { request_id: UUID, prompt: string }
  Read { request_id: UUID }
  Cancel { request_id: UUID }
  NewSession
```

Response:

```text
IpcResponse::Shell {
  outcome: Option<CommandOutcome>,
  text: Option<String>,
  error: Option<String>
}
```

This optional request-ID-based lifecycle is not yet exposed by Desktop. Before doing so:
- Negotiate `shell_v1=true`; never assume it is available.
- Generate a stable UUID per request and retain it across retries/reconnects.
- If Start acknowledgement is ambiguous, call Read with that same UUID; do not replay Start.
- Cancel the same UUID; do not claim a stop until Engine reports cancellation/terminal state.
- Enforce one active task/owner as required by Engine.
- The prompt remains inside the bounded MessagePack local IPC frame, never argv, shell, environment variables, logs or crash diagnostics.
- Do not add a generic `engine_exec` string command.
- Confirm/HUD, approval, policy and physical takeover remain entirely Engine-owned.

### Other Engine requests

The v2 closed request enum includes `StatusCurrent`, `Pause`, `Resume`, `Stop`, `ResetSession`, `Shutdown`, `UpdateSettings`, `ReadSessionEvents`, `MemoryRead/Append/Forget/Reload`, `RecordStart/Status/Stop`, `Observe`, `ObserveRoi`, `ObserveSince`, submit variants, and a nonce-bound `External` request. Implement only those whose exact serialization and safety semantics are covered by upstream source and tests.

## 4. Event reader correction — v0.5.2 behavior

The previous Desktop contract incorrectly described `deskdive events --jsonl` as a long-lived child process. The pinned Engine documentation explicitly specifies:

```sh
deskdive events --jsonl --after 0
deskdive events --jsonl --after 42
```

Each call reads a **one-shot cursor batch** from the optional, bounded event ring buffer. Event collection requires `[session_events] enabled = true` and is off by default. The Engine also offers local IPC v2 `ReadSessionEvents { after }`.

Therefore:
- Do not treat child lifetime as the event subscription lifetime.
- The current Desktop implementation runs bounded one-shot CLI batches using fixed `events --jsonl --after <decimal-cursor>` arguments. It begins at cursor 0 to discover the Engine `instance_id`, then resumes from the last committed cursor; it keeps the cursor in the in-process EventManager across stop/start and resets it when the daemon instance changes.
- Cursor sequence values are decimal strings; preserve them as strings or parse safely to u64.
- Advance only after parsing a valid returned event, including `gap` records. Drop duplicate sequences and preserve returned order.
- Poll interval is 850 ms; each CLI batch has an 8-second timeout, 1 MiB stdout cap, 256 KiB line cap and 4096-event processing cap. Stop does not block the UI; an in-flight batch finishes within its timeout and is discarded.
- Engine v0.5.2 returns an empty list when event collection is disabled. The current Desktop reader cannot distinguish disabled from a quiet empty ring because the pinned wire reply has no explicit enabled flag; UI must therefore say "no events received" rather than claim the event system is enabled. A follow-up Engine status/config capability is required for a definitive disabled state.
- Report `gap` (ring-buffer overrun), empty batch, timeout, malformed event and disconnected Engine distinctly where the wire provides enough information.
- Do not imply screenshots, prompts, typed strings, clipboard content, key identities, window titles or OCR prose are in the event facts; the schema expressly excludes them.
- Redact before frontend state and diagnostics even though the upstream event facts are designed to exclude sensitive data.

## 5. Data and security rules

1. **Closed, typed allowlists only.** No arbitrary shell or free-form command execution.
2. **No sensitive argv.** Never put task prompts, credentials, or other user-supplied secret content in process arguments or environment variables.
3. **Credential transport.** The upstream `credential set NAME --stdin` uses stdin. Secret values must not enter logs, UI preferences, browser storage, exports, telemetry or crash reports. Show metadata only.
4. **Engine authority.** Keep Engine Confirm/HUD, review, protected-entry checks, policy, excluded apps and physical takeover authoritative. An attached Desktop client cannot grant itself approval or clear local resume requirements.
5. **Bounded transport.** Use explicit frame sizes, read/write deadlines, output caps and cancellation handling.
6. **Honest state.** UI state comes from Engine acknowledgements/events/status. No optimistic fake progress, simulated microphone state or presumed success.
7. **Minimum permissions.** Tauri capabilities expose only commands required by each window. The bar and main window must not have unnecessary filesystem/command permissions.
8. **Platform-aware UI.** Query actual Engine capabilities. Do not claim actuation on Wayland or other limited surfaces when the Engine says it is unavailable.

## 6. Error and lifecycle handling

- Distinguish missing Engine, unsupported protocol, missing capability, busy owner, local permission failure, timeout, cancellation, stale request UUID, and Engine error.
- When the main window closes/hides, a task's Engine owner lifecycle must not be changed unless the user explicitly requests it.
- Reconnect by reading authoritative status and outstanding request UUIDs; do not create a second foreground task.
- On shutdown, release only resources owned by Desktop and follow Engine cancellation semantics.

## 7. Test requirements

- Rust unit tests for exact MessagePack fixtures, frame size caps, malformed/truncated frames, protocol mismatch, shell capability negotiation, stable UUID retries and response/error decoding.
- Integration tests against the pinned Windows Engine binary: status, task start/read/cancel, session control, event cursor and default-off behavior.
- Security tests: prompt never occurs in child argv or log output; secret redaction; remote named-pipe connection denied by the Engine.
- Manual Windows checklist evidence in `docs/windows-checklist.md` before marking engine-backed issues complete.

## 8. Upstream references

- [Engine capability map and evidence](./engine-capability-map.md)
- [v0.5.2 CLI and TUI](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/cli-and-tui.md)
- [v0.5.2 host IPC protocol](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/host-protocol.md)
- [v0.5.2 event schema](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/session-events.md)
- [v0.5.2 Windows IPC](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/windows.md)
- [Upstream IPC wire types](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/ipc.rs)
- [Upstream IPC server dispatch](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/server.rs)
- [Upstream current status types](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/lifecycle.rs)
