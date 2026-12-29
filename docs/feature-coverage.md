# Feature coverage — Engine v0.5.2 ⇄ Desktop

This matrix separates Engine availability from Desktop implementation. An API existing in DeskDive Engine does not mean the Desktop app already exposes or has verified it.

## Status legend

| Status | Meaning |
|---|---|
| `ENGINE_SUPPORTED` | Available in the pinned Engine v0.5.2. |
| `DESKTOP_BRIDGE_MISSING` | Engine API exists; Desktop has not implemented the typed bridge/UI. |
| `DESKTOP_PARTIAL` | A subset is exposed, or runtime behavior is not verified end-to-end. |
| `PLATFORM_LIMITED` | Supported behavior varies by operating system/display backend. |
| `ENGINE_CHANGE_REQUIRED` | The requested capability is absent from the pinned Engine release. |
| `NOT_SUPPORTED` | Not provided by Engine v0.5.2. Keep hidden or disabled with a reason. |

## Current matrix (main branch baseline)

| Area | Engine v0.5.2 | Desktop baseline | Current implementation / gap |
|---|---|---|---|
| Version, help, self-check | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Fixed allowlist probes `--version`, `--help`, `self-check`. |
| Doctor and route diagnostics | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `doctor --json` / `--auth` exposed; real Windows schema/values still need manual verification. |
| Task / foreground agent | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | A first Windows-only `PromptWithReport` IPC v2 bridge is implemented on the feature branch with real result/status/stop commands. CI and manual Windows verification are pending; request-ID `shell_v1` Start/Read/Cancel is not yet exposed. |
| Daemon | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Task bridge can start the resident daemon via a fixed `daemon start` invocation if the IPC endpoint is unavailable; full status/start/stop/logs controls remain missing. |
| Session | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Read-only Session status and Engine Stop are wired for the first Windows Task path; Pause/Resume/Reset and full reconnect lifecycle remain missing. CI/manual verification pending. |
| Event ingestion | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Current EventManager treats `events --jsonl` as a persistent stream. Engine v0.5.2 returns one-shot cursor batches; default off. |
| Live observation | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` (feature branch) | PR #25 adds a one-shot authenticated Engine v2 Observe bridge and explicit Capture UI. No streaming, capture persistence, or non-Windows transport is claimed. |
| Pointer / action / Guide | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine exposes guarded actions, release, wait, verify and annotation; Desktop has no safe typed integration. |
| Providers and five roles | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | CLI supports provider CRUD, route and test; Desktop only displays partial doctor facts. |
| Credentials | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | CLI supports list/set-via-stdin/remove; Desktop must not store or display secret values. |
| Voice diagnostics | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Engine exposes microphone list/test and voice run modes; current browser SpeechRecognition is not Engine voice integration. |
| Recording | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine supports start/status/stop, default off; no Desktop lifecycle bridge. |
| Memory | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` (feature branch) | PR #25 adds authenticated IPC v2 list/add/forget/reload plus an ephemeral UI, profile+revision-guarded deletion, and input validation. Engine's MemoryStore validation remains authoritative; full-document editing uses the Engine-configured external editor. CI and manual Windows verification are pending. |
| History | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine provides `history --days`; no Desktop bridge. |
| Usage | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine provides `usage --days`; no Desktop bridge. |
| Host connect | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Six-host allowlist and connect are implemented. |
| Host disconnect | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine provides disconnect; Desktop exposes connect only. |
| MCP tools and capabilities | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Engine exposes six MCP tools and capability negotiation; Desktop registers hosts but has no tool inspector. |
| Safety and review | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Engine owns Confirm, policy, app exclusions and physical takeover. Desktop must not duplicate or bypass those controls. |
| Runtime settings | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | Engine v2 exposes bounded RuntimeSettingsPatch; current prefs commands are UI-local preferences. |
| Safety policy editing | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Policy is in config v1 and requires restart; it is not a generic live toggle API. |
| Workspace redesign | N/A | `DESKTOP_PARTIAL` (feature branch) | PR #25 replaces the large Orb/Hero with a Task-first Workspace, horizontal Dock, context panels and recent activity; other workspaces still need detailed polish and responsive/manual QA. |
| Independent top-center Notch | N/A | `DESKTOP_PARTIAL` | Feature branch moves the separate Tauri window to top-center, adds compact/expanded/working sizes and removes Home duplication. Multi-monitor selection, fullscreen policy, focus verification and CI/manual tests remain. |
| Retro Digital Design System | N/A | `DESKTOP_BRIDGE_MISSING` | A consistent restrained visual system is not yet complete. |
| Command Palette / motion | N/A | `DESKTOP_BRIDGE_MISSING` | Keyboard workflow and motion system issue remains open. |

## PR #25 feature-branch progress (not merged; verification pending)

The table above is the `main` baseline. The following deltas exist only on
`work/engine-audit-spatial-workbench` and must not be presented as shipped
until PR #25 is merged and platform checks are complete.

| Area | Branch implementation | Remaining evidence / gap |
|---|---|---|
| Task / foreground agent | Windows-only bounded MessagePack IPC v2 using nonce-bound `PromptWithReport`; real outcome is returned; status and Stop commands are wired to the Engine; Home Workbench task composer is connected to this bridge. | Synchronous request/reply; no stable request-ID `shell_v1` Start/Read/Cancel; CI and manual Windows verification pending; no step-level progress. |
| Daemon / Session | Typed bridge and UI controls for Start/Status/Logs/Stop, Pause/Resume/Reset/Stop. | Need end-to-end lifecycle and safety/physical-takeover manual verification on Windows. |
| Event ingestion | Bounded one-shot cursor batches, dedupe and overrun/gap handling replace the long-lived process assumption. | Event buffer is default-off and v0.5.2 cannot reliably distinguish disabled from empty from this read path; manual reconnect/overrun verification pending. |
| Provider / Credential | Provider registry CRUD, route and test UI; named credential list/set/remove using stdin and never returning secret material. | Manual Windows and provider-specific tests; credential handling must be checked in logs/exports. |
| Host disconnect | Rust/Tauri/TypeScript/AppState disconnect path and confirmed UI action added; exact six-host allowlist reused. | Head-commit CI and real host-app registration-removal test pending. |
| Memory | Typed IPC v2 Read/Append/Forget/Reload bridge and a real profile Memory view; deletion requires the exact profile+revision snapshot; text is kept in view state and never persisted in Desktop history/preferences. | CI and Windows IPC/manual QA pending; no generic full-document replacement API in pinned Engine, so whole-document edits remain external. |
| Voice input diagnostics | Fixed, allowlisted `--json doctor --list-microphones` and `--json doctor --test-microphone[=<device>]` bridge with a real device selector and local three-second test metrics. | No persistent voice session, speech-to-text/transcription or spoken model response bridge; CI and Windows audio permission/device QA pending. |
| History / Usage | Typed, range-bounded Engine CLI bridge and Activity view for structured History and Usage data; History now supports metadata search and 20-record client-side pages after the bounded Engine response. | Engine v0.5.2 CLI exposes a day-range query, not cursor pagination; the Desktop page therefore bounds DOM rendering but cannot fetch older server-side pages. Usage is structured from reported fields; Windows data verification, result-volume behavior near the 1 MiB output cap and deeper filtering/pagination remain. |
| Recording | Explicit Engine-backed start/status/stop controls with confirmation; a native background status poll now drives a persistent REC/REC? indicator in the independent Dynamic Notch while the main window is hidden. | Windows QA for status transitions, protected pause, permissions and Notch visibility remains; polling is observational and does not control or restart recording. |
| Host registration | Connect and confirmed Disconnect actions for the exact six-host allowlist. | Manual verification that each host app removes/re-adds MCP registration is pending. |
| Retro Digital Design | Graphite/Cyan/Mint tokens, subtle technical grid, reduced glass/glow, Task-first Home layout and responsive styles. | Every page still needs detail-by-detail polish, accessible focus/contrast review, light/dark visual QA and manual responsive review. |
| Live observation | Explicit one-shot `Observe(CaptureRequest)` through authenticated Engine IPC v2; JPEG and typed bounds/monitor/active-window/pointer metadata returned to the Live workspace. | Latest-head CI and Windows capture/permission QA pending; no continuous stream or background capture; monitor preselection before the first frame and non-Windows transport remain incomplete. |
| Dynamic Notch | Separate top-center Tauri window, compact/expanded/working sizes and Home composer duplication removed. | Multi-monitor selection, fullscreen policy, all status states, focus behavior and manual Windows QA pending. |

## Security and integrity requirements

- No arbitrary shell or generic command IPC.
- Never put prompts, credentials or other sensitive values in process arguments.
- Credential set must use stdin or the Engine's protected local IPC; secret material must not enter logs, diagnostics, exports, crash reports, or persistent frontend state.
- Engine Confirm/HUD, physical takeover, app policy and protected-entry rules remain authoritative.
- UI state must come from Engine acknowledgements/status/events, not optimistic fake progress or timers.
- Event ring buffer is default-off. Distinguish disabled, empty, disconnected and overrun/gap states.
- Never report screenshots, pointer, model usage, cost, recording or Task success unless the Engine actually returned those values.
- Platform capability must be negotiated per session and host; Wayland currently has capture/input limitations.

## How to change a status

A feature can be upgraded from `DESKTOP_BRIDGE_MISSING` to `DESKTOP_PARTIAL` only when:
1. a typed and allowlisted Rust bridge exists;
2. frontend types and state handling exist;
3. unit/integration tests cover success and failure paths;
4. secrets and approval boundaries are tested; and
5. Windows end-to-end behavior is manually verified where Windows is the release platform.

Use `ENGINE_SUPPORTED` only to describe the upstream Engine; it is never a substitute for Desktop completion. Link evidence from the relevant issue/PR and `docs/windows-checklist.md`.
