import { describe, expect, it } from "vitest";
import { filterCommands, type CommandPaletteItem } from "../src/components/CommandPalette";

const items: CommandPaletteItem[] = [
  { id: "live", en: "Open Live workspace", fa: "باز کردن دسکتاپ زنده", keywords: ["monitor", "مشاهده"], icon: "desktop", run: () => undefined },
  { id: "doctor", en: "Run Engine health diagnostics", fa: "اجرای عیب‌یابی سلامت موتور", keywords: ["doctor", "health"], icon: "diagnostics", run: () => undefined },
  { id: "notch", en: "Open Dynamic Notch", fa: "باز کردن نوار هوشمند", keywords: ["floating bar"], icon: "command", run: () => undefined },
];

describe("command palette filtering", () => {
  it("matches English labels and keywords without case sensitivity", () => {
    expect(filterCommands(items, "DOCTOR").map((item) => item.id)).toEqual(["doctor"]);
    expect(filterCommands(items, "health").map((item) => item.id)).toEqual(["doctor"]);
  });

  it("matches Persian labels and searches with surrounding whitespace", () => {
    expect(filterCommands(items, "  دسکتاپ زنده  ").map((item) => item.id)).toEqual(["live"]);
    expect(filterCommands(items, "نوار هوشمند").map((item) => item.id)).toEqual(["notch"]);
  });

  it("returns no commands for an unsupported action phrase", () => {
    expect(filterCommands(items, "run arbitrary shell").map((item) => item.id)).toEqual([]);
  });

  it("returns the complete allowlisted command set for an empty query", () => {
    expect(filterCommands(items, "   ")).toEqual(items);
  });
});
