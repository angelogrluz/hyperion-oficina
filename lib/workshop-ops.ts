import { cloudBlankMode } from "@/lib/cloud-session";

const SERVICES_KEY = "hyperion-oficina-servicos-internos";
const ASSIGN_KEY = "hyperion-oficina-tecnicos";
const LOG_KEY = "hyperion-oficina-tempos";
const PUNCH_KEY = "hyperion-oficina-pontos";
const listeners = new Set<() => void>();
// One shared empty list: a snapshot that is a new array on every read would make React re-render without end.
const EMPTY: never[] = [];

export type InternalService = { id: string; name: string; active: boolean };

/** Waiting state of an obra: it decides the section on the home page and overrides the technician grouping. */
export type Waiting = "tecnico" | "material" | "estrada" | "verificacao";

/**
 * One row per obra. `userId` is "" when the row only carries a waiting state (no technician).
 * `waiting` is optional, so rows saved before this field existed keep working unchanged.
 */
export type Assignment = { orderId: string; userId: string; position: number; waiting?: Waiting };

export const WAITING_LABEL: Record<Waiting, string> = {
  tecnico: "Aguarda técnico",
  material: "Aguarda material",
  estrada: "Teste de estrada",
  verificacao: "Aguarda verificação",
};

export function isWaiting(value: unknown): value is Waiting {
  return value === "tecnico" || value === "material" || value === "estrada" || value === "verificacao";
}

export type WorkLog = {
  id: string;
  userId: string;
  kind: "obra" | "interno";
  targetId: string;
  startedAt: string;
  endedAt: string | null;
  carriedMs?: number;
};

export type Punch = { id: string; userId: string; inAt: string; outAt: string | null };

const defaultServices: InternalService[] = [
  { id: "srv-limpeza", name: "Limpeza de oficina", active: true },
  { id: "srv-deslocacao", name: "Deslocação de carros", active: true },
  { id: "srv-pausa", name: "Pausa", active: true },
];

const defaultAssignments: Assignment[] = [
  { orderId: "o-ana", userId: "u-joao", position: 0 },
  { orderId: "o-joao", userId: "u-joao", position: 1 },
  { orderId: "o-rui", userId: "u-joao", position: 2 },
  { orderId: "o-helena", userId: "u-bernardo", position: 0 },
  { orderId: "o-master", userId: "u-bernardo", position: 1 },
];

const defaultLogs: WorkLog[] = [
  { id: "log-demo", userId: "u-joao", kind: "obra", targetId: "o-ana", startedAt: "2026-11-04T09:00:00.000Z", endedAt: "2026-11-04T10:15:00.000Z" },
];

const defaultPunches: Punch[] = [
  { id: "punch-demo", userId: "u-joao", inAt: "2026-11-04T08:30:00.000Z", outAt: "2026-11-04T18:00:00.000Z" },
];

function notify() {
  listeners.forEach((listener) => listener());
}

const cache = new Map<string, { raw: string; value: unknown }>();

function read<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  const raw = localStorage.getItem(key) ?? "";
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return (raw ? hit.value : fallback) as T;
  let value: T = fallback;
  if (raw) {
    try { value = JSON.parse(raw) as T; } catch { value = fallback; }
  }
  cache.set(key, { raw, value });
  return raw ? value : fallback;
}

function write<T>(key: string, value: T) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(key, JSON.stringify(value));
  notify();
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite());
}

export function subscribeOps(listener: () => void) {
  listeners.add(listener);
  const onSettings = () => listener();
  if (typeof window !== "undefined") window.addEventListener("oficinaplan-settings", onSettings);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("oficinaplan-settings", onSettings);
  };
}

export function readServices() {
  const items = read<InternalService[] | null>(SERVICES_KEY, null);
  return items?.length ? items : defaultServices;
}
export function writeServices(items: InternalService[]) {
  write(SERVICES_KEY, items);
}

export function readAssignments() {
  if (typeof localStorage !== "undefined" && cloudBlankMode() && !localStorage.getItem(ASSIGN_KEY)) return EMPTY as Assignment[];
  return read<Assignment[] | null>(ASSIGN_KEY, null) ?? defaultAssignments;
}
export function writeAssignments(items: Assignment[]) {
  write(ASSIGN_KEY, items);
}

export function readLogs() {
  if (typeof localStorage !== "undefined" && cloudBlankMode() && !localStorage.getItem(LOG_KEY)) return EMPTY as WorkLog[];
  return read<WorkLog[] | null>(LOG_KEY, null) ?? defaultLogs;
}
export function writeLogs(items: WorkLog[]) {
  write(LOG_KEY, items);
}

export function readPunches() {
  if (typeof localStorage !== "undefined" && cloudBlankMode() && !localStorage.getItem(PUNCH_KEY)) return EMPTY as Punch[];
  return read<Punch[] | null>(PUNCH_KEY, null) ?? defaultPunches;
}
export function writePunches(items: Punch[]) {
  write(PUNCH_KEY, items);
}

export function technicianOf(orderId: string) {
  return readAssignments().find((item) => item.orderId === orderId)?.userId ?? "";
}

export function waitingOf(orderId: string): Waiting | "" {
  const value = readAssignments().find((item) => item.orderId === orderId)?.waiting;
  return isWaiting(value) ? value : "";
}

export function assignTechnician(orderId: string, userId: string) {
  const current = readAssignments().find((item) => item.orderId === orderId);
  const waiting = isWaiting(current?.waiting) ? current.waiting : undefined;
  const rest = readAssignments().filter((item) => item.orderId !== orderId);
  if (!userId) {
    writeAssignments(waiting ? [...rest, { orderId, userId: "", position: 0, waiting }] : rest);
    return;
  }
  const position = rest.filter((item) => item.userId === userId).length;
  // Giving the obra a technician answers «Aguarda técnico». It also takes the obra back from «Teste de estrada» or
  // «Aguarda verificação»: the manager puts the technician again when something must be done again. «Aguarda material» stays.
  const keep = waiting === "material" ? { waiting } : {};
  writeAssignments([...rest, { orderId, userId, position, ...keep }]);
}

/** Sets (or clears, with "") the waiting state of an obra without touching its technician. */
export function setWaiting(orderId: string, waiting: Waiting | "") {
  const items = readAssignments();
  const current = items.find((item) => item.orderId === orderId);
  if (!current) {
    if (waiting) writeAssignments([...items, { orderId, userId: "", position: 0, waiting }]);
    return;
  }
  if (!waiting) {
    if (!current.waiting) return;
    writeAssignments(items.flatMap((item) => {
      if (item.orderId !== orderId) return [item];
      if (!item.userId) return [];
      const { waiting: _drop, ...clean } = item;
      return [clean];
    }));
    return;
  }
  if (current.waiting === waiting) return;
  writeAssignments(items.map((item) => (item.orderId === orderId ? { ...item, waiting } : item)));
}

export function reorderAssignments(userId: string, orderIds: string[]) {
  const current = readAssignments();
  const mine = new Map(current.filter((item) => item.userId === userId).map((item) => [item.orderId, item]));
  const next = orderIds.filter((orderId) => mine.has(orderId)).map((orderId, position) => ({ ...mine.get(orderId)!, position }));
  const others = current.filter((item) => item.userId !== userId);
  writeAssignments([...others, ...next]);
}

export function moveAssignment(userId: string, orderId: string, direction: -1 | 1) {
  const items = readAssignments().filter((item) => item.userId === userId).sort((a, b) => a.position - b.position);
  const index = items.findIndex((item) => item.orderId === orderId);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= items.length) return;
  const copy = [...items];
  const [row] = copy.splice(index, 1);
  copy.splice(next, 0, row);
  const others = readAssignments().filter((item) => item.userId !== userId);
  writeAssignments([...others, ...copy.map((item, position) => ({ ...item, position }))]);
}

export function openLog(userId: string) {
  return readLogs().find((item) => item.userId === userId && !item.endedAt) ?? null;
}

export function startWork(userId: string, kind: "obra" | "interno", targetId: string) {
  const carriedMs = personMs(userId, kind, targetId);
  const now = new Date().toISOString();
  const logs = readLogs().map((item) => (item.userId === userId && !item.endedAt ? { ...item, endedAt: now } : item));
  logs.push({ id: crypto.randomUUID(), userId, kind, targetId, startedAt: now, endedAt: null, carriedMs });
  writeLogs(logs);
  // Working on the obra again takes it out of any waiting state: it is «em curso» with the technician.
  // «Teste de estrada» stays: the road-test person times the test and ends it with «Serviço terminado».
  if (kind === "obra" && waitingOf(targetId) !== "estrada") setWaiting(targetId, "");
}

export function stopWork(userId: string) {
  const now = new Date().toISOString();
  writeLogs(readLogs().map((item) => (item.userId === userId && !item.endedAt ? { ...item, endedAt: now } : item)));
}

/**
 * The technician's «Terminar»: only stops the clock. The obra stays under that technician's name and in the same
 * state; it leaves the technician only with «Serviço terminado» (see lib/service-done.ts).
 */
export function finishWork(userId: string) {
  stopWork(userId);
}

export function workedMs(orderId: string, now = Date.now()) {
  return readLogs()
    .filter((item) => item.kind === "obra" && item.targetId === orderId)
    .reduce((sum, item) => sum + ((item.endedAt ? new Date(item.endedAt).getTime() : now) - new Date(item.startedAt).getTime()), 0);
}

export function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

const lisbonClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function lisbonParts(ms: number) {
  const parts: Record<string, number> = {};
  for (const part of lisbonClock.formatToParts(new Date(ms))) if (part.type !== "literal") parts[part.type] = Number(part.value);
  return parts;
}

/** Start of the calendar day of `now` in Europe/Lisbon (midnight Lisbon time), as epoch ms. Follows winter/summer time. */
export function lisbonDayStart(now = Date.now()) {
  const p = lisbonParts(now);
  const wall = Date.UTC(p.year, p.month - 1, p.day);
  // Offset of Lisbon from UTC around that day; midnight itself is never a clock change (changes happen at 01:00 UTC).
  const offsetAt = (ms: number) => {
    const q = lisbonParts(ms);
    return Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) - ms;
  };
  // The offset at midnight can differ from later in the day on clock-change days, so settle it at the candidate itself.
  let start = wall - offsetAt(wall);
  start = wall - offsetAt(start);
  return start;
}

/**
 * Time a technician spent on an internal service today (since midnight Europe/Lisbon), from the logs themselves.
 * Logs are never changed: earlier days simply do not count, and a log that crosses midnight counts only the part after it.
 * `carriedMs` is ignored because it includes earlier days.
 */
export function internalTodayMs(userId: string, targetId: string, now = Date.now(), logs = readLogs()) {
  const dayStart = lisbonDayStart(now);
  return logs
    .filter((item) => item.userId === userId && item.kind === "interno" && item.targetId === targetId)
    .reduce((sum, item) => {
      const start = Math.max(new Date(item.startedAt).getTime(), dayStart);
      const end = Math.min(item.endedAt ? new Date(item.endedAt).getTime() : now, now);
      return sum + Math.max(0, end - start);
    }, 0);
}

export function personMs(userId: string, kind: "obra" | "interno", targetId: string, now = Date.now()) {
  // Internal services reset every day; obras keep accumulating across days.
  if (kind === "interno") return internalTodayMs(userId, targetId, now);
  const mine = readLogs().filter((item) => item.userId === userId && item.kind === kind && item.targetId === targetId);
  const latest = mine.reduce<WorkLog | null>((best, item) => (!best || item.startedAt > best.startedAt ? item : best), null);
  if (latest && typeof latest.carriedMs === "number") {
    const end = latest.endedAt ? new Date(latest.endedAt).getTime() : now;
    return Math.max(0, latest.carriedMs) + Math.max(0, end - new Date(latest.startedAt).getTime());
  }
  return mine.reduce((sum, item) => sum + ((item.endedAt ? new Date(item.endedAt).getTime() : now) - new Date(item.startedAt).getTime()), 0);
}

/** Ends the obra or internal service currently in progress for this person. */
export function endOpenWork(userId: string, at = new Date().toISOString()) {
  const open = readLogs().some((item) => item.userId === userId && !item.endedAt);
  if (!open) return false;
  writeLogs(readLogs().map((item) => (item.userId === userId && !item.endedAt ? { ...item, endedAt: at } : item)));
  return true;
}

export function punch(userId: string) {
  const rows = readPunches();
  const open = rows.find((item) => item.userId === userId && !item.outAt);
  const now = new Date().toISOString();
  if (open) {
    writePunches(rows.map((item) => (item.id === open.id ? { ...item, outAt: now } : item)));
    // Clocking out always ends the work in progress (obra or serviço interno).
    endOpenWork(userId, now);
  } else writePunches([...rows, { id: crypto.randomUUID(), userId, inAt: now, outAt: null }]);
}
