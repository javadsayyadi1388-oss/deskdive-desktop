export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type EnginePhase = "detecting" | "ready" | "not-found" | "error";

export type EngineCommandKind =
  | "probe"
  | "help"
  | "doctor"
  | "doctor_auth"
  | "self_check";

export interface EngineRunResult {
  kind: string;
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

export interface EngineProbe {
  mode: "bridge" | "browser";
  phase: EnginePhase;
  version: string | null;
  executable: string | null;
  platform: string;
  commands: string[];
  message: string;
  probedAt: string;
}

export type CheckState = "pass" | "fail" | "warning" | "unknown" | "not-applicable";

export interface HealthCheck {
  id: string;
  state: CheckState;
  detail: string;
  group: "engine" | "desktop" | "models" | "voice" | "system";
}

export interface EngineFacts {
  daemon: { state: CheckState; detail: string };
  ipc: { state: CheckState; detail: string };
  capture: { state: CheckState; detail: string };
  inputInjection: { state: CheckState; detail: string };
  inputMonitor: { state: CheckState; detail: string };
  hud: { state: CheckState; detail: string };
  microphone: { state: CheckState; detail: string };
  recording: { state: CheckState; detail: string };
  mcp: { state: CheckState; detail: string };
  models: { state: CheckState; detail: string };
  checks: HealthCheck[];
  roles: { role: string; provider: string; model: string; endpoint: string; state: CheckState }[];
}

export interface EngineEvent {
  id: string;
  at: string;
  category: string;
  level: "trace" | "debug" | "info" | "warn" | "error";
  title: string;
  detail: string;
  raw: string;
}

export interface AppErrorShape {
  code: string;
  message: string;
  userMessage: string;
  category:
    | "ENGINE"
    | "CONNECTION"
    | "CONFIG"
    | "MODEL"
    | "PERMISSION"
    | "SECURITY"
    | "VALIDATION"
    | "FILESYSTEM"
    | "UNKNOWN";
  recoverable: boolean;
  details?: unknown;
}


export type EngineTaskOutcome =
  | "completed"
  | "planned"
  | "applied_unverified"
  | "cancelled"
  | "failed"
  | "stopped";

export interface EngineTaskResult {
  outcome: EngineTaskOutcome;
  sessionId: string;
  text: string | null;
  failure: Json | null;
  durationMs: number;
}

export type EngineTaskUiState =
  | "submitting"
  | "running"
  | "completed"
  | "planned"
  | "unverified"
  | "cancelled"
  | "stopped"
  | "failed"
  | "stop_requested"
  | "error";

export interface EngineTaskStateEvent {
  state: EngineTaskUiState;
  outcome?: EngineTaskOutcome;
  durationMs?: number;
  generation?: number;
}

export type EngineSessionState = "ready" | "listening" | "running" | "paused" | "editing" | "reviewing" | "terminated";

export interface EngineTaskStatus {
  sessionId: string;
  state: EngineSessionState;
  pauseCause: string | null;
}

export type EngineSessionControlAction = "pause" | "resume" | "reset";

export interface EngineSessionControlResult {
  action: EngineSessionControlAction;
  accepted: boolean;
  resetOutcome: Json | null;
}

export type EngineDaemonControlAction = "start" | "status" | "stop" | "logs";

export interface EngineDaemonControlResult {
  action: EngineDaemonControlAction;
  ok: boolean;
  output: string;
  status: EngineTaskStatus | null;
  durationMs: number;
}

export type ProviderAction = "list" | "add" | "edit" | "remove" | "route" | "test";
export type ProviderRole = "speech" | "brain" | "decide" | "motor" | "verify";

export interface ProviderFields {
  kind?: string | null;
  protocol?: string | null;
  endpoint?: string | null;
  model?: string | null;
  apiKeyEnv?: string | null;
  credentialName?: string | null;
  thinking?: boolean | null;
}

export interface ProviderRequest {
  action: ProviderAction;
  name?: string | null;
  rename?: string | null;
  fields?: ProviderFields | null;
  role?: ProviderRole | null;
  provider?: string | null;
  model?: string | null;
}

export interface ManagementResult {
  action: string;
  ok: boolean;
  data: Json | null;
  output: string;
  durationMs: number;
}

export type CredentialAction = "list" | "set" | "remove";

export interface CredentialRequest {
  action: CredentialAction;
  name?: string | null;
  secret?: string | null;
}

export interface ActivityQuery {
  area: "history" | "usage";
  days: number;
}
export interface RecordingRequest { action: "start" | "status" | "stop"; }
export interface VoiceRequest { action: "list" | "test"; device?: string | null; }

export type MemoryAction = "list" | "add" | "forget" | "reload";
export interface MemoryRequest {
  action: MemoryAction;
  entry?: string | null;
  profile?: string | null;
  revision?: number | null;
  index?: number | null;
}
export interface MemoryResult {
  action: MemoryAction;
  profile: string;
  revision: number;
  entries: string[];
  durationMs: number;
}

export interface EngineRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface EngineMonitorInfo {
  id: string;
  bounds: EngineRect;
  scaleFactor: number;
  primary: boolean;
  workArea: EngineRect | null;
}
export interface EngineWindowInfo {
  id: string;
  title: string;
  app: string | null;
  editable: boolean | null;
  bounds: EngineRect | null;
}
export interface EnginePointerState {
  point: { x: number; y: number };
  left: boolean;
  right: boolean;
  scroll: number;
}
export interface EngineObservationResult {
  observationId: number;
  bounds: EngineRect;
  imageDataUrl: string;
  monitors: EngineMonitorInfo[];
  activeWindow: EngineWindowInfo | null;
  pointer: EnginePointerState | null;
  capturedAtMs: number;
  durationMs: number;
}

export type EngineExecutionMode = "standard" | "step_confirm" | "dry_run" | "guide";
export type EngineActionPacing = "calm" | "standard" | "fast";
export type EngineLocale = "en" | "zh-CN" | "ja" | "ko" | "es" | "pt-BR" | "ru" | "de" | "tr";
export type EngineHudAnchor = "top-left" | "top-right" | "middle-left" | "middle-right" | "bottom-left" | "bottom-right";
export type EngineHudStyle = "companion" | "pill" | "tray-only";
export interface EngineRuntimeSettings {
  revision: number;
  mode: EngineExecutionMode;
  pacing: EngineActionPacing;
  motion_trail: boolean;
  skin: string;
  locale: EngineLocale;
  hud_anchor: EngineHudAnchor;
  hud_style: EngineHudStyle;
  muted: boolean;
}
export interface EngineRuntimeSettingsPatch {
  mode?: EngineExecutionMode;
  pacing?: EngineActionPacing;
  motion_trail?: boolean;
  skin?: string;
  locale?: EngineLocale;
  hud_anchor?: EngineHudAnchor;
  hud_style?: EngineHudStyle;
  muted?: boolean;
}
export interface EngineRuntimeSettingsResult {
  settings: EngineRuntimeSettings;
  durationMs: number;
}
