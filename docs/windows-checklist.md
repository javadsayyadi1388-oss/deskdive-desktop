# Windows Build & Manual QA Checklist

For the person running this on a real Windows 10/11 x64 machine. This is the
only way the engine-dependent features stop being "PARTIAL"
(`docs/feature-coverage.md`): everything below is currently **unverified on
Windows**.

Work top to bottom, tick boxes, and report results with the template at the
end. Paste exact error text when something fails — do not paraphrase errors.

---

## 1. Install build prerequisites (one time)

You need three toolchains to *build* the app. End users of the installer need
none of them.

### 1.1 Node.js LTS

Install from <https://nodejs.org> (LTS, x64), then verify in a **new**
PowerShell window:

```powershell
node --version   # expect v20+ or v22+
npm --version
```

### 1.2 Rust (stable, MSVC)

Install via <https://rustup.rs> (download `rustup-init.exe`, accept defaults),
then verify in a **new** PowerShell window:

```powershell
rustc --version
cargo --version
rustup show      # default toolchain should be stable-x86_64-pc-windows-msvc
```

### 1.3 Microsoft C++ Build Tools

Install "Build Tools for Visual Studio" from
<https://visualstudio.microsoft.com/visual-cpp-build-tools/> and select the
**"Desktop development with C++"** workload (includes the MSVC compiler and
Windows SDK). This is required by Tauri/Rust on Windows; without it the build
fails at link time.

### 1.4 WebView2

Preinstalled on up-to-date Windows 10/11. If the built app opens a blank
window, install the Evergreen Runtime from Microsoft's WebView2 page.

### 1.5 DeskDive engine

Install the engine from the official source only:
<https://github.com/lymvista/DeskDive/releases>. Then verify:

```powershell
deskdive --version
deskdive --help
```

If `deskdive` is not on `PATH`, note the full path to `deskdive.exe` — you
will enter it in the app's Settings (engine path) and in your report.

> 🔐 Before sharing any engine output (especially `doctor --json --auth`),
> remove tokens/keys. The app redacts its own exports, but raw terminal
> output is not redacted.

---

## 2. Get the source and install JS dependencies

Unzip the source package (or clone), then in PowerShell:

```powershell
cd path\to\deskdive-desktop
npm install
```

Verify the frontend alone first (fast, catches most breakage):

```powershell
npm test          # Vitest unit tests — expect all green
npm run build     # tsc --noEmit + vite build — expect success, dist\ created
npm run dev       # optional: browser preview at http://localhost:5173
                  # (no engine in browser; must show honest disconnected state)
```

## 3. Add the Tauri CLI and build the installer

`@tauri-apps/cli` is a dev dependency of the build, not of the shipped app.
If it is not already in `package.json`, add it:

```powershell
npm install -D "@tauri-apps/cli@^2"
```

Optionally add a script so `npm run tauri ...` works — in `package.json`
under `"scripts"` add `"tauri": "tauri"`. Without the script, use `npx tauri`
in place of `npm run tauri` below.

Build (first build compiles all Rust dependencies; expect several minutes):

```powershell
npm run tauri build
```

### Where the outputs land

```text
src-tauri\target\release\deskdive-desktop.exe                  <- the app binary
src-tauri\target\release\bundle\nsis\*-setup.exe               <- NSIS installer (share this)
```

(Exact installer filename includes product name and version from
`src-tauri\tauri.conf.json`.)

Compute the installer's SHA256 for publishing next to the download:

```powershell
Get-FileHash src-tauri\target\release\bundle\nsis\*-setup.exe -Algorithm SHA256
```

The installer is **unsigned**, so SmartScreen will warn on other machines;
that is expected for now and documented in `docs/install-fa.md`. Do not
"fix" it by disabling SmartScreen globally.

### If the build fails

Report: the exact command, the last ~50 lines of output, and
`node --version`, `rustc --version`, and whether the C++ workload is
installed. Common causes: missing C++ Build Tools, `src-tauri` not present
in the source package, or a Rust version older than the crate requires
(`rustup update`).

---

## 4. Manual QA checklist

Install from the NSIS installer (not just the raw `.exe`) on a machine/profile
without Node/Rust in `PATH` if possible. Tick each item; note exact behavior
when it differs.

### Install & first run

- [ ] Installer runs; SmartScreen warning appears (unsigned) and
      **More info → Run anyway** proceeds.
- [ ] App appears in Start menu as **DeskDive Desktop** and launches without
      Node/Rust installed.
- [ ] First-run onboarding walks through: welcome → engine detection →
      model → permissions → safe trial task → floating bar appears.
- [ ] With the engine **not installed**: onboarding/app says the engine was
      not found, offers official install guidance + re-check, and shows **no**
      fake status/sample data.
- [ ] With the engine installed: version shown in the app matches
      `deskdive --version`; executable path shown is correct.
- [ ] Settings → engine path: entering the full `deskdive.exe` path manually
      and re-checking connects successfully.

### Floating bar, tray, shortcut

- [ ] Dynamic Notch appears top-center on the selected display, always on
      top, and does **not** steal focus at startup or during idle polling.
- [ ] `Ctrl+Alt+G` shows/hides the bar from inside another app.
- [ ] `Esc` hides the bar.
- [ ] Bar collapses to the state orb when idle; orb/tray color matches state
      (ready / listening / working / waiting-for-confirm / error).
- [ ] Tray menu items each work; note that tray mute is a Desktop-local
      preference and does not prove Engine mute state.
- [ ] With multiple displays, choose each display from the Notch selector;
      it remains centered on the selected display after resize and restart.
- [ ] Compact and expanded Notch both show a red **REC** indicator while the
      Engine reports recording/protected_paused/stopping.
- [ ] Minimize or hide the main window while recording: REC remains visible
      in the independent Notch; stop recording and confirm the indicator clears.
- [ ] Make recording status unavailable after a previously active state:
      Notch shows **REC?**, not a false stopped/idle state; when Engine reports
      idle again, REC? clears.
- [ ] Bar over a fullscreen app/game: note behavior (visible? focus issues?).

### Engine behavior & safety gate

- [ ] Home status line and System → Diagnostics checks match raw
      `deskdive doctor --json` output (spot-check daemon, capture, HUD,
      models). Save a **redacted** copy of the doctor JSON for the parser
      tests — this verifies the schema assumption.
- [ ] Self-check from Diagnostics runs and shows the engine's real result.
- [ ] A safe task with Engine execution mode set to a non-applying mode
      changes nothing on the desktop. (There is no Desktop-local Show/Do
      mode; execution mode is Engine-owned.)
- [ ] A high-impact task pauses at the engine's Confirm (HUD) and does
      nothing until approved; rejecting it does nothing. Physical takeover
      may require local resume in the Engine HUD; Desktop cannot clear it.
- [ ] Target ring is shown on the real desktop before a click.
- [ ] **Stop** button during a task stops it; held keys are released.
- [ ] Physical takeover: moving the mouse/typing during a task pauses
      automation.
- [ ] Activity → Events shows live events while a task runs; stopping the
      stream works; restarting it works (no duplicate/dead stream).
- [ ] Kill/close the engine mid-stream: UI shows a clear disconnect error
      (not silence, not a freeze) and recovers via re-check after restart.
- [ ] Connections: connect **one** host (e.g. Claude Code or Codex) and
      verify registration inside that host; result shown matches reality.
- [ ] Models → Providers: add, edit, test, route and remove a test provider;
      provider endpoints with URL user-info or secret query parameters are
      rejected with guidance to use an Engine credential.
- [ ] Models → Credentials: store a test secret; the field clears on success
      and failure; only names appear after refresh; remove the test credential.
- [ ] Credential and provider responses redact keys in camelCase, snake_case
      and kebab-case, plus URL user-info and secret query values.
- [ ] Activity → History: load a long range, search by state, session,
      generation, turn and action; page forward/back; filtering resets the page
      and empty matches show a no-results state.
- [ ] Activity → Recording: controls stay disabled until Engine reports a
      known state; start/stop both require confirmation and the status follows
      Engine responses (not optimistic UI state).
- [ ] Diagnostics/log export contains **no** tokens, keys, or passwords
      (search the exported file for `sk-`, `Bearer`, `api_key`).

### Language, theme, settings

- [ ] Persian UI is fully RTL; paths/commands/model names stay LTR and
      readable; no clipped or overlapping text in any of the 6 sections.
- [ ] English UI is fully LTR; switching language needs no restart (or says
      if it does).
- [ ] Light and dark themes both look correct in all 6 sections + bar.
- [ ] Settings persist across app restart (language, theme, engine path,
      shortcut, pointer preset).

### Upgrade & uninstall

- [ ] Installing a newer build over the old one keeps settings.
- [ ] Uninstall via Settings → Apps removes the app; note whether user data
      under `%APPDATA%\DeskDiveDesktop` remains (expected) and whether the
      engine is untouched (expected).

---

## 5. How to report results

Send back this block, filled in. Exact outputs beat summaries.

```text
Windows version:            (e.g. Windows 11 23H2 x64)
Node / npm:                 (node --version / npm --version)
Rust:                       (rustc --version)
Engine version + path:      (deskdive --version output; full path if not on PATH)
npm test:                   PASS (n tests) / FAIL (paste output)
npm run build:              PASS / FAIL (paste last 50 lines)
npm run tauri build:        PASS / FAIL (paste last 50 lines)
Installer file + SHA256:    (filename, size, hash)
Manual QA:                  (list of checklist items that FAILED or behaved
                             differently, with exact messages/screenshots;
                             "all passed" if none)
Doctor JSON schema:         (attach redacted `deskdive doctor --json` output)
Notes:                      (anything surprising: focus, SmartScreen,
                             antivirus, performance)
```

Screenshots of the floating bar and each section in Persian + English, light +
dark, are the fastest way to catch layout regressions — attach them if you can.

### Added 2026-12-29 (hardening pass; run only after issues are declared done)

> Owner instruction: do not build an installer until the issues are
> finished. This checklist is for that later QA run, not an instruction to
> build now.

- [ ] Host connect: outcome wording matches reality for first connect
      (registered), repeat connect (entry already existed, kept as-is), and
      disconnect of a customized entry (may remain; UI must not claim removed).
      After app restart, no registration badge is shown as current status.
- [ ] Double submit: submit a task from the main window and the Notch at the
      same time; exactly one runs, the other gets a clear busy error.
- [ ] Stop mid-task: Notch does not show paused before the Engine
      acknowledges; final state comes from the Engine outcome.
- [ ] Events with `[session_events]` disabled: stream reports disabled/empty
      instead of claiming live forever. Restart the daemon mid-stream: stream
      re-bootstraps without duplicates or a dead cursor. Generate >4096
      events: stream pages instead of dying.
- [ ] Recording status unavailable at app start: Notch shows REC? (unknown),
      never idle, until the Engine reports a known state.
- [ ] Memory list and runtime settings with daemon stopped: panels report
      daemon not running and do **not** start it; explicit Daemon Start works.
- [ ] Credential overwrite of an existing name requires confirmation.
- [ ] History/Usage: changing day range clears previous range data; usage
      with unknown pricing is never presented as a complete total.
- [ ] Safety tab shows no local presets; changing Engine runtime settings
      (mode/pacing/HUD/mute) reflects Engine acknowledgement only.
- [ ] Keyboard: Ctrl+K / Ctrl+, / Ctrl+R do nothing in the Notch window or
      while a dialog/palette is open; confirm dialog traps Tab and Escape
      cancels.
