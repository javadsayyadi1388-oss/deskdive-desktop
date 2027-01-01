# Feature coverage — Engine v0.6.0-rc1 ⇄ Desktop v0.0.4

Engine v0.6.0-rc1 (2027-01-01, tag commit `02b6e21`) is a clean rebuild and a
**release candidate, not a stable release**. It replaced the v0.5.2 line with
breaking changes: config `version = 3`, and removal of the `daemon`, `ui`,
`register`, `uplink`, `bench`, `config`, `watch`, `profiles`, `models`,
`check` and `install-service` commands — plus, in practice, the daemon/IPC-v2
shell, the `events` stream, and the `provider` / `credential` / `history` /
`usage` / `memory` / `session` CLI groups Desktop v0.0.3 used. The remaining
CLI is exactly 11 subcommands: `run`, `plan`, `guide`, `agent`, `mcp`,
`connect`, `disconnect`, `stop`, `doctor`, `self-check`, `record`.

This matrix separates Engine availability from Desktop implementation. Nothing
below has been verified against the real Engine on Windows yet; unit tests use
fixtures taken from the tagged upstream source.

## Status legend

| Status | Meaning |
|---|---|
| `ENGINE_SUPPORTED` | Available in the pinned Engine v0.6.0-rc1. |
| `DESKTOP_PARTIAL` | A subset is exposed, or runtime behavior is not verified end-to-end. |
| `DESKTOP_BRIDGE_MISSING` | Engine surface exists; Desktop has no typed bridge/UI for it. |
| `NOT_SUPPORTED` | Removed/not provided by Engine v0.6.0-rc1. UI explains why; no dead controls. |
| `PLATFORM_LIMITED` | Behavior varies by OS/display backend. |

## Current matrix

| Area | Engine v0.6.0-rc1 | Desktop v0.0.4 | Implementation / gap |
|---|---|---|---|
| Version, help | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Allowlisted `--version`, `--help`; help lists the 11 subcommands. |
| Doctor | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `--json doctor [--auth]`; facts parsed from the v0.6 report (`config`, `credentials_ok`, `display`, `audio`, `ffmpeg`). Real Windows values unverified. |
| Self-check | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `--json self-check` (capture/overlay/release). |
| Task (run/plan/guide) | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | One-shot `--json run\|plan\|guide -t <prompt>`, single-flight, RunReport parsed (text/speech/turns/effect dispositions; raw effect payloads never forwarded). **Prompt travels as argv** — v0.6 has no non-argv channel; UI warns, cap 8 KiB, prompt never logged/echoed. No live progress/status (no status API). Windows QA pending. |
| Stop / takeover | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `--json stop` wired (Home, Activity, Notch, palette); no-listener reply distinguished from a session stop. Physical takeover is Engine-owned. |
| Host connect/disconnect | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | Seven-host allowlist (adds `gemini-cli`); v0.6 `{outcome,path}` JSON parsed strictly. No host-status read API — badges are last-action only. |
| MCP config print | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `mcp --print-config` in Connect → Engine commands. |
| MCP tools (6) | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | `desktop_observe`, `desktop_act`, `overlay_annotate`, `session_status`, `session_resume`, `session_stop` are for connected coding agents. Desktop does not spawn a general MCP session of its own. |
| Agent launch | `ENGINE_SUPPORTED` | `DESKTOP_BRIDGE_MISSING` | `agent <cli>` needs inherited stdio; not a GUI surface. Connect a host instead. |
| Recording | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | One-shot `--json record -o <Videos/…mp4> --duration-secs 1–60 --fps 1–30` via system ffmpeg; output path chosen natively. No start/status/stop lifecycle, no REC indicator (no status API). ffmpeg presence shown from doctor. |
| Live observation | `ENGINE_SUPPORTED` (in-session / MCP) | `DESKTOP_BRIDGE_MISSING` | IPC observation removed; Live tab explains and shows doctor display/capture readiness. Pointer Studio remains a labeled local preview. |
| Providers / routing | Config v3 only | `NOT_SUPPORTED` (CLI removed) | Providers tab explains `[providers.*]` + `[routing]` topology (`brain_only`/`split`/`full_duplex`/`hybrid`) with a snippet; Desktop never writes the config file. |
| Credentials | Config v3 `api_key_env` | `NOT_SUPPORTED` (CLI removed) | Credentials tab explains env-name references; `doctor --auth` reports presence only. Desktop never holds a secret value. |
| Voice | Topology (`full_duplex`/`hybrid`) | `NOT_SUPPORTED` (mic CLI removed) | No microphone list/test in v0.6. Voice tab explains realtime providers; Notch dictation is browser Web Speech, labeled as such. |
| Memory | Internal only | `NOT_SUPPORTED` | No memory CLI/IPC surface; Memory tab explains. |
| History / usage | Removed | `NOT_SUPPORTED` | Activity shows only commands run from this window; no token/cost estimates. |
| Event stream | Removed | `NOT_SUPPORTED` | Monitoring tab explains; nothing simulated. |
| Daemon / session control | Removed (no daemon) | `NOT_SUPPORTED` | No pause/resume/reset/status. Sessions are one-shot; stop + takeover only. |
| Runtime settings | Config v3 `[control]`/`[ui]`/`[boundaries]` | `NOT_SUPPORTED` (live API removed) | Settings tab shows the exact config shape; applies at next session start. |
| Safety boundaries | `ENGINE_SUPPORTED` | `DESKTOP_PARTIAL` | `[boundaries]` private/blocked apps/regions; no confirmation popups, no implicit password-manager lockouts in v0.6. Desktop does not edit policy. |
| Config migration | `version = 3` required | `DESKTOP_PARTIAL` | UI/docs warn to back up v0.5.x config; Desktop never writes a v1 config. Doctor reports config ok/detail. |

## Security and integrity requirements

- No arbitrary shell or generic command IPC; closed argv allowlists only.
- The task prompt is the sole user input in argv (Engine v0.6 constraint),
  capped at 8 KiB, warned about in the UI, and never logged, echoed in
  errors, or stored in Desktop history/preferences.
- Secrets never enter Desktop: config references them by `api_key_env` name;
  diagnostics/exports are redacted before display or download.
- Engine boundaries and instant physical takeover remain authoritative.
- UI state comes from Engine replies, not optimistic fake progress. Removed
  features say why; unknown is shown as unknown.
- Never report capture, recording, task success, or credential presence
  unless the Engine actually returned it.

## How to change a status

Upgrade a row only with: a typed allowlisted Rust bridge, frontend types and
state handling, unit tests for success/failure, and manual Windows
verification against the real Engine (see `docs/windows-checklist.md`).
