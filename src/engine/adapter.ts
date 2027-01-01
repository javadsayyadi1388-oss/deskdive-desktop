import type {
  AppErrorShape,
  CheckState,
  EngineCommandKind,
  EngineFacts,
  EnginePhase,
  EngineProbe,
  EngineRecordResult,
  EngineRunResult,
  EngineStopResult,
  EngineTaskMode,
  EngineTaskResult,
  Fact,
  HealthCheck,
  Json,
} from "./types";

/**
 * Engine adapter for the pinned Engine v0.6.0-rc1 CLI.
 *
 * In a plain browser there is no engine: the UI shows an honest
 * "engine not connected" state and never presents sample data. The Tauri
 * build talks to the DeskDive binary through a small, allowlisted Rust
 * bridge (no shell, separated argv, timeouts, output limits). The complete
 * v0.6 surface Desktop uses: --version, --help, --json doctor [--auth],
 * --json self-check, --json stop, mcp --print-config,
 * connect/disconnect <host>, --json run|plan|guide -t <prompt> and
 * --json record. Engine v0.6 removed the daemon/IPC-v2 shell, the events
 * stream and the provider/credential/history/usage/memory CLI groups;
 * those features are explained as unavailable in the UI, not simulated.
 */

export const ENGINE_REPO = "https://github.com/lymvista/DeskDive";
export const ENGINE_DOCS = "https://github.com/lymvista/DeskDive/tree/v0.6.0-rc1/docs";
export const ENGINE_RELEASES = "https://github.com/lymvista/DeskDive/releases";
export const AUDIT_COMMIT = "02b6e216b147172478a58745b69d2b2d3a60d10b";
export const AUDIT_RELEASE = "v0.6.0-rc1";
export const GUI_VERSION = "0.0.4";

export const CONNECT_HOSTS = [
  "claude-code",
  "codex",
  "gemini-cli",
  "opencode",
  "cursor",
  "antigravity",
  "github-copilot",
] as const;
export type ConnectHost = (typeof CONNECT_HOSTS)[number];

interface TauriGlobal {
  core?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  event?: {
    listen?: <T = unknown>(
      name: string,
      handler: (event: { payload: T }) => void,
    ) => Promise<() => void>;
  };
}

function tauri(): TauriGlobal | null {
  const candidate = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  return candidate?.core?.invoke ? candidate : null;
}

export function isBridge(): boolean {
  return tauri() !== null;
}

export function makeError(
  code: string,
  userMessage: string,
  category: AppErrorShape["category"] = "UNKNOWN",
  details?: unknown,
  recoverable = true,
): AppErrorShape {
  return { code, message: details instanceof Error ? details.message : String(details ?? userMessage), userMessage, category, recoverable, details };
}

export class EngineError extends Error {
  shape: AppErrorShape;
  constructor(shape: AppErrorShape) {
    super(shape.userMessage);
    this.name = "EngineError";
    this.shape = shape;
  }
}

// ---------------------------------------------------------------------------
// Redaction used before diagnostics export, log copying and error display.
// ---------------------------------------------------------------------------
const REDACTIONS: Array<[RegExp, string]> = [
  [/(authorization\s*[:=]\s*(?:bearer|basic)\s+)[^\s"']+/gi, "$1[redacted]"],
  [/\b(sk-[A-Za-z0-9_-]{8,}|hf_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{12,})\b/g, "[redacted]"],
  [/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|CREDENTIAL|PRIVATE_KEY|ACCESS_KEY|SESSION)[A-Z0-9_]*\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, "$1[redacted]"],
  [/(["']?(?:x-api-key|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|private[_-]?key|access[_-]?key|authorization|cookie|password|secret|credentials?)["']?\s*[:=]\s*)["'][^"']*["']/gi, '$1"[redacted]"'],
  [/([?&#;](?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|key|sig|signature|credential)=)[^&#;\s"']+/gi, "$1[redacted]"],
  [/(\bhttps?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, "$1[redacted]@"],
];

const SENSITIVE_KEY = /token|secret|password|passwd|api[_-]?key|credential|private[_-]?key|access[_-]?key|authorization|cookie|session[_-]?id/i;
const SENSITIVE_KEY_ALLOWLIST = /^(credential_name|api_key_env|credentialName|apiKeyEnv|credentials_ok|auth_checked)$/;

export function redact(text: string): string {
  let output = text ?? "";
  for (const [pattern, replacement] of REDACTIONS) output = output.replace(pattern, replacement);
  return output;
}

export function redactValue(value: Json, depth = 0): Json {
  if (depth > 8) return "[depth limit]";
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key) && !SENSITIVE_KEY_ALLOWLIST.test(key)) {
        out[key] = "[redacted]";
      } else {
        out[key] = redactValue(child, depth + 1);
      }
    }
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Helpers for reading the engine's JSON without hard-coding a schema that was
// not verified in the audit. If a field is absent, the UI shows Unknown.
// ---------------------------------------------------------------------------
export function safeJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

export function traceValue(root: Json | null, keys: string[]): Json | undefined {
  if (root === null || typeof root !== "object") return undefined;
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  const queue: Json[] = [root];
  let visited = 0;
  while (queue.length && visited < 5000) {
    const node = queue.shift() as Json;
    visited += 1;
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (wanted.has(key.toLowerCase())) return value;
      }
      queue.push(...Object.values(node));
    }
  }
  return undefined;
}

const OK_WORDS = /(^|[^a-z])(ok|okay|ready|pass|passed|healthy|running|connected|enabled|available|true|yes)($|[^a-z])/i;
const FAIL_WORDS = /(^|[^a-z])(fail|failed|error|down|stopped|disabled|missing|unavailable|not found|denied|false|no)($|[^a-z])/i;
const WARN_WORDS = /(^|[^a-z])(warn|warning|degraded|limited|partial|pending)($|[^a-z])/i;

function shortText(value: unknown, max = 120): string {
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof value === "number" || typeof value === "boolean") text = String(value);
  else if (value === undefined || value === null) return "not reported";
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function normalizeStatus(value: unknown): { state: CheckState; detail: string } {
  if (value === undefined || value === null) return { state: "unknown", detail: "not reported" };
  if (typeof value === "boolean") return { state: value ? "pass" : "fail", detail: value ? "yes" : "no" };
  if (typeof value === "string") {
    if (/\b(not|no|never|non)[-_ ]?(ready|connected|available|enabled|running|healthy|ok|pass(?:ed)?)\b/i.test(value)
      || /\bdisconnected\b/i.test(value)) return { state: "fail", detail: value };
    if (WARN_WORDS.test(value)) return { state: "warning", detail: value };
    if (FAIL_WORDS.test(value)) return { state: "fail", detail: value };
    if (OK_WORDS.test(value)) return { state: "pass", detail: value };
    return { state: "unknown", detail: value };
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const explicit = obj.state ?? obj.status ?? obj.ok ?? obj.result ?? obj.available;
    if (explicit !== undefined) {
      const base = normalizeStatus(explicit);
      const extras = Object.entries(obj)
        .filter(([key]) => !["state", "status", "ok", "result", "available"].includes(key))
        .slice(0, 3)
        .map(([key, child]) => `${key}: ${shortText(child, 48)}`);
      return { state: base.state, detail: extras.length ? extras.join(" · ") : base.detail };
    }
    return { state: "unknown", detail: shortText(obj) };
  }
  return { state: "unknown", detail: shortText(value) };
}


function asRecord(value: Json | undefined): Record<string, Json> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : null;
}

function boolFact(value: Json | undefined, yes: string, no: string): Fact {
  if (value === true) return { state: "pass", detail: yes };
  if (value === false) return { state: "fail", detail: no };
  return { state: "unknown", detail: "not reported" };
}

/**
 * Facts from the Engine v0.6 `doctor --json` report:
 * `{ config: {ok,path,detail}, auth_checked, credentials_ok,
 *    display: {graphical,native_wayland,capture_ready},
 *    audio: {echo_cancellation}, ffmpeg: {available,path,...} }`
 * (crates/deskdive/src/runtime.rs `run_doctor_cmd`). Anything absent is
 * shown as unknown — never assumed.
 */
export function extractFacts(doctor: Json | null): EngineFacts {
  const safeDoctor = doctor === null ? null : redactValue(doctor);
  const root = asRecord(safeDoctor ?? undefined);
  const configObj = asRecord(root?.config);
  const displayObj = asRecord(root?.display);
  const audioObj = asRecord(root?.audio);
  const ffmpegObj = asRecord(root?.ffmpeg);

  const config: Fact = configObj
    ? {
        state: configObj.ok === true ? "pass" : configObj.ok === false ? "fail" : "unknown",
        detail: shortText(configObj.detail ?? configObj.path ?? "not reported", 140),
      }
    : { state: "unknown", detail: "not reported" };
  const credentials: Fact = root
    ? root.auth_checked === true
      ? boolFact(root.credentials_ok, "credentials present", "missing or empty credential")
      : { state: "unknown", detail: "not checked (run doctor --auth)" }
    : { state: "unknown", detail: "not reported" };
  const display: Fact = displayObj
    ? boolFact(
        displayObj.graphical,
        displayObj.native_wayland === true ? "graphical · native Wayland" : "graphical session",
        "no graphical session",
      )
    : { state: "unknown", detail: "not reported" };
  const capture: Fact = displayObj
    ? boolFact(displayObj.capture_ready, "capture probe passed", "capture probe failed")
    : { state: "unknown", detail: "not reported" };
  const audio: Fact = audioObj
    ? {
        state: "unknown",
        detail: `echo cancellation: ${shortText(audioObj.echo_cancellation ?? "not reported", 60)}`,
      }
    : { state: "unknown", detail: "not reported" };
  const ffmpeg: Fact = ffmpegObj
    ? boolFact(
        ffmpegObj.available,
        `available${typeof ffmpegObj.path === "string" && ffmpegObj.path ? ` · ${shortText(ffmpegObj.path, 80)}` : ""}`,
        "not found (needed for recording)",
      )
    : { state: "unknown", detail: "not reported" };

  const parts: Array<{ id: string; group: HealthCheck["group"]; fact: Fact }> = [
    { id: "config", group: "engine", fact: config },
    { id: "credentials", group: "models", fact: credentials },
    { id: "display", group: "desktop", fact: display },
    { id: "capture", group: "desktop", fact: capture },
    { id: "audio", group: "voice", fact: audio },
    { id: "ffmpeg", group: "system", fact: ffmpeg },
  ];
  const checks = parts.map(({ id, group, fact }) => ({
    id,
    group,
    state: fact.state,
    detail: fact.detail,
  }));
  return { config, credentials, display, capture, audio, ffmpeg, checks };
}

export function disconnectedProbe(): EngineProbe {
  return {
    mode: "browser",
    phase: "not-found",
    version: null,
    executable: null,
    platform: "browser",
    commands: [],
    message: "Engine not connected. Open DeskDive Desktop (the installed app) to reach the DeskDive engine.",
    probedAt: new Date().toISOString(),
  };
}

export function parseHelpCommands(help: string): string[] {
  const found: string[] = [];
  for (const line of help.split(/\r?\n/)) {
    const match = /^\s{2,}([a-z][a-z0-9-]*)\b/.exec(line);
    if (match && !["usage", "options", "arguments", "commands"].includes(match[1])) {
      if (!found.includes(match[1])) found.push(match[1]);
    }
  }
  return found;
}

export function parseVersion(result: EngineRunResult | null, probe: EngineRunResult | null): string | null {
  for (const candidate of [probe?.stdout, result?.stdout]) {
    const line = (candidate ?? "").split(/\r?\n/).map((part) => part.trim()).find(Boolean);
    if (line) {
      const match = /\bv?\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?(?:\+[\w.-]+)?\b/i.exec(line);
      return match ? match[0] : line.slice(0, 80);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bridge calls
// ---------------------------------------------------------------------------
async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const api = tauri();
  if (!api?.core?.invoke) {
    throw new EngineError(
      makeError("NO_BRIDGE", "Engine not connected. This action needs the installed DeskDive Desktop app.", "CONNECTION"),
    );
  }
  try {
    return await api.core.invoke<T>(cmd, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EngineError(makeError("BRIDGE_ERROR", message, "ENGINE", error));
  }
}

export function classifyProbeFailure(
  result: Pick<EngineRunResult, "stderr" | "stdout" | "timedOut">,
): Pick<EngineProbe, "phase" | "message"> {
  const missing = /ENGINE_NOT_FOUND/i.test(result.stderr);
  const phase: EnginePhase = missing ? "not-found" : "error";
  const message = result.timedOut
    ? "DeskDive engine probe timed out. Check that the engine is responsive and try again."
    : result.stderr || result.stdout || "DeskDive engine probe failed.";
  return { phase, message: redact(message).slice(0, 600) };
}

export async function probeEngine(configuredPath = ""): Promise<EngineProbe> {
  if (!isBridge()) return disconnectedProbe();
  const base: EngineProbe = {
    mode: "bridge",
    phase: "detecting",
    version: null,
    executable: null,
    platform: `${navigator.platform || "Windows"} · desktop`,
    commands: [],
    message: "",
    probedAt: new Date().toISOString(),
  };
  let probeResult: EngineRunResult;
  try {
    probeResult = await invoke<EngineRunResult>("engine_run", {
      kind: "probe",
      configuredPath: configuredPath.trim() || null,
    });
  } catch (error) {
    const shape = error instanceof EngineError ? error.shape : makeError("PROBE_FAILED", String(error), "ENGINE", error);
    return { ...base, phase: "error", message: shape.userMessage };
  }
  if (!probeResult.ok) {
    return { ...base, ...classifyProbeFailure(probeResult) };
  }
  const help = await invoke<EngineRunResult>("engine_run", { kind: "help", configuredPath: configuredPath.trim() || null }).catch(() => null);
  const executableMatch = /DeskDive at ([^\r\n]+)/i.exec(probeResult.stderr + "\n" + probeResult.stdout);
  return {
    ...base,
    phase: "ready",
    version: parseVersion(null, probeResult),
    executable: executableMatch ? executableMatch[1].trim() : null,
    commands: help?.ok ? parseHelpCommands(help.stdout) : [],
    message: "DeskDive engine found.",
    probedAt: new Date().toISOString(),
  };
}

export async function runEngine(
  kind: EngineCommandKind,
  configuredPath = "",
): Promise<EngineRunResult> {
  return invoke<EngineRunResult>("engine_run", {
    kind,
    configuredPath: configuredPath.trim() || null,
  });
}

/**
 * Submit one real task: `deskdive --json run|plan|guide -t <prompt>`.
 * Engine v0.6 has no non-argv prompt channel, so the prompt is visible in
 * the child process argument list while it runs — the UI warns about this
 * before submission. Length is capped well below OS argv limits.
 */
export async function runEngineTask(
  prompt: string,
  mode: EngineTaskMode = "run",
  configuredPath = "",
): Promise<EngineTaskResult> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    throw new EngineError(makeError("EMPTY_TASK", "Enter a task before sending it.", "VALIDATION"));
  }
  if (new TextEncoder().encode(cleanPrompt).length > 8 * 1024 || cleanPrompt.includes("\0")) {
    throw new EngineError(makeError("INVALID_TASK", "Task text is invalid or exceeds 8 KiB (Engine v0.6 takes the prompt as a CLI argument).", "VALIDATION"));
  }
  if (mode !== "run" && mode !== "plan" && mode !== "guide") {
    throw new EngineError(makeError("INVALID_MODE", "Unsupported task mode.", "VALIDATION"));
  }
  return invoke<EngineTaskResult>("engine_task_run", {
    prompt: cleanPrompt,
    mode,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Parse the `deskdive --json stop` reply. Two shapes exist in v0.6:
 *  a live session answers `{ok,message,held_after}`; with no listener the
 *  Engine releases local inputs and answers
 *  `{ok:true,ipc_connected:false,note,held_after}`. */
export function parseStopResult(result: EngineRunResult): EngineStopResult {
  const parsed = safeJson(result.stdout.trim());
  const obj = asRecord(parsed ?? undefined);
  if (!obj) {
    return {
      ok: result.ok,
      ipcConnected: null,
      heldAfter: null,
      message: redact(result.stderr || result.stdout || "stop reply not reported").slice(0, 300),
    };
  }
  return {
    ok: obj.ok === true && result.ok,
    ipcConnected: typeof obj.ipc_connected === "boolean" ? obj.ipc_connected : result.ok ? true : null,
    heldAfter: typeof obj.held_after === "number" ? obj.held_after : null,
    message: redact(shortText(obj.message ?? obj.note ?? "", 300)),
  };
}

/** Stop the active Engine session (`deskdive --json stop`). */
export async function stopEngineTask(configuredPath = ""): Promise<EngineStopResult> {
  const result = await invoke<EngineRunResult>("engine_task_stop", {
    configuredPath: configuredPath.trim() || null,
  });
  return parseStopResult(result);
}

/** One-shot recording (`deskdive --json record`), output path chosen by
 *  the native side in the user's Videos/Downloads folder. */
export async function recordEngineDesktop(
  durationSecs: number,
  fps: number,
  configuredPath = "",
): Promise<EngineRecordResult> {
  if (!Number.isInteger(durationSecs) || durationSecs < 1 || durationSecs > 60) {
    throw new EngineError(makeError("INVALID_RECORD", "Recording duration must be 1–60 seconds.", "VALIDATION"));
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 30) {
    throw new EngineError(makeError("INVALID_RECORD", "Recording fps must be 1–30.", "VALIDATION"));
  }
  return invoke<EngineRecordResult>("engine_record", {
    durationSecs,
    fps,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Open the separate topmost Dynamic Notch; never change the main window route. */
export async function openDynamicNotch(): Promise<void> {
  await invoke<void>("bar_show", {});
}

export type ConnectOutcome = "added" | "updated" | "already_connected" | "removed" | "already_disconnected" | "unknown";

export interface ConnectResult {
  outcome: ConnectOutcome;
  /** Host config file the Engine wrote, when reported. */
  path: string | null;
}

/** Engine v0.6 `--json connect/disconnect` returns
 *  `{"outcome": "...", "path": "..."}`. `already_connected` may keep a
 *  stale/customized entry and `already_disconnected` may leave a
 *  customized entry in place, so neither proves current registration
 *  state. Anything else is "unknown", never a guessed success. */
export function parseConnectResult(result: EngineRunResult): ConnectResult {
  if (!result.ok) return { outcome: "unknown", path: null };
  const parsed = safeJson(result.stdout.trim());
  const obj = asRecord(parsed ?? undefined);
  const outcome = obj?.outcome;
  if (
    outcome === "added" || outcome === "updated" || outcome === "already_connected"
    || outcome === "removed" || outcome === "already_disconnected"
  ) {
    return {
      outcome,
      path: typeof obj?.path === "string" && obj.path ? obj.path : null,
    };
  }
  return { outcome: "unknown", path: null };
}

export function parseConnectOutcome(result: EngineRunResult): ConnectOutcome {
  return parseConnectResult(result).outcome;
}

export async function connectHost(host: ConnectHost, configuredPath = ""): Promise<EngineRunResult> {
  if (!CONNECT_HOSTS.includes(host)) {
    throw new EngineError(makeError("BAD_HOST", `Unsupported host: ${host}`, "VALIDATION"));
  }
  return invoke<EngineRunResult>("engine_connect", { host, configuredPath: configuredPath.trim() || null });
}

export async function disconnectHost(host: ConnectHost, configuredPath = ""): Promise<EngineRunResult> {
  if (!CONNECT_HOSTS.includes(host)) {
    throw new EngineError(makeError("BAD_HOST", `Unsupported host: ${host}`, "VALIDATION"));
  }
  return invoke<EngineRunResult>("engine_disconnect", { host, configuredPath: configuredPath.trim() || null });
}
