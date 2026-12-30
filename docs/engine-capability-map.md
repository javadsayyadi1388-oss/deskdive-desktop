# DeskDive Engine capability map

> Audit baseline: official DeskDive Engine release **v0.5.2**, published 2026-12-26.
> This document distinguishes what the Engine provides from what Desktop currently exposes.
> An Engine capability is not considered implemented in Desktop until a typed bridge, UI state,
> error handling, tests, and platform verification exist.

## 1. Release provenance and compatibility policy

| Item | Audited value |
|---|---|
| Upstream repository | https://github.com/lymvista/DeskDive |
| Pinned release | [v0.5.2](https://github.com/lymvista/DeskDive/releases/tag/v0.5.2) |
| Release tag target commit | `629a2292328dca6d7052e32d193662d581e40d87` |
| Windows x64 archive | `deskdive-x86_64-pc-windows-msvc.zip` |
| Windows archive SHA-256 | `87f4403df4c82e10c890abe1c32ebd64fa3e3fb4b57b97002eb52a923bbed8b1` |
| Desktop fetch pin | `scripts/fetch-engine.mjs` → `ENGINE_VERSION = "v0.5.2"` |
| Release tag verification | Unsigned upstream tag; the archive digest is checked against the published release SHA256SUMS at build time. |

As of this audit, GitHub's `releases/latest` endpoint also resolves to v0.5.2. Do not treat unreleased upstream `main` documentation as a shipped contract.

**Upgrade rule:** update the Engine version, every supported target's archive name and SHA-256, this map, IPC schemas, Rust and TypeScript types, fixtures, and platform tests in one reviewed change. Do not update the sidecar pin from the upstream default branch without a published release and checksums.

## 2. Status vocabulary

| Status | Meaning |
|---|---|
| `ENGINE_SUPPORTED` | Exact capability exists in the pinned Engine release. This alone does not mean Desktop has exposed it. |
| `DESKTOP_BRIDGE_MISSING` | Engine API/CLI exists, but Desktop has no typed bridge/UI for it yet. |
| `DESKTOP_PARTIAL` | Desktop exposes only a subset or an unverified projection. |
| `PLATFORM_LIMITED` | Engine reports different capability on this operating system/display backend. |
| `ENGINE_CHANGE_REQUIRED` | The requested behavior is not available in v0.5.2 and needs an upstream Engine change. |
| `NOT_SUPPORTED` | Not provided by the pinned release; keep it hidden or explain why it is unavailable. |

## 3. Verified Engine surface in v0.5.2

The following command groups are documented by the tagged `docs/cli-and-tui.md` and backed by the tagged CLI source (`src/cli/mod.rs` and `src/cli/management.rs`).

| Capability | Verified Engine invocation | Engine status | Current Desktop status / notes |
|---|---|---|---|
| Version / readiness | `--version`, `--help`, `self-check` | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: current fixed allowlist probes these. |
| Health / route diagnostics | `doctor --json`, `doctor --json --auth`, `doctor --list-microphones`, `doctor --test-microphone [DEVICE]` | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: only doctor/auth/self-check are exposed; exact JSON schema still needs Windows fixtures. |
| Text / voice Owner session | `run [--prompt TEXT] [--text-only] [--headless] [--review-policy POLICY]` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: Desktop must not pass private prompts as argv. Prefer negotiated local IPC shell requests where supported. |
| Foreground agent / local Brain task | IPC v2 `ShellRequest::Start/Read/Cancel` when `shell_v1=true` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: no Task lifecycle command exists in Desktop today. |
| Daemon | `daemon start|stop|status|run|logs` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: no typed control UI/bridge. |
| Session | `session status|pause|resume|stop|reset`; local IPC also has `Pause`, `Resume`, `Stop`, `ResetSession` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: engine owns approvals and physical resume restrictions. Resume must never bypass local HUD requirements. |
| Event facts | `events --jsonl [--after N]`; IPC v2 `ReadSessionEvents { after }` | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: Desktop assumes a long-lived child. v0.5.2 returns a one-shot cursor batch. |
| Observation | IPC v2 `Observe`, `ObserveRoi`, `ObserveSince`; MCP `desktop_observe` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: image transfer, nonce negotiation, viewport and privacy semantics must be implemented; no independent screen capture workaround. |
| Desktop actions | MCP `desktop_act` / IPC v2 `ExternalRequest::Act`, bounded workflow, release, wait and verify | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: must keep Engine admission, review and Confirm HUD authoritative. |
| Annotation / Guide | MCP `overlay_annotate` / IPC v2 `Annotate` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: Guide annotations are not execution permission. |
| Provider registry | `provider list|add|edit|remove|route|test` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: provider config can be read/updated through exact CLI operations/config, not local-only React state. |
| Credential metadata / changes | `credential list|set|remove`; `set` accepts secret via `--stdin` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: never put secret in argv, logs, localStorage or UI readback. |
| Memory | `memory list|add|forget|edit|reload`; IPC `MemoryRead/Append/Forget/Reload` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: data is private; edits require validation and confirmation. |
| History / usage | `history [--days N]`, `usage [--days N]` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: display only Engine-returned metrics; never fabricate estimates. |
| Recording | `record start|status|stop`; IPC `RecordStart/RecordStatus/RecordStop` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: default-off, explicit consent, persistent visible recording indicator. |
| Host registration | `connect <six-host-allowlist>`, `disconnect <host>` | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: current Desktop supports connect only; disconnect/status discovery need bridge work. |
| MCP server | `mcp [--headless] [--review-policy POLICY] [--print-config]` (stdio JSON-RPC) | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: host registration exists; no tool/capability browser in Desktop. |
| Runtime status / settings | IPC v2 `StatusCurrent`, `UpdateSettings(RuntimeSettingsPatch)` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: current Tauri prefs are local UI prefs, not Engine runtime settings. |
| Safety / policy | Config v1 and Engine policy evaluation; local Confirm HUD | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL`: status/approval facts may be surfaced; policy rule editing is TOML/restart-driven, not a generic runtime toggle API. |
| Automation capability negotiation | MCP `capabilities` / IPC external `Capabilities` | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING`: show exact negotiated capabilities, not assumed universal support. |

### Host allowlist

The pinned Engine documents exactly these six `connect` / `disconnect` hosts:

`claude-code`, `codex`, `opencode`, `cursor`, `antigravity`, `github-copilot`.

No free-form host name or arbitrary command is permitted.

## 4. Local Engine IPC v2 contract relevant to Desktop

Primary tagged source:
- `src/daemon/ipc.rs`
- `src/daemon/server.rs`
- `src/daemon/lifecycle.rs`
- `src/daemon/ipc/windows.rs`
- `src/host/external.rs`
- `docs/host-protocol.md`
- `docs/session-events.md`

### Wire framing

- `protocol_version` is the Engine's `IPC_PROTOCOL_VERSION` (v2 in this release).
- A request is `IpcWireRequest { protocol_version, request, jpeg_bin_v1? }`.
- The transport frame is a 4-byte big-endian unsigned length followed by a named MessagePack payload.
- Engine source caps requests at 1 MiB and responses at 64 MiB. Desktop must apply equal or stricter caps before allocating.
- A request connection serves one request/response; it is not a line-oriented JSON socket.
- The daemon instance metadata contains `pid`, `nonce` and `protocol_version`. External IPC image/host operations must negotiate and validate the instance nonce as required by the Engine contract.

### Windows transport

- Default endpoint: `\\.\pipe\deskdive-ipc-{current-user-SID}`.
- Engine creates a local-only named pipe, rejects remote clients, applies an ACL for the current SID and checks the connected pipe owner.
- Desktop must open only the current-user endpoint, verify it is the expected local pipe, use bounded I/O, and reject protocol mismatch. Never derive the pipe name from an untrusted frontend string.

### Unix transport

- Engine uses a local Unix socket under its runtime scope and checks socket type, owner and restrictive permissions. The endpoint must be obtained using the Engine's documented runtime path algorithm; do not guess a socket under a generic temp directory.
- Linux display/session behavior differs by X11 and Wayland. Respect capability negotiation.

### Shell / Task lifecycle

The Engine exposes an additive `shell_v1` capability in current status. Only use the shell request when that field is true.

`ShellRequest` is a closed tagged enum:
- `Select { profile }`: empty profile selects the local Brain; configured profile IDs are non-empty.
- `Start { request_id: UUID, prompt }`: submits a new foreground task.
- `Read { request_id }`: reads the canonical outcome for that request.
- `Cancel { request_id }`: cancels that request.
- `NewSession`: resets foreground shell continuation state.

Wire request: `IpcRequest::Shell(ShellRequest)`.
Wire response: `IpcResponse::Shell { outcome, text, error }`.

Rules:
- Negotiate `StatusCurrent` and require `shell_v1=true` before exposing Start/Read/Cancel.
- Generate and persist a stable request UUID per accepted task.
- Do not resend Start when an acknowledgement is ambiguous; use Read with the same UUID.
- Keep one active foreground agent at a time as required by the Engine.
- The Engine's Owner retains control of grants, approval and safety. Desktop does not synthesize approvals.
- Do not pass prompt text through `Command::arg`, shell command lines, environment variables, logs or crash diagnostics.
- The IPC transport has message size/time limits. Desktop must add bounded timeouts and redact any error/output before it reaches UI logs.

### Session / daemon controls

`IpcRequest` supports:
`StatusCurrent`, `Pause`, `Resume`, `Stop`, `ResetSession`, `Shutdown`, `RecordStart`, `RecordStatus`, `RecordStop`, `MemoryRead`, `MemoryAppend`, `MemoryForget`, `MemoryReload`, `ReadSessionEvents`, `UpdateSettings`.

Some operations intentionally retain local-owner restrictions. In particular:
- physical takeover and approval pauses must remain enforced;
- an attached client cannot clear local resume requirements;
- `session resume` is not a trusted approval and cannot dismiss a physical Confirm gate;
- destructive reset and memory changes need clear confirmation in UI.

### Events schema 1

The Engine documents `events --jsonl --after N` as a **one-shot cursor batch**, not a permanent follow process. It also exposes IPC v2 `ReadSessionEvents { after }`.

- Event envelope: `stamp.schema`, `stamp.instance_id`, decimal-string `stamp.sequence`, decimal-string `stamp.mono_us`, `session_id`, `fact`.
- Cursor begins at 0 and advances to the last returned sequence, including a `gap` fact whose sequence equals `last_missing`.
- A ring-buffer overrun emits a `gap` fact; UI must show it explicitly.
- Schema 1 facts include `turn_opened`, `observation_published`, `view_delivered`, `action_proposed`, `policy_evaluated`, `review_settled`, `actuation_settled`, `verification_settled`, `input_state_changed`, `intervention`, `session_resumed`, `authority_revoked`, `exchange_bound`, `turn_closed`, and `gap`.
- Event collection is default-off and requires `[session_events] enabled = true`. Desktop must distinguish disabled from empty.
- Events intentionally exclude screenshot pixels, raw prompts, typed text, clipboard contents, key identities, window titles, free-form OCR, and verifier prose. Do not enrich events from another data source to imply those values were present.

## 5. MCP surface

The pinned Engine's MCP server exposes six tools:
- `desktop_observe`
- `desktop_act`
- `overlay_annotate`
- `session_status`
- `session_resume`
- `session_stop`

Use capability negotiation. `session_resume` is a read-only check, not an authority to resume. MCP cannot click or bypass local Confirm. On an external-capture surface, actuation/release may be disabled.

## 6. Provider, credential, memory, history and recording details

| Area | Exact v0.5.2 interface | Important constraint |
|---|---|---|
| Provider | `provider list/add/edit/remove/route/test` | Roles: `brain`, `decide`, `motor`, `verify`, `speech`. Validate provider kind, endpoint, model, route, protocol and config version. |
| Credential | `credential list`, `credential set NAME --stdin`, `credential remove NAME` | Secret values are provided over stdin; list returns names/metadata, never secret values. |
| Memory | `memory list/add/forget/edit/reload`; IPC variants above | Private profile data. Keep values out of logs. Forget/edit must handle revision conflicts. |
| History | `history --days N` | Source of recorded execution history, subject to configured retention. |
| Usage | `usage --days N` | Display only returned token/cost fields. |
| Recording | `record start/status/stop` and IPC | Default-off. Obtain explicit consent and keep an indicator visible until status confirms stopped. |
| Voice | `doctor --list-microphones`, `doctor --test-microphone [DEVICE]`, `run` voice mode | These diagnostics do not themselves implement a Desktop speech UI. Voice state and permission errors must come from the Engine/OS. |

## 7. Platform and safety limits

- Windows 10/11 x64 uses a current-SID-locked named pipe and native capture/input. UAC secure-desktop prompts remain outside Desktop automation.
- macOS uses native capture and accessibility controls; permissions and platform-specific behavior must be reflected.
- Linux X11 is the broadest fully supported desktop backend.
- Linux Wayland is capture-only in the current README/platform matrix; native input is still hardware-gated. Do not display actuation as available unless capabilities say so.
- Engine review policy, physical takeover, protected-entry checks, excluded apps, allowed/denied apps and local Confirm remain Engine-owned.
- `RuntimeSettingsPatch` only covers mode, pacing, motion trail, skin, locale, HUD anchor/style and muted state. Policy lists and other settings are config-file controlled and may require restart; do not present them as live toggles.

## 8. Desktop implementation order and evidence

1. Implement a shared typed Rust client for the exact v2 transport and add protocol fixtures/tests.
2. Expose Task / Shell Start-Read-Cancel with UUID idempotency and secure transport.
3. Add Session / Daemon status and control, preserving local-resume rules.
4. Replace the assumed event follow child with cursor-based IPC and visible ring-gap/disabled states.
5. Add observation only after image framing, viewport binding, nonce negotiation and privacy are tested.
6. Build provider/credential, memory, recording, history/usage and connect bridges as allowlisted typed commands.
7. Upgrade any row in `docs/feature-coverage.md` only with unit/integration evidence and real Windows manual verification.

## 9. Primary upstream evidence

- [v0.5.2 release and checksums](https://github.com/lymvista/DeskDive/releases/tag/v0.5.2)
- [CLI and TUI reference](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/cli-and-tui.md)
- [Session event schema](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/session-events.md)
- [Host protocol and external IPC](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/host-protocol.md)
- [Configuration and policy](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/configuration.md)
- [Windows IPC and platform behavior](https://github.com/lymvista/DeskDive/blob/v0.5.2/docs/windows.md)
- [Tagged IPC implementation](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/ipc.rs)
- [Tagged server dispatch](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/server.rs)
- [Tagged lifecycle/status types](https://github.com/lymvista/DeskDive/blob/v0.5.2/src/daemon/lifecycle.rs)
