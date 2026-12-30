import { logDurationMs } from "@/lib/work-log-edit";
import type { InternalService, Punch, WorkLog } from "@/lib/workshop-ops";

export const LONG_PICAGEM_MS = 10 * 3_600_000;
const FUTURE_GRACE_MS = 60_000;

export type PicagemSource = "work_log" | "punch";
export type PicagemType = "obra" | "interno" | "ponto";
export type PicagemDatePreset = "hoje" | "ontem" | "semana" | "mes" | "todos";

export type PicagemItem = {
  source: PicagemSource;
  id: string;
  userId: string;
  technicianName: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  type: PicagemType;
  typeLabel: string;
  obraNumber: string;
  obraPlate: string;
  targetId: string;
  isOpen: boolean;
  isLong: boolean;
  crossesMidnight: boolean;
  flagged: boolean;
};

export type PicagemFilter = {
  from?: string;
  to?: string;
  userId?: string;
  type?: "todos" | PicagemType;
};

export type PunchEditResult = { ok: true; punches: Punch[] } | { ok: false; error: string };

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** Local calendar date YYYY-MM-DD for an ISO string or Date. */
export function localDateKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function datePresetRange(preset: PicagemDatePreset, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === "todos") return { from: "", to: "" };
  if (preset === "hoje") {
    const key = localDateKey(today);
    return { from: key, to: key };
  }
  if (preset === "ontem") {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    const key = localDateKey(y);
    return { from: key, to: key };
  }
  if (preset === "semana") {
    const monday = new Date(today);
    const day = monday.getDay();
    const diff = day === 0 ? 6 : day - 1;
    monday.setDate(monday.getDate() - diff);
    return { from: localDateKey(monday), to: localDateKey(today) };
  }
  // "mes"
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  return { from: localDateKey(first), to: localDateKey(today) };
}

export function formatDurationHM(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalMinutes = Math.floor(safe / 60_000);
  if (totalMinutes < 1 && safe > 0) return "< 1m";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${pad2(minutes)}m`;
}

function durationBetween(startedAt: string, endedAt: string | null, nowMs: number): number {
  const start = new Date(startedAt).getTime();
  const end = endedAt ? new Date(endedAt).getTime() : nowMs;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

function spansMidnight(startedAt: string, endedAt: string | null, nowMs: number): boolean {
  const startKey = localDateKey(startedAt);
  const endKey = endedAt ? localDateKey(endedAt) : localDateKey(new Date(nowMs));
  return Boolean(startKey && endKey && startKey !== endKey);
}

export function buildPicagens(input: {
  logs: WorkLog[];
  punches: Punch[];
  users: Array<{ id: string; name: string }>;
  orders: Array<{ id: string; number: string; plate: string }>;
  services: InternalService[];
  now?: number;
}): PicagemItem[] {
  const nowMs = input.now ?? Date.now();
  const userMap = new Map(input.users.map((u) => [u.id, u.name]));
  const orderMap = new Map(input.orders.map((o) => [o.id, o]));
  const serviceMap = new Map(input.services.map((s) => [s.id, s.name]));

  const items: PicagemItem[] = [];

  for (const log of input.logs) {
    const durationMs = logDurationMs(log, nowMs);
    const isOpen = !log.endedAt;
    const isLong = durationMs > LONG_PICAGEM_MS;
    const crossesMidnight = spansMidnight(log.startedAt, log.endedAt, nowMs);
    const order = log.kind === "obra" ? orderMap.get(log.targetId) : undefined;
    const type: PicagemType = log.kind === "obra" ? "obra" : "interno";
    const typeLabel = log.kind === "obra" ? "Obra" : (serviceMap.get(log.targetId) || "Serviço interno");

    items.push({
      source: "work_log",
      id: log.id,
      userId: log.userId,
      technicianName: userMap.get(log.userId) || "Colaborador",
      startedAt: log.startedAt,
      endedAt: log.endedAt,
      durationMs,
      type,
      typeLabel,
      obraNumber: order?.number ?? "",
      obraPlate: order?.plate ?? "",
      targetId: log.targetId,
      isOpen,
      isLong,
      crossesMidnight,
      flagged: isOpen || isLong || crossesMidnight,
    });
  }

  for (const punch of input.punches) {
    const durationMs = durationBetween(punch.inAt, punch.outAt, nowMs);
    const isOpen = !punch.outAt;
    const isLong = durationMs > LONG_PICAGEM_MS;
    const crossesMidnight = spansMidnight(punch.inAt, punch.outAt, nowMs);

    items.push({
      source: "punch",
      id: punch.id,
      userId: punch.userId,
      technicianName: userMap.get(punch.userId) || "Colaborador",
      startedAt: punch.inAt,
      endedAt: punch.outAt,
      durationMs,
      type: "ponto",
      typeLabel: "Ponto",
      obraNumber: "",
      obraPlate: "",
      targetId: "",
      isOpen,
      isLong,
      crossesMidnight,
      flagged: isOpen || isLong || crossesMidnight,
    });
  }

  return items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function filterPicagens(items: PicagemItem[], filter: PicagemFilter, now = new Date()): PicagemItem[] {
  const from = filter.from?.trim() ?? "";
  const to = filter.to?.trim() ?? "";
  const userId = filter.userId?.trim() ?? "";
  const type = filter.type ?? "todos";
  const todayKey = localDateKey(now);

  return items.filter((item) => {
    if (userId && item.userId !== userId) return false;
    if (type !== "todos" && item.type !== type) return false;
    if (from || to) {
      const startKey = localDateKey(item.startedAt);
      const endKey = item.endedAt ? localDateKey(item.endedAt) : todayKey;
      if (!startKey) return false;
      if (to && startKey > to) return false;
      if (from && endKey < from) return false;
    }
    return true;
  });
}

function validatePunchTimes(startedAt: string, endedAt: string | null, nowMs: number): string | null {
  const startMs = new Date(startedAt).getTime();
  if (!Number.isFinite(startMs)) return "Indica a hora de início.";
  if (startMs > nowMs + FUTURE_GRACE_MS) return "O início não pode estar no futuro.";
  if (endedAt) {
    const endMs = new Date(endedAt).getTime();
    if (!Number.isFinite(endMs)) return "A hora de fim não é válida.";
    if (endMs <= startMs) return "O fim tem de ser depois do início.";
    if (endMs > nowMs + FUTURE_GRACE_MS) return "O fim não pode estar no futuro.";
  }
  return null;
}

function punchOverlaps(punches: Punch[], userId: string, startMs: number, endMs: number, ignoreId: string, nowMs: number): boolean {
  return punches.some((p) => {
    if (p.id === ignoreId || p.userId !== userId) return false;
    const ps = new Date(p.inAt).getTime();
    const pe = p.outAt ? new Date(p.outAt).getTime() : nowMs;
    return startMs < pe && ps < endMs;
  });
}

export function editPunchEntry(
  punches: Punch[],
  id: string,
  change: { startedAt: string; endedAt: string | null },
  nowMs = Date.now(),
): PunchEditResult {
  const row = punches.find((p) => p.id === id);
  if (!row) return { ok: false, error: "Este registo de ponto já não existe." };
  const err = validatePunchTimes(change.startedAt, change.endedAt, nowMs);
  if (err) return { ok: false, error: err };
  if (!change.endedAt && punches.some((p) => p.id !== id && p.userId === row.userId && !p.outAt)) {
    return { ok: false, error: "Este técnico já tem outro ponto em aberto. Fecha-o primeiro." };
  }
  const startMs = new Date(change.startedAt).getTime();
  const endMs = change.endedAt ? new Date(change.endedAt).getTime() : nowMs;
  if (punchOverlaps(punches, row.userId, startMs, endMs, id, nowMs)) {
    return { ok: false, error: "Este período cruza-se com outro registo de ponto do mesmo técnico." };
  }
  const next = punches.map((p) =>
    p.id === id
      ? { ...p, inAt: new Date(change.startedAt).toISOString(), outAt: change.endedAt ? new Date(change.endedAt).toISOString() : null }
      : p,
  );
  return { ok: true, punches: next };
}

export function deletePunchEntry(punches: Punch[], id: string): PunchEditResult {
  const row = punches.find((p) => p.id === id);
  if (!row) return { ok: false, error: "Este registo de ponto já não existe." };
  return { ok: true, punches: punches.filter((p) => p.id !== id) };
}
