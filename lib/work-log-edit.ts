import type { WorkLog } from "@/lib/workshop-ops";

/**
 * Corrections of the time clocked on an obra (admin only in the UI). Pure functions: they take the list of
 * work logs and return a new one, so they are easy to test and the screen only has to call `writeLogs`.
 *
 * Totals stay consistent because both readers use the same rows: the obra total (`workedMs`) adds every row,
 * and the per-person clock (`personMs`) uses the latest row's `carriedMs` + its own duration. After any edit
 * `carriedMs` of the later rows of the same person and obra is recomputed from the rows that come before.
 */

export type LogEditResult = { ok: true; logs: WorkLog[] } | { ok: false; error: string };

const MINUTE = 60_000;

function time(value: string | null | undefined) {
  if (!value) return NaN;
  return new Date(value).getTime();
}

export function logDurationMs(log: WorkLog, now = Date.now()) {
  const start = time(log.startedAt);
  const end = log.endedAt ? time(log.endedAt) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

/** Rows of one obra (or internal service), oldest first. */
export function logsOfTarget(logs: WorkLog[], kind: WorkLog["kind"], targetId: string) {
  return logs.filter((item) => item.kind === kind && item.targetId === targetId).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Sum of the rows of an obra, the same figure as `workedMs`. */
export function totalMs(logs: WorkLog[], kind: WorkLog["kind"], targetId: string, now = Date.now()) {
  return logsOfTarget(logs, kind, targetId).reduce((sum, item) => sum + logDurationMs(item, now), 0);
}

/**
 * Rows that carry a `carriedMs` get it back in line with the rows that precede them for the same person
 * and target (their earlier durations). Rows without it (older data) stay as they are.
 */
export function recomputeCarried(logs: WorkLog[], userId: string, kind: WorkLog["kind"], targetId: string): WorkLog[] {
  const chain = logs.filter((item) => item.userId === userId && item.kind === kind && item.targetId === targetId).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const carried = new Map<string, number>();
  let before = 0;
  for (const item of chain) {
    carried.set(item.id, before);
    before += logDurationMs(item, time(item.endedAt) || Date.now());
  }
  return logs.map((item) => (carried.has(item.id) && typeof item.carriedMs === "number" ? { ...item, carriedMs: carried.get(item.id)! } : item));
}

function validate(start: string, end: string | null, now: number): string | null {
  const startMs = time(start);
  if (!Number.isFinite(startMs)) return "Indica a hora de início.";
  if (startMs > now + MINUTE) return "O início não pode estar no futuro.";
  if (end) {
    const endMs = time(end);
    if (!Number.isFinite(endMs)) return "A hora de fim não é válida.";
    if (endMs <= startMs) return "O fim tem de ser depois do início.";
    if (endMs > now + MINUTE) return "O fim não pode estar no futuro.";
  }
  return null;
}

function overlaps(logs: WorkLog[], userId: string, start: string, end: string | null, ignoreId: string, now: number) {
  const s = time(start);
  const e = end ? time(end) : now;
  return logs.some((item) => {
    if (item.id === ignoreId || item.userId !== userId) return false;
    const is = time(item.startedAt);
    const ie = item.endedAt ? time(item.endedAt) : now;
    return s < ie && is < e;
  });
}

export type LogChange = { userId?: string; startedAt: string; endedAt: string | null };

/** Changes start, end (or reopens with null) and person of one row. */
export function editWorkLog(logs: WorkLog[], id: string, change: LogChange, now = Date.now()): LogEditResult {
  const row = logs.find((item) => item.id === id);
  if (!row) return { ok: false, error: "Esta picagem já não existe." };
  const userId = change.userId ?? row.userId;
  const problem = validate(change.startedAt, change.endedAt, now);
  if (problem) return { ok: false, error: problem };
  if (!change.endedAt && logs.some((item) => item.id !== id && item.userId === userId && !item.endedAt)) {
    return { ok: false, error: "Esta pessoa já tem outro trabalho em curso. Termina-o primeiro." };
  }
  if (overlaps(logs, userId, change.startedAt, change.endedAt, id, now)) {
    return { ok: false, error: "Este período cruza-se com outra picagem da mesma pessoa." };
  }
  let next = logs.map((item) => (item.id === id ? { ...item, userId, startedAt: new Date(change.startedAt).toISOString(), endedAt: change.endedAt ? new Date(change.endedAt).toISOString() : null } : item));
  next = recomputeCarried(next, row.userId, row.kind, row.targetId);
  if (userId !== row.userId) next = recomputeCarried(next, userId, row.kind, row.targetId);
  return { ok: true, logs: next };
}

/** Closes an open row (a technician who forgot to finish) at a chosen time. */
export function closeWorkLog(logs: WorkLog[], id: string, endedAt: string, now = Date.now()): LogEditResult {
  const row = logs.find((item) => item.id === id);
  if (!row) return { ok: false, error: "Esta picagem já não existe." };
  if (row.endedAt) return { ok: false, error: "Esta picagem já está terminada." };
  return editWorkLog(logs, id, { startedAt: row.startedAt, endedAt }, now);
}

export function deleteWorkLog(logs: WorkLog[], id: string): LogEditResult {
  const row = logs.find((item) => item.id === id);
  if (!row) return { ok: false, error: "Esta picagem já não existe." };
  const rest = logs.filter((item) => item.id !== id);
  return { ok: true, logs: recomputeCarried(rest, row.userId, row.kind, row.targetId) };
}

/** A missing entry (nobody started the clock): a closed row with start and end. */
export function addWorkLog(logs: WorkLog[], input: { id: string; userId: string; kind: WorkLog["kind"]; targetId: string; startedAt: string; endedAt: string }, now = Date.now()): LogEditResult {
  if (!input.userId) return { ok: false, error: "Escolhe o técnico." };
  const problem = validate(input.startedAt, input.endedAt, now);
  if (problem) return { ok: false, error: problem };
  if (overlaps(logs, input.userId, input.startedAt, input.endedAt, input.id, now)) {
    return { ok: false, error: "Este período cruza-se com outra picagem da mesma pessoa." };
  }
  const row: WorkLog = { id: input.id, userId: input.userId, kind: input.kind, targetId: input.targetId, startedAt: new Date(input.startedAt).toISOString(), endedAt: new Date(input.endedAt).toISOString() };
  return { ok: true, logs: recomputeCarried([...logs, row], input.userId, input.kind, input.targetId) };
}
