# DeskDive Desktop — Rust backend (Tauri 2)

Implements the IPC contract in `../src/engine/adapter.ts` exactly. The
frontend uses `window.__TAURI__.core.invoke` / `window.__TAURI__.event.listen`,
so `tauri.conf.json` sets `app.withGlobalTauri = true`.

## Commands

| Invoke | Args | Returns |
| --- | --- | --- |
| `engine_run` | `{ kind, configuredPath }`, kind ∈ `probe\|help\|doctor\|doctor_auth\|self_check`, `configuredPath` string or `null` | `{ kind, ok, code, stdout, stderr, durationMs, timedOut }` |
| `engine_connect` | `{ host, configuredPath }`, host ∈ `claude-code\|codex\|opencode\|cursor\|antigravity\|github-copilot` | same shape, `kind` = `connect:<host>` |
| `start_events` | `{}` | `Ok` or error string; then `engine-event` events |
| `stop_events` | `{}` | `Ok` |
| `prefs_get` | `{}` | prefs object |
| `prefs_set` | `{ prefs }` | the sanitized prefs object that was saved |

`engine-event` payloads: `{ line }` per stdout line of
`deskdive events --jsonl`, then `{ line: "", done: true, error? }`.
An explicit `stop_events` (or a restart via `start_events`) does **not**
emit `done` for the old stream, so the frontend never tears down a fresh
stream by mistake.

Notes for the frontend:

- `start_events` takes no path (per contract). It uses the last
  `configuredPath` seen by `engine_run`/`engine_connect`, then the
  `enginePath` pref, then standard discovery.
- Probe success appends `DeskDive at <path>` to stderr (the path that
  actually ran); engine-missing failures have `code: null` and
  `ENGINE_NOT_FOUND` in stderr.
- Tray **Mute** emits `bar-mute` with `{ "muted": bool }` to the `bar`
  window only. Ctrl+Alt+G toggles the bar. Closing the main window hides
  it to the tray; Quit is in the tray menu.
- Bar window: label `bar`, `index.html#/bar`, 560×180, transparent,
  always-on-top, undecorated, skip-taskbar, initially hidden, shown
  bottom-center of the primary monitor. Main window: label `main`,
  1280×800.

## Safety rules

- Allowlist only: kind → argv is fixed in `src/engine/runner.rs`, hosts in
  `src/engine/connect.rs`. User input never becomes an argument.
- `std::process::Command` with separated argv, never a shell, stdin null,
  no console window on Windows. Batch shims (`.bat`/`.cmd`) are rejected
  during discovery.
- Timeouts: 15 s (30 s for `self_check` and `connect`); the child is
  killed and reaped, `timedOut: true`.
- stdout/stderr capped at 1 MiB each with a `[output truncated at 1 MiB]`
  marker; event lines capped at 256 KiB.
- Engine discovery order: configured path → beside the app exe
  (`deskdive.exe`, `engine/deskdive.exe`) →
  `%LOCALAPPDATA%\DeskDiveDesktop\engine\deskdive.exe` → `PATH`.
- Prefs: `%APPDATA%\DeskDiveDesktop\prefs.json`, versioned wrapper,
  atomic tmp+rename write, secret-looking keys stripped before saving.
- At most two concurrent engine runs; the event stream is separate and
  restart-safe (no leaked child).

## Build & test

```powershell
# Windows (target platform) — from the project root
npm install
npm install -D @tauri-apps/cli   # once, if not already present
npx tauri dev                    # dev: Vite on :5173 + desktop shell
npx tauri build                  # NSIS installer in src-tauri/target/release/bundle/nsis/
```

```bash
# Headless engine-logic tests (no WebKitGTK needed)
cd src-tauri
cargo test --no-default-features

# Full check incl. GUI (Linux needs libwebkit2gtk-4.1-dev etc.)
cargo check
cargo test
```

The `gui` Cargo feature (default) gates Tauri so the pure engine logic
stays testable anywhere. The shipped app is always built with default
features. Icons in `icons/` are generated placeholders (teal orb);
replace with final artwork before release.
