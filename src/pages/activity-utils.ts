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
