export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type EnginePhase = "detecting" | "ready" | "not-found" | "error";

/** Closed `engine_run` kinds; argv lives only in the Rust allowlist. */
export type EngineCommandKind =
  | "probe"
  | "help"
  | "doctor"
  | "doctor_auth"
  | "self_check"
  | "stop"
  | "mcp_config";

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

export interface Fact {
  state: CheckState;
  detail: string;
}

/** Facts derived from the Engine v0.6 `doctor --json` report only. */
export interface EngineFacts {
  config: Fact;
  credentials: Fact;
  display: Fact;
  capture: Fact;
  audio: Fact;
  ffmpeg: Fact;
  checks: HealthCheck[];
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

/** Engine v0.6 task subcommands. */
export type EngineTaskMode = "run" | "plan" | "guide";

export type EngineTaskOutcome =
  | "completed"
  | "planned"
  | "applied_unverified"
  | "cancelled"
  | "failed"
  | "stopped";

/** Parsed v0.6 RunReport projection returned by the Rust bridge. Raw
 *  effect payloads (which can contain typed text) never reach the UI. */
export interface EngineTaskResult {
  outcome: EngineTaskOutcome;
  mode: EngineTaskMode;
  topology: string;
  text: string;
  speech: string;
  turnsExecuted: number;
  effectsCount: number;
  dispositions: string[];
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

/** Parsed `deskdive --json stop` reply. `ipcConnected` is false when no
 *  session listener answered and the Engine only released local inputs. */
export interface EngineStopResult {
  ok: boolean;
  ipcConnected: boolean | null;
  heldAfter: number | null;
  message: string;
}

/** Parsed v0.6 RecordResult projection. */
export interface EngineRecordResult {
  outputPath: string;
  framesWritten: number;
  fileBytes: number;
  durationMs: number;
}
