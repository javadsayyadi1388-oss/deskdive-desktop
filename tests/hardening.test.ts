import { describe, expect, it } from "vitest";
import {
  AUDIT_RELEASE,
  GUI_VERSION,
  normalizeStatus,
  parseConnectOutcome,
  parseConnectResult,
  parseStopResult,
  redact,
  redactValue,
} from "../src/engine/adapter";
import { filterCommands, type CommandPaletteItem } from "../src/components/CommandPalette";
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
  it("parses the v0.6 {outcome, path} object", () => {
    expect(parseConnectResult(runResult('{"outcome":"added","path":"/home/x/.claude.json"}')))
      .toEqual({ outcome: "added", path: "/home/x/.claude.json" });
    expect(parseConnectOutcome(runResult('{"outcome":"already_connected","path":"p"}')))
      .toBe("already_connected");
    expect(parseConnectOutcome(runResult('{"outcome":"already_disconnected","path":"p"}')))
      .toBe("already_disconnected");
  });

  it("never guesses success from bare strings, prose or failures", () => {
    // The v0.5.2 bare-string shape is not a v0.6 reply.
    expect(parseConnectOutcome(runResult('"added"'))).toBe("unknown");
    expect(parseConnectOutcome(runResult("Connected codex"))).toBe("unknown");
    expect(parseConnectOutcome(runResult('{"outcome":"added","path":"p"}', false))).toBe("unknown");
    expect(parseConnectOutcome(runResult('{"outcome":"surprise","path":"p"}'))).toBe("unknown");
  });
});

describe("stop reply parsing", () => {
  it("parses a live-session stop reply", () => {
    const stop = parseStopResult(runResult('{"ok":true,"message":"session stopped","held_after":0}'));
    expect(stop).toEqual({ ok: true, ipcConnected: true, heldAfter: 0, message: "session stopped" });
  });

  it("distinguishes no-listener emergency release from a session stop", () => {
    const stop = parseStopResult(runResult(
      '{"ok":true,"ipc_connected":false,"note":"connection refused","held_after":0}',
    ));
    expect(stop.ok).toBe(true);
    expect(stop.ipcConnected).toBe(false);
    expect(stop.heldAfter).toBe(0);
  });

  it("reports unparseable replies as unknown, not success", () => {
    const stop = parseStopResult(runResult("stopped maybe", false));
    expect(stop.ok).toBe(false);
    expect(stop.ipcConnected).toBeNull();
    expect(stop.heldAfter).toBeNull();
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
  it("GUI version matches the 0.0.4 package baseline", () => {
    expect(GUI_VERSION).toBe("0.0.4");
  });

  it("audited engine baseline is the v0.6.0-rc1 release candidate", () => {
    expect(AUDIT_RELEASE).toBe("v0.6.0-rc1");
  });
});
