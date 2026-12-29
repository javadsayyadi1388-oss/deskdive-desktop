# IPC Contract — Frontend ⇄ Rust Backend ⇄ DeskDive Engine

This is the fixed contract between the React frontend (`src/engine/adapter.ts`,
`src/engine/types.ts`) and the Tauri Rust backend (`src-tauri/`). Both sides are
developed against this document; changing a name, shape, or allowlist entry here
requires changing this document, the frontend adapter, the Rust backend, and the
tests in the same commit.

Status at writing: the frontend side is implemented. The Rust backend
(`src-tauri/`) is being built against this contract and has **not yet been
verified against a real DeskDive engine on Windows**. Items marked
**(backend requirement)** are obligations for the Rust side taken from the
technical plan (§6); they must be confirmed by reading the Rust code and by the
Windows checklist (`docs/windows-checklist.md`), not assumed.

Engine reference: DeskDive `v0.5.2`, audit commit
`14618ab32119b60b5bb238c6bb4e2f7264d063ee`
(`AUDIT_RELEASE` / `AUDIT_COMMIT` in `src/engine/adapter.ts`).

---

## 1. Transport

- Tauri IPC only. The frontend calls `window.__TAURI__.core.invoke(cmd, args)`
  and subscribes with `window.__TAURI__.event.listen(name, handler)`.
- The frontend never executes OS commands directly, never builds a shell
  string, and never passes free-form user input as argv.
- If `window.__TAURI__.core.invoke` is absent (plain browser), the adapter is
  in disconnected mode: `probeEngine()` returns a disconnected probe and every
  engine action throws `EngineError` with code `NO_BRIDGE`. No sample or mock
  engine data is shown as if it were live.
- Tauri capabilities/permissions must be minimal: only the commands in §2 and
  the event in §5 are exposed to the webview **(backend requirement)**.

## 2. Commands (invoke)

Exactly four commands exist. There is no generic "run command" command.

| Command | Args (JSON) | Returns | Purpose |
|---|---|---|---|
| `engine_run` | `{ kind: EngineCommandKind, configuredPath: string \| null }` | `EngineRunResult` | Run one allowlisted one-shot engine command (§3) |
| `engine_connect` | `{ host: ConnectHost, configuredPath: string \| null }` | `EngineRunResult` | Register the engine's MCP server with one allowlisted host (§4) |
| `start_events` | `{}` | `void` | Start streaming `events --jsonl` (§5) |
| `stop_events` | `{}` | `void` | Stop the event stream; must be idempotent (§5) |

Argument conventions:

- `configuredPath` is the user-configured engine path from settings, trimmed
  by the frontend; empty/whitespace becomes `null`. `null` means "use engine
  discovery" (§7). The backend must treat the value as a single filesystem
  path — never split it, never interpolate it into a shell string.
- `start_events` / `stop_events` take **no** `configuredPath` (current
  contract). The backend therefore starts the event stream using the same
  discovery rules as §7 (including a previously configured path if it keeps
  one). If events ever need an explicit path, that is a contract change.
- Unknown `kind` / `host` values must be rejected by the backend without
  spawning any process **(backend requirement)**. The frontend also validates
  `host` against `CONNECT_HOSTS` before invoking and throws `BAD_HOST`.

## 3. `engine_run` kinds and the argv allowlist

`EngineCommandKind` (`src/engine/types.ts`) is exactly:

```ts
type EngineCommandKind = "probe" | "help" | "doctor" | "doctor_auth" | "self_check";
```

Each kind maps to a fixed argv appended to the discovered `deskdive`
executable. No other argv may ever be constructed from a kind:

| `kind` | argv (separate elements, no shell) | Used for |
|---|---|---|
| `probe` | `["--version"]` | Detect engine, read version (`probeEngine`) |
| `help` | `["--help"]` | List engine subcommands (`parseHelpCommands`) |
| `doctor` | `["doctor", "--json"]` | Health/status JSON (`extractFacts`) |
| `doctor_auth` | `["doctor", "--json", "--auth"]` | Health JSON including auth checks |
| `self_check` | `["self-check"]` | Engine built-in self check |

Notes:

- The frontend probes with `probe` first; only if that succeeds does it call
  `help`. A failed `help` is non-fatal (commands list stays empty).
- The exact `doctor --json` schema is **not yet verified** against the real
  engine on Windows. The frontend parses it tolerantly
  (`extractFacts`/`normalizeStatus` in `adapter.ts`): unknown fields are
  ignored, missing fields display as "not reported"/unknown, never invented.
  When the real schema is captured, tighten the parser and its tests.

## 4. `engine_connect` hosts

`CONNECT_HOSTS` (`src/engine/adapter.ts`) is exactly these six values, and
`ConnectHost` is their union type:

```ts
const CONNECT_HOSTS = [
  "claude-code",
  "codex",
  "opencode",
  "cursor",
  "antigravity",
  "github-copilot",
] as const;
```

| `host` | argv |
|---|---|
| any of the six above | `["connect", "<host>"]` |

The host string is passed as one argv element, taken only from the allowlist
above — never from free-form input. The UI must explain what will be
registered before invoking, and must show the engine's real result (success or
its own error text), not a presumed success.

## 5. Event stream: `start_events` / `stop_events` / `engine-event`

- `start_events` spawns the long-lived child `deskdive events --jsonl`
  **(backend requirement)** and forwards its stdout **line by line**.
- Each line is emitted to the webview as a Tauri event named exactly
  `engine-event` with payload:

  ```ts
  { line: string; done?: boolean; error?: string }
  ```

  - Normal line: `{ line: "<one raw stdout line, without trailing newline>" }`.
  - Stream end (child exited, was killed, or failed to start):
    `{ line: "", done: true, error?: "<human-readable reason>" }`.
    The frontend checks `done` before reading `line`, but the backend must
    still send `line: ""` so the payload always matches the type.
  - Exactly one `done` payload per `start_events` call **(backend
    requirement)**. A silent stream death is a bug: engine disconnect must
    surface in the UI as an understandable error.
- The frontend parses each line with `parseEventLine(line, index)`:
  - JSON object lines: `level`/`severity` normalized (`warning` → `warn`;
    unknown/missing → `info`), timestamp from `at`/`time`/`timestamp`/`ts`
    (numeric seconds or milliseconds → ISO), title from
    `event`/`kind`/`type`/`message`, category from
    `category`/`source`/`module`/`kind`.
  - Non-JSON lines (including JSON arrays/primitives) become raw `info`
    events in category `raw`. Empty/whitespace lines are dropped (`null`).
- `stop_events` terminates the child cleanly and is idempotent: calling it
  when nothing is running succeeds. Starting again after a stop must not leak
  the previous child process **(backend requirement)**. The frontend's
  `stop()` always unlistens, even if `stop_events` rejects.
- If the Tauri event API is missing, the frontend throws `NO_EVENT_API`
  instead of pretending to stream.

## 6. Result shape: `EngineRunResult`

Every `engine_run` / `engine_connect` call resolves (does not reject) with:

```ts
interface EngineRunResult {
  kind: string;          // echoes the requested kind (or "connect:<host>" — see below)
  ok: boolean;           // true iff the process exited with code 0 and did not time out
  code: number | null;   // process exit code; null if it never ran / was killed / timed out
  stdout: string;        // captured stdout, capped (§8), UTF-8 (lossy is acceptable)
  stderr: string;        // captured stderr, capped (§8), UTF-8 (lossy is acceptable)
  durationMs: number;    // wall-clock duration of the run in milliseconds
  timedOut: boolean;     // true iff the backend killed the process at the timeout
}
```

Contract details the frontend depends on:

- Field names are camelCase exactly as above (`durationMs`, `timedOut`). In
  Rust this means `#[serde(rename_all = "camelCase")]` on the result struct.
- `kind` echoes the requested kind string. For `engine_connect` the backend
  should return `kind: "connect"` (or `"connect:<host>"`); the frontend does
  not branch on it, but history/diagnostics display it. Pick one in the Rust
  code and keep it stable.
- Engine-not-found signaling: if the executable cannot be found or started,
  return `ok: false`, `code: null`, and include the literal marker
  `ENGINE_NOT_FOUND` in `stderr`. The frontend uses this explicit marker
  to classify `not-found`; a null exit code without that marker is an
  execution error (including timeout), not proof that the engine is absent.
  Do not reject the invoke promise for ordinary engine failures — rejection
  is reserved for bridge-level failures and surfaces as `BRIDGE_ERROR`.
- Timeout signaling: return `timedOut: true`, `code: null`, and include
  `ENGINE_TIMEOUT` in stderr. The UI reports a timeout-specific error.
- Executable path reporting: on a successful `probe`, the backend should
  include a line `DeskDive at <absolute path>` in `stderr` (preferred) or
  `stdout`. The frontend extracts the path with `/DeskDive at ([^\r\n]+)/i`
  for display in Settings/About. Without that line the UI shows the version
  but no path. The version itself is parsed from the first non-empty stdout
  line of `probe` (`parseVersion`).
- All text shown to the user or exported passes through `redact()` /
  `redactValue()` in the frontend first (Bearer tokens, `sk-`/`hf_`/`ghp_`/
  `AIza` keys, `*_TOKEN`/`*_SECRET`/`API_KEY=` assignments, URL credentials).

## 7. Engine discovery (backend requirement)

When `configuredPath` is `null`, the backend searches in this order:

1. The user-configured path (when provided, it wins over everything).
2. Next to the DeskDive Desktop executable.
3. `%LOCALAPPDATA%\DeskDiveDesktop\engine\deskdive.exe`.
4. Common install locations.
5. `PATH`.

Rules:

- A candidate is validated by running it with `--version` (the `probe` kind)
  before it is trusted for any other command.
- Invalid paths, directories, and non-executable files are rejected; no
  command ever runs from an unverified path.
- Discovery failure is reported via the `ENGINE_NOT_FOUND` convention in §6,
  with a message the UI can show plus a next step (install the engine or set
  the path in Settings).

## 8. Timeouts and output caps (backend requirement)

| Limit | Value |
|---|---|
| `probe`, `help`, `doctor`, `doctor_auth`, `engine_connect` timeout | 15 s |
| `self_check` timeout | 30 s |
| stdout cap | 1 MiB |
| stderr cap | 1 MiB |
| Event stream | no total timeout; per-line forwarding; killed only by `stop_events`, app exit, or child death |

- On timeout the child process is killed (whole tree if it spawned helpers),
  and the result returns `ok: false`, `code: null`, `timedOut: true`, with
  whatever partial output was captured.
- Output beyond a cap is truncated, not buffered unboundedly; truncation must
  be visible (e.g. a trailing marker line) so diagnostics are not silently
  incomplete.
- Runs are async and must not block the UI thread; heavy commands are not run
  concurrently without bound.

## 9. Safety rules (both sides)

1. **Allowlist only.** The backend executes exactly the argv in §3–§5. No
   shell (`cmd`, `powershell`, `sh`) is ever involved; argv elements are
   passed separately via `std::process::Command`.
2. **No user input in argv.** The only variable argv element in the whole
   contract is `<host>`, and only from the six-value allowlist. Paths are
   executable locations, never arguments.
3. **Confirm is never bypassed.** High-impact action approval stays in the
   engine's own local HUD. The GUI must not grow an alternative approval path,
   an auto-approve flag, or a direct mouse/keyboard/capture implementation
   that sidesteps the engine.
4. **No secrets in the GUI.** API keys and credentials are managed by the
   engine. The GUI stores no keys in prefs/logs, and redacts before display,
   copy, or export (§6).
5. **Honest state.** Missing engine, missing fields, and failed commands are
   shown as such ("not reported", `not-found`, the engine's own error). No
   sample data, no presumed success, no invented status.
6. **Minimal Tauri permissions.** Each window gets only the capabilities it
   needs; the four commands and one event above are the entire bridge surface.

## 10. Frontend error codes

Thrown as `EngineError` with an `AppErrorShape`
(`{ code, message, userMessage, category, recoverable, details? }`):

| Code | When | Category |
|---|---|---|
| `NO_BRIDGE` | Engine action attempted without the Tauri bridge (browser) | `CONNECTION` |
| `BAD_HOST` | `connectHost` called with a host outside `CONNECT_HOSTS` | `VALIDATION` |
| `NO_EVENT_API` | Bridge present but `event.listen` missing | `ENGINE` |
| `BRIDGE_ERROR` | An invoke promise rejected (backend error) | `ENGINE` |
| `PROBE_FAILED` | Unexpected failure while probing | `ENGINE` |

## 11. Tests pinning this contract

- `tests/adapter.test.ts` — redaction, `safeJson`, `parseVersion`,
  `parseHelpCommands`, `parseEventLine` (JSON, raw, `warning` → `warn`),
  `normalizeStatus`, `extractFacts` against a realistic doctor fixture, and
  the exact `CONNECT_HOSTS` list.
- `tests/format.test.ts` — pure formatting helpers.
- Rust-side tests (backend owner): allowlist mapping, discovery with fake
  paths, timeout/kill, output caps, event start/stop without process leaks.
- Windows manual QA: `docs/windows-checklist.md`.

Parser regression coverage includes two-letter help commands and semantic
version build metadata. Keep these expectations pinned in
`tests/adapter.test.ts` when changing the parser.
