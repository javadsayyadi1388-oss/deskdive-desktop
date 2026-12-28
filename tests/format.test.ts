import { describe, expect, it } from "vitest";
import {
  bytes,
  clamp,
  formatClock,
  formatDateTime,
  formatDuration,
  safeFileStamp,
} from "../src/engine/format";

/** Unit tests for the pure helpers in src/engine/format.ts. */

describe("formatDuration", () => {
  it("formats sub-second, second and minute ranges", () => {
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(250)).toBe("250 ms");
    expect(formatDuration(999.6)).toBe("1000 ms");
    expect(formatDuration(1500)).toBe("1.5 s");
    expect(formatDuration(59_900)).toBe("59.9 s");
    expect(formatDuration(60_000)).toBe("1m 0s");
    expect(formatDuration(125_000)).toBe("2m 5s");
  });

  it("renders a dash for missing values", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
  });
});

describe("bytes", () => {
  it("formats B, KB and MB with fixed precision", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(512)).toBe("512 B");
    expect(bytes(1024)).toBe("1.0 KB");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(1024 * 1024)).toBe("1.00 MB");
    expect(bytes(5 * 1024 * 1024)).toBe("5.00 MB");
  });
});

describe("clamp", () => {
  it("clamps below, inside and above the range", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(0, 0, 0)).toBe(0);
  });
});

describe("safeFileStamp", () => {
  it("produces a sortable YYYYMMDD-HHMMSS stamp with zero padding", () => {
    const stamp = safeFileStamp(new Date(2026, 0, 5, 9, 7, 3));
    expect(stamp).toBe("20260105-090703");
    expect(stamp).toMatch(/^\d{8}-\d{6}$/);
  });
});

describe("formatClock / formatDateTime", () => {
  it("renders a dash for missing input and echoes invalid input", () => {
    expect(formatClock(null)).toBe("—");
    expect(formatClock(undefined)).toBe("—");
    expect(formatClock("")).toBe("—");
    expect(formatClock("not-a-date")).toBe("not-a-date");
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });

  it("formats a valid ISO timestamp as HH:MM (locale-independent shape)", () => {
    const iso = new Date(2026, 11, 27, 20, 37, 2).toISOString();
    expect(formatClock(iso)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatClock(iso, true)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatDateTime(iso)).toContain("·");
  });
});
