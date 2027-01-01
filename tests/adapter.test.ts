import { describe, expect, it } from "vitest";
import {
  CONNECT_HOSTS,
  classifyProbeFailure,
  extractFacts,
  normalizeStatus,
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
 * connectHost) and src/routes.ts, so they stay valid while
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
    const text = "deskdive 0.6.0-rc1 ready at http://127.0.0.1:11434 (pid 4820)";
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
    expect(parseVersion(null, runResult("deskdive 0.6.0-rc1\n"))).toBe("0.6.0-rc1");
    expect(parseVersion(null, runResult("DeskDive v1.2.3 (windows x64)"))).toBe("v1.2.3");
    expect(parseVersion(null, runResult("deskdive 0.6.0-beta.1"))).toBe("0.6.0-beta.1");
    expect(parseVersion(null, runResult("deskdive 0.6.0-beta.1+build5"))).toBe(
      "0.6.0-beta.1+build5",
    );
    expect(parseVersion(null, runResult("version 2.0"))).toBe("2.0");
  });

  it("prefers the probe result over the fallback result", () => {
    expect(
      parseVersion(runResult("deskdive 0.5.2"), runResult("deskdive 0.6.0-rc1")),
    ).toBe("0.6.0-rc1");
  });

  it("falls back to the other result when the probe stdout is empty", () => {
    expect(parseVersion(runResult("deskdive 0.4.0"), runResult("  \n"))).toBe("0.4.0");
    expect(parseVersion(runResult("deskdive 0.4.0"), null)).toBe("0.4.0");
  });

  it("uses the first non-empty line", () => {
    expect(parseVersion(null, runResult("\n\ndeskdive 0.6.0-rc1\nmore"))).toBe("0.6.0-rc1");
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
    "Native Rust real-time desktop control agent",
    "",
    "Usage: deskdive [OPTIONS] <COMMAND>",
    "",
    "Commands:",
    "  run         Run a desktop control task",
    "  plan        Plan a desktop task",
    "  guide       Render guidance overlays",
    "  agent       Launch an installed coding CLI",
    "  mcp         Serve the six desktop tools over Stdio MCP",
    "  connect     Register DeskDive Stdio MCP with a host",
    "  disconnect  Remove DeskDive Stdio MCP registration",
    "  stop        Stop an active session",
    "  doctor      Check configuration and credentials",
    "  self-check  Run a local self-check",
    "  record      Record desktop frames to MP4",
    "  help        Print this message",
    "",
    "Options:",
    "  --json      Emit JSON",
    "  --version   Print version",
    "  --help      Print help",
  ].join("\n");

  it("extracts the eleven v0.6 subcommands in order", () => {
    expect(parseHelpCommands(help)).toEqual([
      "run", "plan", "guide", "agent", "mcp", "connect", "disconnect",
      "stop", "doctor", "self-check", "record", "help",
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
    expect(parseHelpCommands("  doctor  a\n  doctor  b\n  stop  c")).toEqual([
      "doctor",
      "stop",
    ]);
  });

  it("handles CRLF line endings and empty help", () => {
    expect(parseHelpCommands("  doctor  a\r\n  stop  b\r\n")).toEqual(["doctor", "stop"]);
    expect(parseHelpCommands("")).toEqual([]);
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
  // Engine v0.6 `doctor --json` shape (runtime.rs run_doctor_cmd).
  const doctor: Json = {
    config: { ok: true, path: "/home/x/.config/deskdive/deskdive.toml", detail: "version=3 providers=1" },
    auth_checked: true,
    credentials_ok: true,
    display: { graphical: true, native_wayland: false, capture_ready: true },
    audio: { echo_cancellation: "available" },
    ffmpeg: { available: false, path: "" },
  };

  it("maps each v0.6 doctor section to a fact", () => {
    const facts = extractFacts(doctor);
    expect(facts.config.state).toBe("pass");
    expect(facts.config.detail).toContain("version=3");
    expect(facts.credentials.state).toBe("pass");
    expect(facts.display.state).toBe("pass");
    expect(facts.capture.state).toBe("pass");
    expect(facts.audio.detail).toContain("echo cancellation");
    expect(facts.ffmpeg.state).toBe("fail");
  });

  it("builds the six grouped health checks", () => {
    const facts = extractFacts(doctor);
    expect(facts.checks.map((check) => check.id)).toEqual([
      "config", "credentials", "display", "capture", "audio", "ffmpeg",
    ]);
    const byId = Object.fromEntries(facts.checks.map((check) => [check.id, check]));
    expect(byId.config.group).toBe("engine");
    expect(byId.capture.group).toBe("desktop");
    expect(byId.audio.group).toBe("voice");
    expect(byId.ffmpeg.group).toBe("system");
  });

  it("credentials are unknown until doctor --auth actually checks them", () => {
    const facts = extractFacts({ ...doctor, auth_checked: false, credentials_ok: true });
    expect(facts.credentials.state).toBe("unknown");
    expect(facts.credentials.detail).toContain("doctor --auth");
  });

  it("reports a failing config and missing capture honestly", () => {
    const facts = extractFacts({
      config: { ok: false, path: "deskdive.toml", detail: "version must be 3" },
      display: { graphical: true, native_wayland: true, capture_ready: false },
    });
    expect(facts.config.state).toBe("fail");
    expect(facts.display.detail).toContain("Wayland");
    expect(facts.capture.state).toBe("fail");
    expect(facts.ffmpeg.state).toBe("unknown");
  });

  it("redacts secret-bearing doctor fields before exposing facts", () => {
    const facts = extractFacts({
      config: { ok: true, path: "deskdive.toml", detail: "api_key=supersecretvalue123" },
    });
    expect(JSON.stringify(facts)).not.toContain("supersecretvalue123");
  });

  it("reports everything unknown for a null doctor payload (engine offline)", () => {
    const facts = extractFacts(null);
    expect(facts.config).toEqual({ state: "unknown", detail: "not reported" });
    expect(facts.checks).toHaveLength(6);
    expect(facts.checks.every((check) => check.state === "unknown")).toBe(true);
  });

  it("does not invent facts for sections the doctor payload omits", () => {
    const facts = extractFacts({ config: { ok: true, detail: "version=3 providers=0" } });
    expect(facts.config.state).toBe("pass");
    expect(facts.capture.state).toBe("unknown");
    expect(facts.audio.state).toBe("unknown");
  });
});

// ---------------------------------------------------------------------------
// CONNECT_HOSTS (IPC contract constant)
// ---------------------------------------------------------------------------
describe("CONNECT_HOSTS", () => {
  it("is exactly the seven v0.6 allowlisted MCP hosts, without duplicates", () => {
    expect([...CONNECT_HOSTS]).toEqual([
      "claude-code",
      "codex",
      "gemini-cli",
      "opencode",
      "cursor",
      "antigravity",
      "github-copilot",
    ]);
    expect(new Set(CONNECT_HOSTS).size).toBe(CONNECT_HOSTS.length);
  });
});
