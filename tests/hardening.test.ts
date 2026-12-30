import { describe, expect, it } from "vitest";
import {
  GUI_VERSION,
  normalizeStatus,
  parseConnectOutcome,
  parseEventLine,
  redact,
  redactValue,
} from "../src/engine/adapter";
import { filterCommands, type CommandPaletteItem } from "../src/components/CommandPalette";
import { reportedRecordingActive } from "../src/pages/activity-utils";
import type { EngineRunResult } from "../src/engine/types";

function runResult(stdout: string, ok = true): EngineRunResult {
  return { kind: "connect:codex", ok, code: ok ? 0 : 1, stdout, stderr: "", durationMs: 1, timedOut: false };
}

describe("redaction hardening", () => {
  it("redacts x-api-key, auth_token, access_key and fragment parameters", () => {
    expect(redact('{"x-api-key": "abc123secret"}')).not.toContain("abc123secret");
    expect(redact('{"auth_token": "abc123secret"}')).not.toContain("abc123secret");
    expect(redact("https://example.test/cb#access_token=abc123secret&x=1")).not.toContain("abc123secret");
    expect(redact("https://example.test/?key=abc123secret")).not.toContain("abc123secret");
  });

  it("redacts sensitive object keys but keeps credential names", () => {
    const out = redactValue({
      private_key: "abc",
      authorization: "Bearer abc",
      credential_name: "provider_key",
      api_key_env: "OPENAI_API_KEY",
    }) as Record<string, unknown>;
    expect(out.private_key).toBe("[redacted]");
    expect(out.authorization).toBe("[redacted]");
    expect(out.credential_name).toBe("provider_key");
    expect(out.api_key_env).toBe("OPENAI_API_KEY");
  });
});

describe("normalizeStatus negation", () => {
  it("never reports negated states as pass", () => {
    expect(normalizeStatus("not ready").state).toBe("fail");
    expect(normalizeStatus("disconnected").state).toBe("fail");
    expect(normalizeStatus("not connected").state).toBe("fail");
    expect(normalizeStatus("ready").state).toBe("pass");
  });
});

describe("connect outcome parsing", () => {
  it("parses the bare v0.5.2 outcome strings", () => {
    expect(parseConnectOutcome(runResult('"added"'))).toBe("added");
    expect(parseConnectOutcome(runResult('"already_connected"'))).toBe("already_connected");
    expect(parseConnectOutcome(runResult('"already_disconnected"'))).toBe("already_disconnected");
    expect(parseConnectOutcome(runResult("Connected codex"))).toBe("unknown");
    expect(parseConnectOutcome(runResult('"added"', false))).toBe("unknown");
  });
});

describe("schema 1 event lines", () => {
  const line = (sequence: string, fact: unknown) => JSON.stringify({
    stamp: {
      schema: 1,
      instance_id: "00000000-0000-0000-0000-000000000001",
      sequence,
      mono_us: "123",
    },
    session_id: "session-1",
    fact,
  });

  it("uses instance+sequence as the dedupe id and names the fact", () => {
    const event = parseEventLine(line("7", { turn_opened: {} }), 0);
    expect(event?.id).toBe("00000000-0000-0000-0000-000000000001:7");
    expect(event?.title).toBe("turn opened");
  });

  it("surfaces gap facts as warnings with the missing range", () => {
    const event = parseEventLine(line("12", { gap: { first_missing: "8", last_missing: "12" } }), 0);
    expect(event?.level).toBe("warn");
    expect(event?.title).toContain("8");
    expect(event?.title).toContain("12");
  });
});

describe("recording contradiction", () => {
  it("treats contradictory state/boolean payloads as unknown, never idle", () => {
    expect(reportedRecordingActive({ recording: { active: false, state: "recording" } })).toBeNull();
    expect(reportedRecordingActive({ recording: { active: true, state: "idle" } })).toBeNull();
    expect(reportedRecordingActive({ recording: { active: false, state: "idle" } })).toBe(false);
  });
});

describe("command palette Persian variants", () => {
  const items: CommandPaletteItem[] = [
    { id: "live", en: "Open Live", fa: "باز کردن دسکتاپ زنده", keywords: ["مشاهده"], icon: "desktop", run: () => undefined },
  ];
  it("matches Arabic ي/ك spellings against Persian labels", () => {
    expect(filterCommands(items, "دسكتاپ").map((i) => i.id)).toEqual(["live"]);
    expect(filterCommands(items, "زنده").map((i) => i.id)).toEqual(["live"]);
  });
});

describe("version consistency", () => {
  it("GUI version matches the 0.0.3 package baseline", () => {
    expect(GUI_VERSION).toBe("0.0.3");
  });
});
