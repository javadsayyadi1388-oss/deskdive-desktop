# Feature Coverage Matrix — SRS ⇄ Implementation

Maps the SRS (`srs.md`, §5 pages, §12 installer, §16 matrix, §17 acceptance)
to what DeskDive Desktop actually implements, where, and how it is tested.

**Honesty rule:** anything that depends on the real DeskDive engine is
**PARTIAL until it has been run against the engine on Windows**
(`docs/windows-checklist.md`). At the time of writing, the frontend is being
rebuilt from the original 14 pages into 6 sections plus a floating bar, the
Rust backend (`src-tauri/`) is being built against `docs/ipc-contract.md`, and
no Windows verification has happened yet. Statuses below must be upgraded only
with test evidence, never by assumption.

## Status legend (SRS §0.3)

| Status | Meaning |
|---|---|
| `EXISTING` | Capability exists in the engine and is usable as-is |
| `PARTIAL` | Capability exists but is incomplete, limited, or not yet verified end-to-end |
| `NEW_GUI` | New capability implemented in the GUI; needs no engine change |
| `WINDOWS_LIMITED` | Capability exists but is limited by Windows platform behavior |
| `UNSUPPORTED` | Not supported in this version; must be hidden or clearly disabled with a reason, never shown as working |

(SRS also defines `NEW_ENGINE`; anything needing new engine work is listed as
`UNSUPPORTED` here until the engine actually ships it.)

## Layout note: 14 SRS pages → 6 sections + floating bar

Per the technical plan (§4), the 14 SRS pages are grouped, not dropped:
Home (Dashboard), Live Desktop (+ Pointer Studio tab), Model & Voice
(AI Models + Voice Studio), Activity (Sessions + Monitoring + Memory),
Connections (Integrations + Automation), System (Safety Center + Diagnostics
+ Settings + About). The floating bar, tray icon, and global shortcut are the
primary surface (plan §5). The matrix below keeps the SRS page names so
coverage can be audited against the SRS directly.

## Matrix

| SRS area | Status | Implementation location | Engine dependency / limits | Test method |
|---|---|---|---|---|
| 5.1 Dashboard → Home | `PARTIAL` | Home section; facts from `extractFacts()` in `src/engine/adapter.ts` over `doctor --json` | Engine status, daemon/IPC/capture facts are real only via the bridge; token/cost usage is `UNSUPPORTED` (no engine data — never invented); recent sessions derive from the event stream only | Unit: `extractFacts`/`normalizeStatus` fixtures. Manual Windows: engine on/off states |
| 5.2 Live Desktop | `PARTIAL` | Live Desktop section; event timeline from `engine-event` stream | Screen preview, pointer position, monitor list, and approval requests all depend on engine data not yet verified on Windows; GUI never captures the screen itself (safety rule, IPC contract §9). Multi-monitor/DPI behavior is `WINDOWS_LIMITED` | Manual Windows only (capture, monitors, approval flow). Unit: `parseEventLine` |
| 5.3 Pointer Studio | `NEW_GUI` (presets/preview) + `PARTIAL` (on-desktop ring) | Live Desktop → Pointer tab; presets in frontend prefs | Preset editing and in-app preview are pure GUI. The target ring/click ripple on the real desktop must come from the engine HUD — GUI does not draw over the user's screen independently | Unit/screenshot for preview; manual Windows for the real ring before clicks |
| 5.4 AI Models → Model & Voice | `PARTIAL` | Model & Voice section; roles from `extractFacts().roles` (brain/motor/verify) | Role/provider/model/endpoint display comes from `doctor --json` (schema unverified). Provider editing and credential entry in the GUI are `UNSUPPORTED` by design — keys are managed by the engine, never stored by the GUI. Connection test = `doctor --json --auth` result | Unit: role extraction (array + map forms). Manual Windows: real roles, auth check |
| 5.5 Safety Center → System | `PARTIAL` | System section; policy/allow-deny display, security events from event stream | Confirm/approval itself is engine-side (local HUD) and is never bypassed or reimplemented in the GUI. Policy editing is `UNSUPPORTED` until the engine exposes a safe API. Emergency stop and physical takeover semantics are engine behavior, unverified on Windows | Manual Windows: high-impact action pauses at Confirm; takeover pauses automation; stop works. Unit: redaction |
| 5.6 Voice Studio → Model & Voice | `PARTIAL` / `WINDOWS_LIMITED` | Model & Voice → Voice tab; microphone/recording facts from `doctor --json` | Mic status is whatever doctor reports ("not reported" if absent). STT/TTS/realtime depend entirely on engine support and Windows audio permissions; no GUI-side audio pipeline is promised | Manual Windows: mic permission prompt, voice flow if engine supports it |
| 5.7 Automation → Connections | `PARTIAL` | Connections section; only the allowlisted commands in IPC contract §3–§4 | Arbitrary action catalog/execution from the GUI is `UNSUPPORTED` by design (allowlist only, no shell, no user argv). What runs is: probe, help, doctor, doctor+auth, self-check, connect | Unit: allowlist constants. Rust tests: argv mapping. Manual Windows: each command's real output |
| 5.8 Sessions → Activity | `PARTIAL` | Activity → Sessions tab; derived from `engine-event` stream and run history | No engine session-history API in the current contract; sessions shown are those observed live by the GUI. Recording control is `UNSUPPORTED` until the engine exposes it | Manual Windows: run a task, see session + events; engine disconnect mid-session |
| 5.9 Memory → Activity | `UNSUPPORTED` | Activity → Memory tab (honest empty/disabled state with reason) | The IPC contract has no memory command; browsing/editing engine memory would need new engine support. Must not show fabricated memory entries | UI check: disabled state explains why; revisit only with a real engine API |
| 5.10 Integrations → Connections | `PARTIAL` | Connections section; `engine_connect` for the 6 hosts in `CONNECT_HOSTS` | MCP registration for claude-code, codex, opencode, cursor, antigravity, github-copilot via `connect <host>`; result shown is the engine's real output. MCP tool browser / server management beyond connect is `UNSUPPORTED` in this contract | Unit: exact `CONNECT_HOSTS`. Manual Windows: connect one host end-to-end, verify in that host |
| 5.11 Monitoring → Activity | `PARTIAL` (+ `NEW_GUI` export) | Activity → Events tab; `start_events`/`stop_events` + `engine-event` | Live events are real only via the bridge; disconnect must surface as an error, not silence. Filtered, redacted log/diagnostics export is GUI-side (`redact`/`redactValue`) | Unit: `parseEventLine`, redaction. Manual Windows: stream start/stop, kill engine mid-stream |
| 5.12 Settings → System | `NEW_GUI` | System section; frontend prefs (language, theme, engine path, shortcut, pointer preset) | Appearance/language/path settings are GUI-local. Raw engine config editor and config backup/restore are `UNSUPPORTED` (no safe engine API in contract); settings that need an engine restart must say so | UI/screenshot both languages/themes; manual Windows: engine path override + re-probe |
| 5.13 Diagnostics → System | `PARTIAL` (+ `NEW_GUI` export) | System section; `doctor`, `doctor_auth`, `self_check` kinds; checks from `extractFacts().checks` | Checks are only as real as `doctor --json` (schema unverified); missing data shows "not reported", never a fake pass. Redacted report export is GUI-side | Unit: `extractFacts` incl. null-doctor case. Manual Windows: compare GUI checks vs raw doctor JSON |
| 5.14 About & Updates → System | `NEW_GUI` / `PARTIAL` | System section; GUI version + engine version from `probe` (`parseVersion`) | Version display is real via probe. In-app auto-update is `UNSUPPORTED` in this version; update = download a new installer and verify its SHA256 | Unit: `parseVersion`. Manual: version matches `deskdive --version` |
| Floating bar + tray + global shortcut (plan §5) | `PARTIAL` / `WINDOWS_LIMITED` | Separate Tauri window + tray (backend `bar.rs`/`tray.rs` per plan) | Always-on-top transparent window, focus behavior, `Ctrl+Alt+G` default shortcut, `Esc` hide, idle collapse to orb — all Windows-behavior-sensitive and unverified until run on Windows. Confirm buttons in the bar reflect engine state; they do not replace the engine HUD | Manual Windows checklist: open/close, focus not stolen, Esc, shortcut, stop, fullscreen-app behavior |
| First-run onboarding (plan §8) | `NEW_GUI` / `PARTIAL` | Frontend flow over `probeEngine` + doctor facts | Steps are GUI; engine detection, model test, and the safe trial task depend on the real engine. Must end at a ready bar or name the exact stuck step | Manual Windows on a clean profile, engine present and absent |
| Installer (SRS §12) | `PARTIAL` | Tauri NSIS bundle (`src-tauri/tauri.conf.json` per plan); `scripts/package-zip.*` for source zip | NSIS installer must not require Node/Rust on the user machine. Engine is detected or installed separately from the official source — no unofficial download. **Unsigned**: SmartScreen will warn; SHA256 is published instead (see `docs/install-fa.md`). Upgrade/repair/uninstall and user-data preservation are unverified until the Windows checklist runs | Manual Windows: install, first run, upgrade, uninstall, data preserved. Script: zip contents + SHA256 |
| i18n / RTL (SRS §4, §6) | `NEW_GUI` | Frontend language prefs; bundled fonts (Vazirmatn body, Aref Ruqaa headings, Inter Latin) with OFL licenses in `src/assets/fonts/` | Persian (RTL) and English (LTR), light/dark themes. Paths/commands/model IDs stay LTR islands. No engine dependency | Screenshot pass: every section × fa/en × light/dark; RTL layout check |
| Safety, cross-cutting (SRS §0.5, §7, §8.4) | `PARTIAL` | IPC allowlist (`docs/ipc-contract.md` §9), `redact`/`redactValue` in `adapter.ts`, minimal Tauri capabilities | Redaction and frontend host validation are implemented and unit-tested. Backend allowlist enforcement, timeouts/kill, output caps, discovery validation, and minimal permissions are backend requirements pending Rust review + Windows tests. Confirm bypass: none by design | Unit: redaction suite. Rust tests: allowlist/timeout/caps. Manual Windows: confirm gate, disconnect, secret-free export |

## Explicitly unsupported (must stay hidden or disabled with a reason)

- Token/cost usage figures (no engine data source).
- GUI-side API-key entry/storage; provider editing.
- Arbitrary command/action execution from the GUI (allowlist only).
- Memory browsing/editing; MCP tool browser; raw engine config editor.
- In-app auto-update.
- Any macOS-only engine capability presented as a Windows feature.

## How to upgrade a status

1. Run the relevant test method above and record the evidence (command output,
   screenshot, or Windows checklist result) — SRS §14 progress reporting.
2. For engine-dependent rows, evidence must come from the real engine on
   Windows, not from fixtures or the browser build.
3. Update this matrix and `docs/ipc-contract.md` in the same change if the
   contract moved.
