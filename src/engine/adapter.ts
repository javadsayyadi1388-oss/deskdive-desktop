import type {
  AppErrorShape,
  CheckState,
  EngineCommandKind,
  EngineEvent,
  EngineFacts,
  EnginePhase,
  EngineProbe,
  EngineRunResult,
  EngineObservationResult,
  EngineTaskResult,
  EngineTaskStatus,
  EngineSessionControlAction,
  EngineSessionControlResult,
  EngineDaemonControlAction,
  EngineDaemonControlResult,
  ProviderRequest,
  ManagementResult,
  CredentialRequest,
  ActivityQuery,
  RecordingRequest,
  VoiceRequest,
  MemoryRequest,
  MemoryResult,
  EngineRuntimeSettingsResult,
  EngineRuntimeSettingsPatch,
  HealthCheck,
  Json,
} from "./types";

/**
 * Engine adapter.
 *
 * In a plain browser there is no engine: the UI shows an honest
 * "engine not connected" state and never presents sample data. The Tauri build talks to the DeskDive binary through
 * a small, allowlisted Rust bridge (no shell, separated argv, timeouts, output
 * limits). Every command used here is one named in the upstream documentation:
 * --version, --help, doctor --json [--auth], self-check, events --jsonl and
 * connect <host>.
 */

export const ENGINE_REPO = "https://github.com/lymvista/DeskDive";
export const ENGINE_DOCS = "https://github.com/lymvista/DeskDive/tree/main/docs";
export const ENGINE_RELEASES = "https://github.com/lymvista/DeskDive/releases";
export const AUDIT_COMMIT = "14618ab32119b60b5bb238c6bb4e2f7264d063ee";
export const AUDIT_RELEASE = "v0.5.2";
export const GUI_VERSION = "0.0.3";

export const CONNECT_HOSTS = [
  "claude-code",
  "codex",
  "opencode",
  "cursor",
  "antigravity",
  "github-copilot",
] as const;
export type ConnectHost = (typeof CONNECT_HOSTS)[number];

export const PANEL_ROLES = ["brain", "motor", "verify"] as const;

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
const SENSITIVE_KEY_ALLOWLIST = /^(credential_name|api_key_env|credentialName|apiKeyEnv)$/;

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

function fact(doctor: Json | null, keys: string[]) {
  return normalizeStatus(traceValue(doctor, keys));
}

function extractRoles(doctor: Json | null): EngineFacts["roles"] {
  const raw = traceValue(doctor, ["roles", "model_roles", "role_routes"]);
  const out: EngineFacts["roles"] = [];
  const pushRole = (role: string, value: unknown) => {
    const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const status = normalizeStatus(obj.state ?? obj.status ?? obj.ok ?? obj.ready ?? (value ? undefined : "not configured"));
    out.push({
      role,
      provider: shortText(obj.provider ?? obj.kind ?? obj.backend ?? "—", 40),
      model: shortText(obj.model ?? obj.model_id ?? obj.name ?? "—", 48),
      endpoint: typeof (obj.endpoint ?? obj.base_url ?? obj.url) === "string" ? shortText(obj.endpoint ?? obj.base_url ?? obj.url, 80) : "—",
      state: status.state,
    });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        pushRole(shortText(obj.role ?? obj.name ?? "role", 24), obj);
      }
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [role, value] of Object.entries(raw)) pushRole(role, value);
  }
  return out;
}

function buildChecks(parts: Array<{ id: string; group: HealthCheck["group"]; fact: { state: CheckState; detail: string } }>): HealthCheck[] {
  return parts.map(({ id, group, fact }) => ({ id, group, state: fact.state, detail: fact.detail }));
}

export function extractFacts(doctor: Json | null): EngineFacts {
  // Doctor output is engine-controlled text. Sanitize nested values before
  // deriving any details that can be rendered in the UI.
  const safeDoctor = doctor === null ? null : redactValue(doctor);
  const daemon = fact(safeDoctor, ["daemon", "daemon_status"]);
  const ipc = fact(safeDoctor, ["ipc", "ipc_status", "control_plane", "transport"]);
  const capture = fact(safeDoctor, ["capture", "desktop_capture", "screen_capture"]);
  const inputInjection = fact(safeDoctor, ["input_injection", "injection", "input_control", "input"]);
  const inputMonitor = fact(safeDoctor, ["input_monitoring", "monitor", "input_monitor"]);
  const hud = fact(safeDoctor, ["hud", "overlay"]);
  const microphone = fact(safeDoctor, ["microphone", "mic", "audio_input"]);
  const recording = fact(safeDoctor, ["recording", "recordings"]);
  const mcp = fact(safeDoctor, ["mcp", "mcp_server", "clients"]);
  const models = fact(safeDoctor, ["models", "inference", "providers"]);
  const roles = extractRoles(safeDoctor);
  const checks = buildChecks([
    { id: "engine", group: "engine", fact: normalizeStatus(traceValue(safeDoctor, ["engine", "ready"]) ?? (doctor ? "reported" : undefined)) },
    { id: "daemon", group: "engine", fact: daemon },
    { id: "ipc", group: "engine", fact: ipc },
    { id: "capture", group: "desktop", fact: capture },
    { id: "injection", group: "desktop", fact: inputInjection },
    { id: "monitor", group: "desktop", fact: inputMonitor },
    { id: "hud", group: "desktop", fact: hud },
    { id: "models", group: "models", fact: roles.length ? { state: roles.every((r) => r.state === "pass") ? "pass" : roles.some((r) => r.state === "fail") ? "fail" : "warning", detail: `${roles.length} role(s) reported` } : models },
    { id: "microphone", group: "voice", fact: microphone },
    { id: "recording", group: "voice", fact: recording },
    { id: "mcp", group: "system", fact: mcp },
  ]);
  return { daemon, ipc, capture, inputInjection, inputMonitor, hud, microphone, recording, mcp, models, checks, roles };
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

export function parseEventLine(line: string, index: number): EngineEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parsed = safeJson(trimmed);
  const id = `evt-${Date.now()}-${index}`;
  const sanitized = parsed === null ? null : redactValue(parsed);
  if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)) {
    const obj = sanitized as Record<string, unknown>;
    // Engine v0.5.2 Schema 1 envelope: stamp + session_id + single fact variant.
    const stamp = obj.stamp && typeof obj.stamp === "object" && !Array.isArray(obj.stamp)
      ? obj.stamp as Record<string, unknown> : null;
    const fact = obj.fact && typeof obj.fact === "object" && !Array.isArray(obj.fact)
      ? obj.fact as Record<string, unknown> : null;
    if (stamp && fact && Object.keys(fact).length === 1) {
      const [factKind, factPayload] = Object.entries(fact)[0];
      const instanceId = typeof stamp.instance_id === "string" ? stamp.instance_id : "unknown-instance";
      const sequence = typeof stamp.sequence === "string" ? stamp.sequence : String(index);
      const isGap = factKind === "gap";
      const gap = isGap && factPayload && typeof factPayload === "object" && !Array.isArray(factPayload)
        ? factPayload as Record<string, unknown> : null;
      return {
        id: `${instanceId}:${sequence}`,
        at: new Date().toISOString(),
        category: "session",
        level: isGap ? "warn" : "info",
        title: isGap
          ? `Event gap: sequences ${String(gap?.first_missing ?? "?")}–${String(gap?.last_missing ?? "?")} missing`
          : factKind.replaceAll("_", " "),
        detail: redact(shortText(factPayload, 240)),
        raw: JSON.stringify(sanitized),
      };
    }
    const levelRaw = String(obj.level ?? obj.severity ?? "info").toLowerCase();
    const level: EngineEvent["level"] = ["trace", "debug", "info", "warn", "warning", "error"].includes(levelRaw)
      ? (levelRaw === "warning" ? "warn" : (levelRaw as EngineEvent["level"]))
      : "info";
    const atRaw = obj.at ?? obj.time ?? obj.timestamp ?? obj.ts ?? "";
    let at = String(atRaw);
    if (typeof atRaw === "number") {
      const ms = atRaw < 1e12 ? atRaw * 1000 : atRaw;
      at = new Date(ms).toISOString();
    }
    const title = redact(shortText(obj.event ?? obj.kind ?? obj.type ?? obj.message ?? "event", 80));
    const detail = redact(shortText(obj.detail ?? obj.data ?? obj.payload ?? obj.message ?? obj, 240));
    return {
      id: redact(shortText(obj.id ?? id, 120)),
      at: at || new Date().toISOString(),
      category: redact(shortText(obj.category ?? obj.source ?? obj.module ?? obj.kind ?? "engine", 28)),
      level,
      title,
      detail,
      raw: JSON.stringify(sanitized),
    };
  }
  const safeLine = redact(trimmed);
  return {
    id,
    at: new Date().toISOString(),
    category: "raw",
    level: "info",
    title: safeLine.slice(0, 80),
    detail: safeLine.slice(0, 240),
    raw: safeLine,
  };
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

/** Submit one real task through the authenticated Engine IPC v2 bridge. */
export async function runEngineTask(prompt: string, configuredPath = ""): Promise<EngineTaskResult> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    throw new EngineError(makeError("EMPTY_TASK", "Enter a task before sending it.", "VALIDATION"));
  }
  if (cleanPrompt.length > 256 * 1024 || cleanPrompt.includes("\0")) {
    throw new EngineError(makeError("INVALID_TASK", "Task text is invalid or exceeds 256 KiB.", "VALIDATION"));
  }
  return invoke<EngineTaskResult>("engine_task_run", {
    prompt: cleanPrompt,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Read the authoritative Engine session state over IPC v2. */
export async function readEngineTaskStatus(): Promise<EngineTaskStatus> {
  return invoke<EngineTaskStatus>("engine_task_status", {});
}

/** Manage Engine providers through fixed provider CLI operations. */
export async function manageEngineProvider(
  request: ProviderRequest,
  configuredPath = "",
): Promise<ManagementResult> {
  return invoke<ManagementResult>("engine_provider_manage", {
    request,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Manage credential metadata and set secrets through stdin inside Rust. */
export async function manageEngineCredential(
  request: CredentialRequest,
  configuredPath = "",
): Promise<ManagementResult> {
  return invoke<ManagementResult>("engine_credential_manage", {
    request,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Read Engine History or Usage for a validated number of days. */
export async function queryEngineActivity(
  request: ActivityQuery,
  configuredPath = "",
): Promise<ManagementResult> {
  const days = Math.max(1, Math.min(365, Math.floor(request.days)));
  return invoke<ManagementResult>("engine_activity_query", {
    request: { area: request.area, days },
    configuredPath: configuredPath.trim() || null,
  });
}

/** Start, inspect or stop the Engine-owned recording lifecycle. */
export async function controlEngineRecording(
  request: RecordingRequest,
  configuredPath = "",
): Promise<ManagementResult> {
  return invoke<ManagementResult>("engine_recording_control", {
    request,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Run Engine doctor microphone enumeration or local 3-second input test. */
export async function manageEngineVoice(
  request: VoiceRequest,
  configuredPath = "",
): Promise<ManagementResult> {
  if (request.action !== "list" && request.action !== "test") {
    throw new EngineError(makeError("INVALID_VOICE_ACTION", "Unsupported microphone diagnostic action.", "VALIDATION"));
  }
  if (request.action === "list" && request.device) {
    throw new EngineError(makeError("INVALID_VOICE_REQUEST", "Device must be empty when listing microphones.", "VALIDATION"));
  }
  if (request.device && (request.device.trim().length > 1024 || /[\\r\\n\\0]/.test(request.device))) {
    throw new EngineError(makeError("INVALID_MICROPHONE_ID", "Invalid microphone identifier.", "VALIDATION"));
  }
  return invoke<ManagementResult>("engine_voice_manage", {
    request: { action: request.action, device: request.device?.trim() || null },
    configuredPath: configuredPath.trim() || null,
  });
}


/** Request one explicit screen capture from the pinned Engine. No background capture is started. */
export async function observeEngineDesktop(
  monitorId: string | null = null,
  configuredPath = "",
): Promise<EngineObservationResult> {
  if (monitorId && (monitorId.trim().length > 256 || monitorId.includes("\0"))) {
    throw new EngineError(makeError("INVALID_MONITOR", "Invalid monitor identifier.", "VALIDATION"));
  }
  return invoke<EngineObservationResult>("engine_observe", {
    monitorId: monitorId?.trim() || null,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Read the authoritative RuntimeSettings snapshot owned by the Engine. */
export async function getEngineRuntimeSettings(configuredPath = ""): Promise<EngineRuntimeSettingsResult> {
  return invoke<EngineRuntimeSettingsResult>("engine_runtime_settings_get", {
    configuredPath: configuredPath.trim() || null,
  });
}

/** Update only the closed RuntimeSettingsPatch fields supported by Engine v0.5.2. */
export async function updateEngineRuntimeSettings(
  patch: EngineRuntimeSettingsPatch,
  configuredPath = "",
): Promise<EngineRuntimeSettingsResult> {
  const keys = Object.keys(patch);
  const allowed = new Set(["mode", "pacing", "motion_trail", "skin", "locale", "hud_anchor", "hud_style", "muted"]);
  if (!keys.length || keys.some((key) => !allowed.has(key))) {
    throw new EngineError(makeError("INVALID_RUNTIME_SETTINGS", "Runtime settings update is empty or contains an unsupported field.", "VALIDATION"));
  }
  return invoke<EngineRuntimeSettingsResult>("engine_runtime_settings_update", {
    patch,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Manage profile memory through authenticated Engine IPC v2; never process argv. */
export async function manageEngineMemory(
  request: MemoryRequest,
  configuredPath = "",
): Promise<MemoryResult> {
  if (request.action === "add" && (!request.entry?.trim() || request.entry.length > 1500 || request.entry.includes("\0"))) {
    throw new EngineError(makeError("INVALID_MEMORY_ENTRY", "Memory entries must contain 1–1500 characters and no NUL bytes.", "VALIDATION"));
  }
  if (request.action === "forget" && (request.index == null || request.profile == null || request.revision == null)) {
    throw new EngineError(makeError("STALE_MEMORY", "Reload Memory before removing an entry.", "VALIDATION"));
  }
  return invoke<MemoryResult>("engine_memory_manage", {
    request,
    configuredPath: configuredPath.trim() || null,
  });
}


/** Run a closed, typed Engine daemon action. No free-form argv is accepted. */
export async function controlEngineDaemon(
  action: EngineDaemonControlAction,
  configuredPath = "",
): Promise<EngineDaemonControlResult> {
  return invoke<EngineDaemonControlResult>("engine_daemon_control", {
    action,
    configuredPath: configuredPath.trim() || null,
  });
}

/** Request an allowlisted Session action; Engine approvals remain authoritative. */
export async function controlEngineSession(action: EngineSessionControlAction): Promise<EngineSessionControlResult> {
  return invoke<EngineSessionControlResult>("engine_session_control", { action });
}

/** Stop the Engine-owned active session operation. */
export async function stopEngineTask(): Promise<void> {
  await invoke<void>("engine_task_stop", {});
}

/** Open the separate topmost Dynamic Notch; never change the main window route. */
export async function openDynamicNotch(): Promise<void> {
  await invoke<void>("bar_show", {});
}


export type ConnectOutcome = "added" | "updated" | "already_connected" | "removed" | "already_disconnected" | "unknown";

/** Engine v0.5.2 `--json connect/disconnect` returns a bare outcome string.
 *  `already_connected` may keep a stale/customized entry and
 *  `already_disconnected` may leave a customized entry in place, so neither
 *  proves current registration state. */
export function parseConnectOutcome(result: EngineRunResult): ConnectOutcome {
  if (!result.ok) return "unknown";
  try {
    const parsed: unknown = JSON.parse(result.stdout.trim());
    if (parsed === "added" || parsed === "updated" || parsed === "already_connected"
      || parsed === "removed" || parsed === "already_disconnected") return parsed;
  } catch { /* fall through */ }
  return "unknown";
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


export interface EventStreamHandle {
  stop: () => Promise<void>;
}

export async function startEventStream(
  onEvent: (event: EngineEvent, line: string) => void,
  onEnd: (reason: string) => void,
): Promise<EventStreamHandle> {
  const api = tauri();
  if (!api?.core?.invoke) {
    throw new EngineError(
      makeError("NO_BRIDGE", "Live events need the DeskDive Desktop app.", "CONNECTION"),
    );
  }
  const listen = api.event?.listen;
  if (!listen) {
    throw new EngineError(makeError("NO_EVENT_API", "The desktop bridge did not expose the event API.", "ENGINE"));
  }
  let counter = 0;
  let unlisten: (() => void) | null = null;
  let ended = false;
  const release = () => { if (!ended) { ended = true; unlisten?.(); } };
  unlisten = await listen<{ line: string; done?: boolean; error?: string }>("engine-event", (payload) => {
    const data = payload.payload;
    if (data.done) {
      release();
      onEnd(data.error || "event stream closed");
      return;
    }
    const event = parseEventLine(data.line, counter++);
    if (event) onEvent(event, event.raw);
  });
  try {
    await invoke("start_events", {});
  } catch (error) {
    release();
    throw error;
  }
  return {
    stop: async () => {
      try {
        await invoke("stop_events", {});
      } finally {
        release();
      }
    },
  };
}

export async function stopEventStream(): Promise<void> {
  if (!isBridge()) return;
  await invoke("stop_events", {}).catch(() => undefined);
}
