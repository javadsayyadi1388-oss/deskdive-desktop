export interface HistorySearchStep {
  action?: string;
  disposition?: string;
}

export interface HistorySearchRecord {
  state?: string;
  session_id?: string;
  generation_id?: number;
  turn_id?: number;
  steps?: readonly HistorySearchStep[];
}

/** Match a history record using only metadata returned by the Engine. */
export function filterHistoryRecords<T extends HistorySearchRecord>(
  records: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...records];

  return records.filter((record) => {
    const values: unknown[] = [
      record.state,
      record.session_id,
      record.generation_id,
      record.turn_id,
      ...(record.steps ?? []).flatMap((step) => [step.action, step.disposition]),
    ];
    return values.some((value) =>
      String(value ?? "").toLocaleLowerCase().includes(needle),
    );
  });
}

/** Return one bounded page from an already filtered Engine result set. */
export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): T[] {
  const safeSize = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const safePage = Number.isFinite(page) ? Math.max(0, Math.floor(page)) : 0;
  const start = safePage * safeSize;
  return items.slice(start, start + safeSize);
}


export type RecordingActivityState = boolean | null;

/** Unwrap the v0.5.2 externally-tagged Recording response and report active states. */
export function recordingStatusRecord(value: unknown): Record<string, unknown> {
  const root = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  for (const key of ["recording", "status"]) {
    const nested = root[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      return nested as Record<string, unknown>;
    }
  }
  return root;
}

/** Null means the Engine did not report a state we can safely interpret. */
export function reportedRecordingActive(value: unknown): RecordingActivityState {
  const status = recordingStatusRecord(value);
  const state = typeof status.state === "string" ? status.state.toLocaleLowerCase() : "";
  const fromState = ["recording", "protected_paused", "stopping"].includes(state) ? true
    : state === "idle" ? false : null;
  const fromBoolean = typeof status.active === "boolean" ? status.active
    : typeof status.recording === "boolean" ? status.recording : null;
  // Contradictory payloads are unknown, never idle.
  if (fromState !== null && fromBoolean !== null && fromState !== fromBoolean) return null;
  return fromState ?? fromBoolean;
}
