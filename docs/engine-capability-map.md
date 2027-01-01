# DeskDive Engine capability map

> Audit baseline: official DeskDive Engine release **v0.6.0-rc1** (release
> candidate), published 2027-01-01, tag commit `02b6e216b147172478a58745b69d2b2d3a60d10b`.
> Desktop v0.0.4 bundles this Engine. The previous baseline was v0.5.2;
> v0.6 is a clean rebuild with breaking changes, so v0.5.2 contracts
> (daemon/IPC v2, events schema 1, management CLI, config v1) are gone and
> must not be assumed.

## 1. Release provenance

| Item | Audited value |
|---|---|
| Upstream repository | https://github.com/lymvista/DeskDive |
| Pinned release | [v0.6.0-rc1](https://github.com/lymvista/DeskDive/releases/tag/v0.6.0-rc1) (RC, not stable) |
| Windows x64 archive | `deskdive-x86_64-pc-windows-msvc.zip` |
| Windows archive SHA-256 | `515bef24c187358bf72d10b70ce25874984bbec59a912b57f3a2723924268c12` |
| Desktop fetch pin | `scripts/fetch-engine.mjs` → `ENGINE_VERSION = "v0.6.0-rc1"` (all five target hashes from the release `SHA256SUMS`) |
| Signing | Windows/macOS binaries unsigned; verify via `SHA256SUMS`. |

**Upgrade rule:** update the Engine version, every target's archive name and
SHA-256, this map, the IPC contract, Rust/TypeScript types, fixtures and
platform tests in one reviewed change. Do not pin from upstream `main`.

## 2. Verified Engine surface in v0.6.0-rc1

Global flags include `--json` (machine-readable stdout), `--config <TOML>`
(`version = 3`), `--locale`, HUD options and `--session <wayland|x11>`.
Exactly 11 subcommands (`crates/deskdive/src/cli.rs`, `docs/cli.md`):

| Command | Shape Desktop relies on |
|---|---|
| `run [PROMPT]` / `plan` / `guide` | `-t/--task <text>`, `--task-kind`, `--codec`, `--max-turns`, `--observation-json`. `--json` prints a RunReport: `version, mode, topology, locale, native_wayland, hud, text, speech, reasoning, effects[], usage, turns_executed`. Prompt is argv-only; no stdin/env channel. |
| `agent <CLI> [ARGS...]` | Launches an installed coding CLI with inherited stdio; exports `DESKDIVE_MCP_ATTACH/COMMAND/ARGS/IPC_SOCKET` (and `DESKDIVE_CONFIG` only when `--config` is given). Not a GUI surface. |
| `mcp` | Six stdio MCP tools; `--attach-only`, `--print-config`, `--observation-json`. |
| `connect <HOST>` / `disconnect <HOST>` | Hosts: `claude-code`, `codex`, `gemini-cli`, `opencode`, `cursor`, `antigravity`, `github-copilot` (aliases exist upstream; Desktop allowlists canonical names only). `--json` → `{"outcome":"added\|updated\|already_connected\|removed\|already_disconnected","path":"…"}`. Optional `--host-config <PATH>` (Desktop does not expose it). `already_connected` can mean a pre-existing `deskdive` entry was kept as-is, even if it points elsewhere; disconnect removes only an exactly managed entry. |
| `stop` | Local IPC Stop + emergency input release. `--json` → `{ok,message,held_after}` from a live session, or `{ok:true,ipc_connected:false,note,held_after}` when no listener answers. |
| `doctor [--auth]` | `--json` → `{config:{ok,path,detail}, auth_checked, credentials_ok, display:{graphical,native_wayland,capture_ready}, audio:{echo_cancellation}, ffmpeg:{available,path,…}}`. Non-zero exit when config (or, with `--auth`, credentials) fail — the JSON report is still printed. `--auth` checks credential presence/non-emptiness only; it does not probe provider endpoints. Without `--auth`, upstream `credentials_ok` is always true, so Desktop displays credentials as unknown until `auth_checked` is true. A missing default config is reported as config ok with an explanatory detail, while a configured but unresolvable `api_key_env` can make config itself fail. No microphone list/test flags. |
| `self-check` | `--json` → `{capture_ok,overlay_ok,release_ok,held_after,native_wayland}`. Exit is non-zero only when overlay or release fails; `capture_ok:false` alone still exits 0, so consumers must inspect the JSON fields rather than exit status alone. |
| `record` | One-shot MP4 via system ffmpeg: `-o <path>`, `--duration-secs` (default 3), `--fps` (default 15), `--observation-json`. `--json` → `{output_path,frames_written,file_bytes,ffmpeg_path}`. No start/status/stop lifecycle. |

Removed in v0.6: `ui`, `daemon`, `register`, `uplink`, `bench`, `config`,
`watch`, `profiles`, `models`, `check`, `install-service` — and with the
daemon, the IPC-v2 shell, session-event stream, and the
provider/credential/history/usage/memory/session management surfaces.

## 3. Local IPC in v0.6

The only local IPC is a stop/ping listener
(`crates/deskdive-adapters/src/ipc.rs`): newline-delimited JSON
`{"cmd":"stop"|"ping"}` → `{ok,message,held_after}`, on a per-user endpoint
(`deskdive-control-<USERNAME>` namespaced pipe on Windows,
`$XDG_RUNTIME_DIR/deskdive/control.sock` elsewhere, overridable via
`DESKDIVE_IPC_SOCKET`). Desktop does not speak this directly; it runs
`deskdive --json stop` and parses the reply. There is no status, observe,
memory, settings or event IPC.

## 4. MCP surface

Six tools: `desktop_observe`, `desktop_act`, `overlay_annotate`,
`session_status`, `session_resume`, `session_stop`
(`docs/host-protocol.md`). Note the tagged code makes `session_resume` strictly read-only, despite `docs/host-protocol.md` saying it clears pause state; Desktop relies on the code behavior and does not expose it. Desktop registers hosts via
`connect` and can print config via `mcp --print-config`; it does not spawn a
general MCP session of its own.

## 5. Configuration v3

`deskdive.toml` with `version = 3` (`deskdive.example.toml`,
`docs/configuration.md`):

- `[providers.<name>]`: `kind` (HTTP: `openai-compat`, `anthropic`, `gemini`,
  `openai-responses`; realtime: `minicpm-o-realtime`, `openai-realtime`,
  `gemini-live`, `qwen-omni-realtime`, `local-duplex`), `endpoint`, `model`,
  `api_key_env` (secret by env-var name only), plus optional codec/audio fields.
- `[routing]`: `topology` = `brain_only` (`brain`), `split` (`brain`+`actor`),
  `full_duplex` (`duplex`), `hybrid` (`duplex`+`brain`); optional
  `decider`, `speech` (brain_only/split).
- `[control]`: `task_kind` (`run|plan|guide`), `model_timeout_secs`.
- `[boundaries]`: `private_apps`, `blocked_apps`, `blocked_regions`.
  No confirmation dialogs and no implicit password-manager lockouts.
- `[ui]`: `hud_style`, `hud_anchor`, `hud_scale`.

Migration from v0.5.x: back up the old file, start from
`deskdive.example.toml`, bump `version = 3`, rename `[privacy]` to
`[boundaries]`, drop `protect_password_managers`, `[routing].verify` and
relay shells. Desktop never writes this file.

## 6. Platform and safety limits

- Windows x64, macOS 14.2+ (Apple Silicon + Intel), Linux x86_64/ARM64
  (single X11+Wayland binary). Binaries under 25 MiB, unsigned.
- Instant physical takeover: physical mouse/key, HUD Stop, or `deskdive stop`
  cancels queued work and releases held inputs. No confirmation popups.
- Recording requires system `ffmpeg` on PATH; doctor reports availability.
- Task prompts are argv-visible while running (see feature-coverage).

## 7. Primary upstream evidence

- [v0.6.0-rc1 release and checksums](https://github.com/lymvista/DeskDive/releases/tag/v0.6.0-rc1)
- [CLI reference](https://github.com/lymvista/DeskDive/blob/v0.6.0-rc1/docs/cli.md)
- [Configuration v3](https://github.com/lymvista/DeskDive/blob/v0.6.0-rc1/docs/configuration.md)
- [Host protocol / MCP](https://github.com/lymvista/DeskDive/blob/v0.6.0-rc1/docs/host-protocol.md)
- Tagged source: `crates/deskdive/src/cli.rs`, `crates/deskdive/src/runtime.rs`,
  `crates/deskdive-adapters/src/{connect,ipc,recorder,config}.rs`
