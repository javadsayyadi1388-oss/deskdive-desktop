import { describe, expect, it } from "vitest";
import {
  filterHistoryRecords,
  paginateItems,
  recordingStatusRecord,
  reportedRecordingActive,
} from "../src/pages/activity-utils";

const records = Array.from({ length: 45 }, (_, index) => ({
  state: index % 2 === 0 ? "completed" : "failed",
  session_id: `session-${index.toString().padStart(2, "0")}`,
  generation_id: index + 100,
  turn_id: index + 1,
  steps: [{ action: index === 7 ? "desktop_observe" : "text_reply", disposition: "accepted" }],
}));

describe("filterHistoryRecords", () => {
  it("matches state, session, generation, turn and step metadata case-insensitively", () => {
    expect(filterHistoryRecords(records, "SESSION-07")).toEqual([records[7]]);
    expect(filterHistoryRecords(records, "DESKTOP_OBSERVE")).toEqual([records[7]]);
    expect(filterHistoryRecords(records, "FAILED")).toEqual(records.filter((item) => item.state === "failed"));
    expect(filterHistoryRecords(records, "107")).toEqual([records[7]]);
    expect(filterHistoryRecords(records, "  ")).toEqual(records);
  });

  it("does not mutate the source array", () => {
    const original = [...records];
    filterHistoryRecords(records, "session-01");
    expect(records).toEqual(original);
  });
});

describe("paginateItems", () => {
  it("returns bounded pages without overlapping items", () => {
    expect(paginateItems(records, 0, 20)).toHaveLength(20);
    expect(paginateItems(records, 1, 20)).toEqual(records.slice(20, 40));
    expect(paginateItems(records, 2, 20)).toEqual(records.slice(40));
  });

  it("normalizes negative pages and non-positive page sizes", () => {
    expect(paginateItems(records, -2, 0)).toEqual([records[0]]);
  });

  it("returns an empty page beyond the available records", () => {
    expect(paginateItems(records, 10, 20)).toEqual([]);
  });
});


describe("Engine recording status", () => {
  it("unwraps the v0.5.2 recording response", () => {
    expect(recordingStatusRecord({ recording: { state: "recording", elapsed_secs: 12 } }))
      .toEqual({ state: "recording", elapsed_secs: 12 });
  });

  it("treats recording, protected-paused and stopping as active", () => {
    for (const state of ["recording", "protected_paused", "stopping"]) {
      expect(reportedRecordingActive({ recording: { state } })).toBe(true);
    }
  });

  it("treats idle as inactive and unknown states as unknown", () => {
    expect(reportedRecordingActive({ recording: { state: "idle" } })).toBe(false);
    expect(reportedRecordingActive({ recording: { state: "unavailable" } })).toBeNull();
    expect(reportedRecordingActive({})).toBeNull();
  });

  it("honors explicit booleans without guessing", () => {
    expect(reportedRecordingActive({ recording: { active: true } })).toBe(true);
    expect(reportedRecordingActive({ status: { recording: false } })).toBe(false);
  });
});
