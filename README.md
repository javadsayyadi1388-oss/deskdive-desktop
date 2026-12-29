# DeskDive Desktop

A local-first desktop GUI for the [DeskDive](https://github.com/lymvista/DeskDive)
desktop agent engine — floating command bar, tray icon, global shortcut, and a
six-section main window (Home, Live Desktop, Model & Voice, Activity,
Connections, System), in Persian (RTL) and English (LTR), light and dark.

**One installer per platform (Windows v0.0.3):** Windows NSIS `.exe`, macOS
(Apple Silicon + Intel) `.dmg`, Linux `.AppImage`/`.deb` — each bundles the
official DeskDive engine (pinned v0.5.2, MIT OR Apache-2.0, SHA-256 verified
at build time by `scripts/fetch-engine.mjs`) as a Tauri sidecar, so no
separate engine install is needed. Engine discovery prefers the bundled
binary; a configured path / `PATH` install is only a fallback.

The Windows NSIS installer also embeds Microsoft's Evergreen WebView2 offline installer (Tauri `offlineInstaller` mode), so setup does not need internet access to install the WebView2 Runtime when it is missing. Expect roughly 127 MB of additional installer size compared with the online-bootstrapper build.

The GUI does not reimplement the engine and never bypasses its safety model:
high-impact actions still pause at the engine's own local Confirm HUD, and the
only commands the GUI can run are a small allowlist executed by the Rust
backend without a shell (see [`docs/ipc-contract.md`](docs/ipc-contract.md)).

> ⚠️ **Status — read this first.** This is a work in progress. The frontend
> and unit tests run today; the Tauri/Rust backend and NSIS installer are
> being built against the IPC contract, and **nothing engine-dependent has
> been verified against the real DeskDive engine on Windows yet**. Until
> [`docs/windows-checklist.md`](docs/windows-checklist.md) has been run on a
> Windows machine, treat every engine-dependent feature as PARTIAL
> ([`docs/feature-coverage.md`](docs/feature-coverage.md) is the honest
> matrix). The installer is currently **unsigned**, so SmartScreen will warn;
> verify the published SHA256 before installing
> ([`docs/install-fa.md`](docs/install-fa.md)).

## Typography

The interface uses the locally bundled **Mikhak Variable** semi-handwritten typeface for Persian and Latin UI text. It is licensed under SIL Open Font License 1.1; see `src/assets/fonts/OFL-Mikhak.txt`. Technical command output keeps a system monospace stack for legibility.

## Architecture

```text
┌──────────────────────────────────────────────────────────────┐
│ Windows                                                      │
│  Floating bar (always-on-top)      Main window (6 sections)  │
│  └──────────────┬──────────────────────┬───────────────────┘ │
│                 │  React 19 + TypeScript + Vite              │
│                 │  src/engine/adapter.ts (IPC client)        │
│                 ▼  Tauri IPC: invoke / event                 │
│  Rust backend (src-tauri)                                    │
│    engine discovery · allowlisted runner (timeouts, caps)    │
│    events --jsonl streaming · MCP connect · tray · bar       │
│                 │  std::process::Command, separate argv,     │
│                 │  no shell, allowlist only                  │
│                 ▼                                            │
│  deskdive[.exe] (engine, bundled as sidecar; official    │
│  releases) — daemon, HUD, Confirm, capture, input            │
└──────────────────────────────────────────────────────────────┘
```

- **Frontend** (`src/`): React + TypeScript. All engine access goes through
  `src/engine/adapter.ts`; pure parsing/redaction helpers live there and in
  `src/engine/format.ts` and are unit-tested. In a plain browser there is no
  bridge, so the UI shows an honest disconnected state — no sample data is
  presented as live.
- **Backend** (`src-tauri/`, Tauri 2 + Rust): discovers `deskdive.exe`, runs
  only the allowlisted commands, streams `events --jsonl` line by line, and
  owns the floating-bar window, tray, and global shortcut.
- **Engine**: DeskDive itself (audited at v0.5.2), installed separately from
  the [official releases](https://github.com/lymvista/DeskDive/releases).
  The GUI stores no API keys; credentials stay with the engine.

The exact frontend⇄backend contract — command kinds, connect hosts, event
payload, result shape, argv allowlist, timeouts/caps, safety rules — is
[`docs/ipc-contract.md`](docs/ipc-contract.md). Both sides are developed
against it; changing it means changing that doc, both implementations, and
the tests together.

## Development

Prerequisites: Node.js LTS. (Rust + C++ Build Tools are only needed for the
desktop build below.)

```bash
npm install
npm run dev        # Vite dev server (browser; disconnected state, no engine)
npm test           # Vitest unit tests (tests/)
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + production frontend build into dist/
```

## Desktop build (Windows)

Full step-by-step, including prerequisites (Rust via rustup, Microsoft C++
Build Tools, WebView2) and the manual QA checklist:
[`docs/windows-checklist.md`](docs/windows-checklist.md). Short version:

```powershell
npm install
npm install -D "@tauri-apps/cli@^2"   # if not already in package.json
npm run tauri build                    # or: npx tauri build
```

The NSIS installer lands in
`src-tauri\target\release\bundle\nsis\*-setup.exe`. Publish its SHA256 next to
the download (`Get-FileHash ... -Algorithm SHA256`).

## Source package

Clean source zip (excludes `node_modules`, `dist`, Rust `target`, `.git`),
with SHA256 printed:

```bash
scripts/package-zip.sh        # Linux/macOS
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\package-zip.ps1   # Windows
```

## Documentation

| Doc | What |
|---|---|
| [`docs/ipc-contract.md`](docs/ipc-contract.md) | Exact frontend⇄Rust⇄engine contract |
| [`docs/feature-coverage.md`](docs/feature-coverage.md) | SRS feature matrix with honest statuses |
| [`docs/install-fa.md`](docs/install-fa.md) | راهنمای نصب روی ویندوز (Persian) |
| [`docs/usage-fa.md`](docs/usage-fa.md) | راهنمای استفاده (Persian) |
| [`docs/windows-checklist.md`](docs/windows-checklist.md) | Windows build commands + manual QA + how to report |

## Safety principles

1. Allowlisted commands only; separate argv; never a shell; no user input in
   argv (the single variable is the MCP host, from a six-value allowlist).
2. The engine's Confirm/HUD approval is never bypassed or reimplemented.
3. No secrets in the GUI: keys live in the engine; diagnostics/log exports
   are redacted before download or copy.
4. Honest state: missing engine or missing data is shown as such — no sample
   data, no invented status, no presumed success.
