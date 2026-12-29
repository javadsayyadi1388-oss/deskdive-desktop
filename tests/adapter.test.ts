import { describe, expect, it } from "vitest";
import {
  CONNECT_HOSTS,
  classifyProbeFailure,
  extractFacts,
  normalizeStatus,
  parseEventLine,
  parseHelpCommands,
  parseVersion,
  redact,
  redactValue,
  safeJson,
} from "../src/engine/adapter";
import type { EngineRunResult, Json } from "../src/engine/types";

/**
 * Unit tests for the pure functions in src/engine/adapter.ts.
 *
 * These intentionally avoid the Tauri bridge (probeEngine/runEngine/
 * connectHost/startEventStream) and src/routes.ts, so they stay valid while
 * the frontend and the Rust backend are refactored around the fixed IPC
 * contract documented in docs/ipc-contract.md.
 */

function runResult(stdout: string, overrides: Partial<EngineRunResult> = {}): EngineRunResult {
  return {
    kind: "probe",
    ok: true,
    code: 0,
    stdout,
    stderr: "",
    durationMs: 12,
    timedOut: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// redact
// ---------------------------------------------------------------------------
describe("redact", () => {
  it("redacts a Bearer token but keeps the header name", () => {
    const out = redact("Authorization: Bearer abc123.def456-ghi789");
    expect(out).toBe("Authorization: Bearer [redacted]");
    expect(out).not.toContain("abc123");
  });

  it("redacts a Bearer token with '=' separator, case-insensitively", () => {
    expect(redact("authorization=bearer SECRETTOKENVALUE")).toBe(
      "authorization=bearer [redacted]",
    );
  });

  it("redacts sk- style API keys wherever they appear", () => {
    const out = redact("using key sk-proj1234567890abcdef for the brain role");
    expect(out).toBe("using key [redacted] for the brain role");
    expect(out).not.toContain("sk-proj");
  });

  it("redacts other well-known token prefixes (hf_, ghp_, AIza)", () => {
    expect(redact("hf_abcdefgh12345678")).toBe("[redacted]");
    expect(redact("token ghp_abcdefgh12345678 end")).toBe("token [redacted] end");
    expect(redact("AIzaSyA1234567890abcd")).toBe("[redacted]");
  });

  it("redacts api_key= assignments (lower and upper case)", () => {
    expect(redact("api_key=supersecretvalue123")).toBe("api_key=[redacted]");
    expect(redact("API_KEY=supersecretvalue123")).toBe("API_KEY=[redacted]");
    expect(redact("OPENAI_API_KEY = supersecretvalue123")).toBe(
      "OPENAI_API_KEY = [redacted]",
    );
  });

  it("redacts TOKEN/SECRET/PASSWORD assignments and stops at separators", () => {
    expect(redact("MY_TOKEN=abc123, OTHER=keep")).toBe("MY_TOKEN=[redacted], OTHER=keep");
    expect(redact("PASSWORD=hunter2; next")).toBe("PASSWORD=[redacted]; next");
    expect(redact('CLIENT_SECRET="quoted secret value"')).toBe(
      "CLIENT_SECRET=[redacted]",
    );
  });

  it("redacts quoted JSON secret fields", () => {
    const out = redact('{"api_key": "supersecretvalue", "model": "local"}');
    expect(out).toContain('"api_key": "[redacted]"');
    expect(out).toContain('"model": "local"');
    expect(out).not.toContain("supersecretvalue");
  });

  it("redacts credentials embedded in URLs", () => {
    expect(redact("endpoint https://user:p4ssw0rd@example.com/v1 ok")).toBe(
      "endpoint https://[redacted]@example.com/v1 ok",
    );
    expect(redact("http://admin:secret@127.0.0.1:11434")).toBe(
      "http://[redacted]@127.0.0.1:11434",
    );
  });

  it("leaves ordinary text, versions and loopback URLs untouched", () => {
    const text = "deskdive 0.5.2 ready at http://127.0.0.1:11434 (pid 4820)";
    expect(redact(text)).toBe(text);
  });

  it("handles empty input", () => {
    expect(redact("")).toBe("");
  });
});

// ---------------------------------------------------------------------------
// redactValue
// ---------------------------------------------------------------------------
describe("redactValue", () => {
  it("redacts secret-named keys at any depth and keeps the rest", () => {
    const input: Json = {
      engine: "ready",
      api_key: "supersecretvalue",
      nested: {
        access_token: "tok-value",
        password: "hunter2",
        model: "local model",
        deeper: { client_secret: "shh", endpoint: "http://127.0.0.1:11434" },
      },
    };
    const out = redactValue(input) as Record<string, Json>;
    expect(out.engine).toBe("ready");
    expect(out.api_key).toBe("[redacted]");
    const nested = out.nested as Record<string, Json>;
    expect(nested.access_token).toBe("[redacted]");
    expect(nested.password).toBe("[redacted]");
    expect(nested.model).toBe("local model");
    const deeper = nested.deeper as Record<string, Json>;
    expect(deeper.client_secret).toBe("[redacted]");
    expect(deeper.endpoint).toBe("http://127.0.0.1:11434");
  });

  it("redacts secrets inside string values and arrays", () => {
    const out = redactValue(["Authorization: Bearer abc123token", "plain", 42, true, null]);
    expect(out).toEqual(["Authorization: Bearer [redacted]", "plain", 42, true, null]);
  });

  it("passes primitives through unchanged", () => {
    expect(redactValue(null)).toBeNull();
    expect(redactValue(7)).toBe(7);
    expect(redactValue(false)).toBe(false);
    expect(redactValue("hello")).toBe("hello");
  });

  it("caps recursion depth instead of recursing forever", () => {
    let deep: Json = "leaf";
    for (let i = 0; i < 12; i += 1) deep = { level: deep };
    const out = JSON.stringify(redactValue(deep));
    expect(out).toContain("[depth limit]");
    expect(out).not.toContain("leaf");
  });
});

// ---------------------------------------------------------------------------
// safeJson
// ---------------------------------------------------------------------------
describe("safeJson", () => {
  it("parses objects, arrays and primitives", () => {
    expect(safeJson('{"a":1,"b":[true,null]}')).toEqual({ a: 1, b: [true, null] });
    expect(safeJson("[1,2,3]")).toEqual([1, 2, 3]);
    expect(safeJson("42")).toBe(42);
    expect(safeJson('"text"')).toBe("text");
    expect(safeJson("null")).toBeNull();
  });

  it("returns null for invalid or empty input instead of throwing", () => {
    expect(safeJson("")).toBeNull();
    expect(safeJson("not json")).toBeNull();
    expect(safeJson('{"a":}')).toBeNull();
    expect(safeJson("{'single':'quotes'}")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseVersion
// ---------------------------------------------------------------------------
describe("parseVersion", () => {
  it("extracts a semver from --version output", () => {
    expect(parseVersion(null, runResult("deskdive 0.5.2\n"))).toBe("0.5.2");
    expect(parseVersion(null, runResult("DeskDive v1.2.3 (windows x64)"))).toBe("v1.2.3");
    expect(parseVersion(null, runResult("deskdive 0.6.0-beta.1"))).toBe("0.6.0-beta.1");
    expect(parseVersion(null, runResult("deskdive 0.6.0-beta.1+build5"))).toBe(
      "0.6.0-beta.1+build5",
    );
    expect(parseVersion(null, runResult("version 2.0"))).toBe("2.0");
  });

  it("prefers the probe result over the fallback result", () => {
    expect(
      parseVersion(runResult("deskdive 0.4.0"), runResult("deskdive 0.5.2")),
    ).toBe("0.5.2");
  });

  it("falls back to the other result when the probe stdout is empty", () => {
    expect(parseVersion(runResult("deskdive 0.4.0"), runResult("  \n"))).toBe("0.4.0");
    expect(parseVersion(runResult("deskdive 0.4.0"), null)).toBe("0.4.0");
  });

  it("uses the first non-empty line", () => {
    expect(parseVersion(null, runResult("\n\ndeskdive 0.5.2\nmore"))).toBe("0.5.2");
  });

  it("returns the trimmed first line (capped) when no version is present", () => {
    expect(parseVersion(null, runResult("deskdive development build"))).toBe(
      "deskdive development build",
    );
    const long = "x".repeat(200);
    expect(parseVersion(null, runResult(long))).toHaveLength(80);
  });

  it("returns null when there is no output at all", () => {
    expect(parseVersion(null, null)).toBeNull();
    expect(parseVersion(runResult(""), runResult(""))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// classifyProbeFailure
// ---------------------------------------------------------------------------
describe("classifyProbeFailure", () => {
  it("treats the explicit engine-not-found marker as not found", () => {
    expect(classifyProbeFailure({
      stderr: "ENGINE_NOT_FOUND: missing executable",
      stdout: "",
      timedOut: false,
    }).phase).toBe("not-found");
  });

  it("does not mistake a timed-out probe for a missing engine", () => {
    const result = classifyProbeFailure({
      stderr: "partial output",
      stdout: "",
      timedOut: true,
    });
    expect(result.phase).toBe("error");
    expect(result.message).toMatch(/timed out/i);
  });

  it("treats an unexplained null exit as an engine error, not not-found", () => {
    expect(classifyProbeFailure({
      stderr: "terminated by signal",
      stdout: "",
      timedOut: false,
    }).phase).toBe("error");
  });
});

// ---------------------------------------------------------------------------
// parseHelpCommands
// ---------------------------------------------------------------------------
describe("parseHelpCommands", () => {
  const help = [
    "DeskDive — desktop agent engine",
    "",
    "Usage: deskdive <COMMAND>",
    "",
    "Commands:",
    "  ui          Start the local HUD",
    "  doctor      Run health checks",
    "  self-check  Run the built-in self check",
    "  connect     Register the MCP server with a host",
    "  mcp         Serve MCP over stdio",
    "  events      Stream engine events",
    "  help        Print this message",
    "",
    "Options:",
    "  --version   Print version",
    "  --help      Print help",
    "  --json      Emit JSON",
  ].join("\n");

  it("extracts indented subcommand names in order", () => {
    expect(parseHelpCommands(help)).toEqual([
      "ui",
      "doctor",
      "self-check",
      "connect",
      "mcp",
      "events",
      "help",
    ]);
  });

  it("ignores section headers, flags and unindented lines", () => {
    const out = parseHelpCommands(
      ["Usage: deskdive", "  usage: deskdive", "  options", "  commands", "  --json", "doctor"].join(
        "\n",
      ),
    );
    expect(out).toEqual([]);
  });

  it("deduplicates repeated command lines", () => {
    expect(parseHelpCommands("  doctor  a\n  doctor  b\n  events  c")).toEqual([
      "doctor",
      "events",
    ]);
  });

  it("handles CRLF line endings and empty help", () => {
    expect(parseHelpCommands("  doctor  a\r\n  events  b\r\n")).toEqual(["doctor", "events"]);
    expect(parseHelpCommands("")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// parseEventLine
// ---------------------------------------------------------------------------
describe("parseEventLine", () => {
  it("parses a JSON event line with all fields", () => {
    const line = JSON.stringify({
      id: "evt-42",
      at: "2026-12-27T20:00:00Z",
      category: "daemon",
      level: "info",
      event: "daemon_ready",
      detail: "control plane answered",
    });
    const event = parseEventLine(line, 0);
    expect(event).not.toBeNull();
    expect(event?.id).toBe("evt-42");
    expect(event?.at).toBe("2026-12-27T20:00:00Z");
    expect(event?.category).toBe("daemon");
    expect(event?.level).toBe("info");
    expect(event?.title).toBe("daemon_ready");
    expect(event?.detail).toBe("control plane answered");
    expect(event?.raw).toBe(line);
  });

  it("normalizes level 'warning' to 'warn' and reads severity", () => {
    expect(parseEventLine('{"level":"warning","message":"careful"}', 1)?.level).toBe("warn");
    expect(parseEventLine('{"severity":"error","message":"boom"}', 2)?.level).toBe("error");
    expect(parseEventLine('{"level":"DEBUG","message":"x"}', 3)?.level).toBe("debug");
  });

  it("defaults unknown or missing levels to info", () => {
    expect(parseEventLine('{"level":"shouty","message":"x"}', 0)?.level).toBe("info");
    expect(parseEventLine('{"message":"x"}', 0)?.level).toBe("info");
  });

  it("converts numeric timestamps (seconds and milliseconds) to ISO", () => {
    const seconds = parseEventLine('{"ts":1766872800,"message":"x"}', 0);
    expect(seconds?.at).toBe(new Date(1766872800 * 1000).toISOString());
    const millis = parseEventLine('{"timestamp":1766872800123,"message":"x"}', 0);
    expect(millis?.at).toBe(new Date(1766872800123).toISOString());
  });

  it("falls back across title/category field aliases", () => {
    const event = parseEventLine('{"kind":"takeover","source":"input","message":"paused"}', 5);
    expect(event?.title).toBe("takeover");
    expect(event?.category).toBe("input");
    expect(event?.detail).toBe("paused");
    expect(event?.id).toMatch(/^evt-\d+-5$/);
  });

  it("redacts nested secrets from JSON event details and raw payloads", () => {
    const event = parseEventLine(JSON.stringify({
      event: "auth_check",
      detail: {
        api_key: "supersecretvalue123",
        message: "Authorization: Bearer abc123.def456",
        safe: "local engine ready",
      },
    }), 8);
    expect(event?.detail).toContain("[redacted]");
    expect(event?.detail).toContain("local engine ready");
    expect(event?.raw).toContain('"api_key":"[redacted]"');
    expect(event?.raw).not.toContain("supersecretvalue123");
    expect(event?.raw).not.toContain("abc123");
  });

  it("redacts credentials from non-JSON event lines", () => {
    const event = parseEventLine("request failed Authorization: Bearer abc123.def456", 9);
    expect(event?.title).toBe("request failed Authorization: Bearer [redacted]");
    expect(event?.detail).toBe(event?.title);
    expect(event?.raw).not.toContain("abc123");
  });

  it("treats non-JSON lines as raw info events", () => {
    const event = parseEventLine("daemon starting on pipe deskdive", 7);
    expect(event?.category).toBe("raw");
    expect(event?.level).toBe("info");
    expect(event?.title).toBe("daemon starting on pipe deskdive");
    expect(event?.detail).toBe("daemon starting on pipe deskdive");
    expect(event?.raw).toBe("daemon starting on pipe deskdive");
    expect(event?.id).toMatch(/^evt-\d+-7$/);
  });

  it("treats JSON arrays and primitives as raw lines", () => {
    expect(parseEventLine("[1,2,3]", 0)?.category).toBe("raw");
    expect(parseEventLine("42", 0)?.category).toBe("raw");
  });

  it("returns null for empty or whitespace-only lines", () => {
    expect(parseEventLine("", 0)).toBeNull();
    expect(parseEventLine("   \t ", 3)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// normalizeStatus
// ---------------------------------------------------------------------------
describe("normalizeStatus", () => {
  it("maps pass words to pass", () => {
    for (const value of ["ok", "ready", "passed", "healthy", "running", "connected", "enabled", "available"]) {
      expect(normalizeStatus(value).state, value).toBe("pass");
    }
    expect(normalizeStatus(true)).toEqual({ state: "pass", detail: "yes" });
  });

  it("maps fail words to fail", () => {
    for (const value of ["fail", "failed", "error", "down", "stopped", "disabled", "missing", "unavailable", "not found", "denied"]) {
      expect(normalizeStatus(value).state, value).toBe("fail");
    }
    expect(normalizeStatus(false)).toEqual({ state: "fail", detail: "no" });
  });

  it("maps warning words to warning, taking precedence over fail/pass words", () => {
    for (const value of ["warn", "warning", "degraded", "limited", "partial", "pending"]) {
      expect(normalizeStatus(value).state, value).toBe("warning");
    }
    // Warning is checked first, so a mixed message stays a warning.
    expect(normalizeStatus("warning: capture degraded but running").state).toBe("warning");
  });

  it("returns unknown for missing or unrecognized values", () => {
    expect(normalizeStatus(undefined)).toEqual({ state: "unknown", detail: "not reported" });
    expect(normalizeStatus(null)).toEqual({ state: "unknown", detail: "not reported" });
    expect(normalizeStatus("reported")).toEqual({ state: "unknown", detail: "reported" });
    expect(normalizeStatus(42)).toEqual({ state: "unknown", detail: "42" });
  });

  it("reads explicit status fields from objects and summarizes extras", () => {
    const out = normalizeStatus({ status: "ok", pid: 4820, transport: "named_pipe" });
    expect(out.state).toBe("pass");
    expect(out.detail).toContain("pid: 4820");
    expect(out.detail).toContain("transport: named_pipe");
    expect(normalizeStatus({ ok: false }).state).toBe("fail");
    expect(normalizeStatus({ available: true }).state).toBe("pass");
    expect(normalizeStatus({ result: "warning" }).state).toBe("warning");
  });

  it("returns unknown for objects without a status field", () => {
    const out = normalizeStatus({ monitors: 2 });
    expect(out.state).toBe("unknown");
    expect(out.detail).toContain("monitors");
  });
});

// ---------------------------------------------------------------------------
// extractFacts
// ---------------------------------------------------------------------------
describe("extractFacts", () => {
  // A realistic doctor --json payload. NOTE: the exact engine schema is not
  // yet verified on Windows (see docs/feature-coverage.md); extractFacts is
  // deliberately tolerant and this fixture pins its current behavior.
  const doctor: Json = {
    engine: { status: "ready", version: "0.5.2" },
    daemon: { status: "ready", pid: 4820, uptime_seconds: 5400 },
    ipc: { status: "ok", transport: "named_pipe", latency_ms: 3 },
    capture: { status: "ok", backend: "screen", monitors: 2, frame_ms: 9 },
    input_injection: { status: "degraded", note: "elevated window in focus" },
    input_monitoring: { status: "ok" },
    hud: { status: "ok", monitor: "primary" },
    microphone: { status: "missing" },
    recording: { status: "disabled" },
    mcp: { status: "ok", clients: 1 },
    roles: [
      { role: "brain", provider: "ollama", model: "local-model", endpoint: "http://127.0.0.1:11434", status: "ok" },
      { role: "motor", provider: "local", model: "built-in", status: "ok" },
      { role: "verify", provider: "local", model: "built-in", status: "warning" },
    ],
  };

  it("maps each doctor section to a normalized fact", () => {
    const facts = extractFacts(doctor);
    expect(facts.daemon.state).toBe("pass");
    expect(facts.ipc.state).toBe("pass");
    expect(facts.capture.state).toBe("pass");
    expect(facts.inputInjection.state).toBe("warning");
    expect(facts.inputMonitor.state).toBe("pass");
    expect(facts.hud.state).toBe("pass");
    expect(facts.microphone.state).toBe("fail");
    expect(facts.recording.state).toBe("fail");
    expect(facts.mcp.state).toBe("pass");
  });

  it("extracts model roles with provider/model/endpoint/state", () => {
    const facts = extractFacts(doctor);
    expect(facts.roles).toHaveLength(3);
    expect(facts.roles[0]).toEqual({
      role: "brain",
      provider: "ollama",
      model: "local-model",
      endpoint: "http://127.0.0.1:11434",
      state: "pass",
    });
    expect(facts.roles[1].endpoint).toBe("—");
    expect(facts.roles[2].state).toBe("warning");
  });

  it("builds the 11 grouped health checks; models check derives from roles", () => {
    const facts = extractFacts(doctor);
    expect(facts.checks.map((check) => check.id)).toEqual([
      "engine",
      "daemon",
      "ipc",
      "capture",
      "injection",
      "monitor",
      "hud",
      "models",
      "microphone",
      "recording",
      "mcp",
    ]);
    const byId = Object.fromEntries(facts.checks.map((check) => [check.id, check]));
    expect(byId.engine.state).toBe("pass");
    expect(byId.engine.group).toBe("engine");
    expect(byId.capture.group).toBe("desktop");
    expect(byId.microphone.group).toBe("voice");
    expect(byId.mcp.group).toBe("system");
    // One role warns and none fail, so the aggregate models check warns.
    expect(byId.models.state).toBe("warning");
    expect(byId.models.detail).toBe("3 role(s) reported");
  });

  it("redacts secret-bearing model role fields before exposing facts", () => {
    const facts = extractFacts({
      roles: [{
        role: "brain",
        provider: "local",
        model: "private-model",
        endpoint: "https://user:password123@example.test/api",
        api_key: "supersecretvalue123",
        status: "ok",
      }],
    });
    expect(facts.roles[0].model).toBe("private-model");
    expect(facts.roles[0].endpoint).toBe("https://[redacted]@example.test/api");
    expect(JSON.stringify(facts)).not.toContain("password123");
    expect(JSON.stringify(facts)).not.toContain("supersecretvalue123");
  });

  it("supports roles reported as an object map", () => {
    const facts = extractFacts({
      roles: {
        brain: { provider: "ollama", model: "local-model", status: "ok" },
        motor: { provider: "local", model: "built-in", status: "ok" },
      },
    });
    expect(facts.roles.map((role) => role.role)).toEqual(["brain", "motor"]);
    expect(facts.checks.find((check) => check.id === "models")?.state).toBe("pass");
  });

  it("reports everything unknown for a null doctor payload (engine offline)", () => {
    const facts = extractFacts(null);
    expect(facts.daemon).toEqual({ state: "unknown", detail: "not reported" });
    expect(facts.roles).toEqual([]);
    expect(facts.checks).toHaveLength(11);
    expect(facts.checks.every((check) => check.state === "unknown")).toBe(true);
  });

  it("does not invent facts for sections the doctor payload omits", () => {
    const facts = extractFacts({ daemon: { status: "ready" } });
    expect(facts.daemon.state).toBe("pass");
    expect(facts.capture.state).toBe("unknown");
    expect(facts.microphone.state).toBe("unknown");
    expect(facts.roles).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// CONNECT_HOSTS (IPC contract constant)
// ---------------------------------------------------------------------------
describe("CONNECT_HOSTS", () => {
  it("is exactly the six allowlisted MCP hosts, without duplicates", () => {
    expect([...CONNECT_HOSTS]).toEqual([
      "claude-code",
      "codex",
      "opencode",
      "cursor",
      "antigravity",
      "github-copilot",
    ]);
    expect(new Set(CONNECT_HOSTS).size).toBe(CONNECT_HOSTS.length);
  });
});
