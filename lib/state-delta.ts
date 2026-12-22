import { deepEqual } from "@/lib/settings-merge";

export const STATE_TABLE_KEYS = [
  "clients",
  "vehicles",
  "articles",
  "suppliers",
  "orders",
  "quotes",
  "lines",
  "purchases",
  "purchaseLines",
  "appointments",
  "invoiceLogs",
] as const;

export type StateTableKey = (typeof STATE_TABLE_KEYS)[number];

export type IdRow = { id: string } & Record<string, unknown>;
export type StateTables = Record<StateTableKey, IdRow[]>;

export type TableDelta = {
  upsert: IdRow[];
  delete: string[];
};

export type StateDeltaPayload = Partial<Record<StateTableKey, TableDelta>> & {
  baseRevision?: number;
  settings?: Record<string, unknown>;
};

export function diffTable(base: readonly IdRow[] | undefined, next: readonly IdRow[]): TableDelta | null {
  const baseMap = new Map<string, IdRow>();
  if (base) {
    for (const row of base) baseMap.set(row.id, row);
  }
  const nextIds = new Set<string>();
  const upsert: IdRow[] = [];
  for (const row of next) {
    nextIds.add(row.id);
    const prev = baseMap.get(row.id);
    if (!prev || !deepEqual(prev, row)) upsert.push(row);
  }
  const removed: string[] = [];
  if (base) {
    for (const row of base) {
      if (!nextIds.has(row.id)) removed.push(row.id);
    }
  }
  if (upsert.length === 0 && removed.length === 0) return null;
  return { upsert, delete: removed };
}

export function buildStateDelta(base: StateTables, next: StateTables): StateDeltaPayload {
  const delta: StateDeltaPayload = {};
  for (const key of STATE_TABLE_KEYS) {
    const tableDelta = diffTable(base[key], next[key]);
    if (tableDelta) delta[key] = tableDelta;
  }
  return delta;
}

export function countDeltaChanges(delta: StateDeltaPayload): number {
  let total = 0;
  for (const key of STATE_TABLE_KEYS) {
    const entry = delta[key];
    if (entry) total += entry.upsert.length + entry.delete.length;
  }
  return total;
}

export function hasStateDeltaChanges(delta: StateDeltaPayload): boolean {
  return countDeltaChanges(delta) > 0 || delta.settings !== undefined;
}
