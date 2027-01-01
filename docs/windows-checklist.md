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

## 4. Manual QA checklist (Engine v0.6.0-rc1 / Desktop v0.0.4)

Install from the NSIS installer (not just the raw `.exe`) on a machine/profile
without Node/Rust in `PATH` if possible. Tick each item; note exact behavior
when it differs. The bundled Engine is a **release candidate**; config must be
`version = 3` (back up any v0.5.x `deskdive.toml` first).

### Install & first run

- [ ] Installer runs; SmartScreen warning appears (unsigned) and
      **More info → Run anyway** proceeds.
- [ ] App appears in Start menu as **DeskDive Desktop** and launches without
      Node/Rust installed.
- [ ] First-run onboarding: welcome → engine detection → model (config v3) →
      permissions → safe Plan trial task → floating bar.
- [ ] Engine version shown matches `deskdive --version` (**0.6.0-rc1**) and
      the executable path shown is the bundled sidecar.
- [ ] With an old `version = 1` config present: doctor reports config not ok
      with a clear detail; after migrating to `version = 3`, doctor passes.
- [ ] Settings → engine path override still works.

### Floating bar, tray, shortcut

- [ ] Dynamic Notch top-center on the selected display, always on top, does
      not steal focus at startup.
- [ ] `Ctrl+Alt+G` shows/hides; `Esc` collapses.
- [ ] Notch task submit runs one task; a second submit (main window + Notch)
      gets a clear busy error. The argv-visibility warning is shown.
- [ ] Notch Stop during a task stops it; held keys are released.
- [ ] No REC/REC? indicator is shown (Engine v0.6 has no recording status).
- [ ] Tray menu items work; tray mute is Desktop-local (browser dictation).
- [ ] Multi-display Notch selection persists after restart.

### Engine behavior & safety

- [ ] System → Diagnostics facts match raw `deskdive --json doctor` output
      (config, credentials, display, capture, audio, ffmpeg). Save a
      **redacted** doctor JSON for parser tests.
- [ ] `doctor --auth` with a missing `api_key_env` variable fails clearly
      (config and/or credentials not ok); with it set, credentials are
      reported present. This is a presence check only, not an endpoint
      probe. No secret value appears anywhere.
- [ ] Self-check runs and shows the Engine's real JSON fields. Note
      `capture_ok:false` alone may still exit 0 upstream; the UI must not
      present that as a full pass.
- [ ] **Plan** task changes nothing on the desktop; **Guide** only overlays;
      **Run** acts. Outcome badge/meta (mode, topology, turns, effects)
      matches the Engine report.
- [ ] No confirmation popup appears; moving the mouse / pressing a key
      during a Run task takes over instantly and releases held inputs.
- [ ] A `[boundaries]` blocked/private app is not acted on.
- [ ] Stop with no session running reports "no active session answered"
      (not a fake session stop); stop during a session halts it.
- [ ] Task prompt does not appear in Desktop history, diagnostics export,
      or error messages (it is argv-visible in Task Manager while running —
      that is the documented v0.6 constraint).
- [ ] Connections: connect one host (incl. **Gemini CLI**) and verify the
      registration inside that host; the reported config path is correct.
      Repeat connect says an entry already exists; disconnect of a
      customized entry does not claim removal. After restart, no badge is
      presented as current registration status.
- [ ] Connect → `mcp --print-config` output is valid JSON.
- [ ] Activity → Recording: 5 s / 15 fps recording saves an MP4 in Videos
      (or Downloads) and reports frames/bytes; without ffmpeg on PATH the
      Engine error is shown plainly and doctor shows ffmpeg missing.
- [ ] Removed surfaces explain themselves and offer no dead controls:
      Live snapshot, Providers, Credentials, Voice mic test, Memory,
      History/Usage, Event stream, daemon/session controls, runtime
      settings.
- [ ] Diagnostics export contains **no** tokens/keys/passwords (search for
      `sk-`, `Bearer`, `api_key`).

### Language, theme, settings

- [ ] Persian UI fully RTL; paths/commands stay LTR; no clipped text in any
      of the 6 sections + Notch.
- [ ] English UI fully LTR; language switch needs no restart.
- [ ] Light/dark themes correct everywhere.
- [ ] Settings persist across restart.

### Upgrade & uninstall

- [ ] Installing v0.0.4 over v0.0.3 keeps Desktop settings; Engine config
      v3 migration is the user's explicit step (Desktop never rewrites it).
- [ ] Uninstall removes the app; note leftover user data (expected).

---

## 5. How to report results

```text
Windows version:            (e.g. Windows 11 23H2 x64)
Engine version + path:      (deskdive --version; bundled sidecar?)
Config:                     (version = 3? topology? provider kind?)
npm test / typecheck:       PASS (n tests) / FAIL (paste output)
cargo test --no-default-features: PASS (n tests) / FAIL
Installer file + SHA256:    (filename, size, hash)
Manual QA:                  (failed items with exact messages/screenshots)
Doctor JSON:                (attach redacted `deskdive --json doctor` output)
Notes:                      (anything surprising)
```
