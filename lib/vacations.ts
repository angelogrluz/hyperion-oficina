/**
 * Mapa de Férias dos Colaboradores.
 * Guardado em company_settings.symptoms sob a chave reservada "__mapaFerias".
 */

export const VACATIONS_KEY = "__mapaFerias";
export const DEFAULT_VACATION_DAYS = 22;

export type VacationStatus = "marcadas" | "aprovadas" | "gozadas";

export const VACATION_STATUS_LABEL: Record<VacationStatus, string> = {
  marcadas: "Marcadas",
  aprovadas: "Aprovadas",
  gozadas: "Gozadas",
};

export type VacationEntry = {
  id: string;
  userId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  status: VacationStatus;
  note?: string;
};

export type VacationAllowance = {
  baseDays: number;
  carriedOver: number;
};

export type VacationStore = {
  allowances: Record<string, VacationAllowance>; // key: "<year>:<userId>"
  entries: VacationEntry[];
};

export type CollaboratorBalance = {
  baseDays: number;
  carriedOver: number;
  total: number;
  marcadas: number;
  aprovadas: number;
  gozadas: number;
  usados: number;
  restantes: number;
};

export type VacationOverlap = {
  startDate: string;
  endDate: string;
  workingDays: number;
  userIds: string[];
};

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toIso(year: number, month: number, day: number) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseIso(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function dateToIso(date: Date): string {
  return toIso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Anonymous Gregorian (Meeus/Jones/Butcher) algorithm for Easter Sunday (UTC). */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

/** Portuguese national holidays (fixed + Easter-based movable) as YYYY-MM-DD -> name. */
export function portugueseHolidays(year: number): Map<string, string> {
  const map = new Map<string, string>([
    [toIso(year, 1, 1), "Ano Novo"],
    [toIso(year, 4, 25), "Dia da Liberdade"],
    [toIso(year, 5, 1), "Dia do Trabalhador"],
    [toIso(year, 6, 10), "Dia de Portugal"],
    [toIso(year, 8, 15), "Assunção de Nossa Senhora"],
    [toIso(year, 10, 5), "Implantação da República"],
    [toIso(year, 11, 1), "Todos os Santos"],
    [toIso(year, 12, 1), "Restauração da Independência"],
    [toIso(year, 12, 8), "Imaculada Conceição"],
    [toIso(year, 12, 25), "Natal"],
  ]);
  const easter = easterSunday(year);
  map.set(dateToIso(addDays(easter, -2)), "Sexta-Feira Santa");
  map.set(dateToIso(easter), "Domingo de Páscoa");
  map.set(dateToIso(addDays(easter, 60)), "Corpo de Deus");
  return map;
}

const holidayCache = new Map<number, Map<string, string>>();
function holidaysForYear(year: number): Map<string, string> {
  let cached = holidayCache.get(year);
  if (!cached) {
    cached = portugueseHolidays(year);
    holidayCache.set(year, cached);
  }
  return cached;
}

export function isWorkingDay(isoDate: string): boolean {
  const date = parseIso(isoDate);
  if (!date) return false;
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !holidaysForYear(date.getUTCFullYear()).has(isoDate);
}

/** Counts working days (Mon–Fri excluding PT national holidays) in [startDate, endDate] inclusive. */
export function countWorkingDays(startDate: string, endDate: string, yearFilter?: number): number {
  const start = parseIso(startDate);
  const end = parseIso(endDate);
  if (!start || !end || end.getTime() < start.getTime()) return 0;
  let count = 0;
  for (let cur = start; cur.getTime() <= end.getTime(); cur = addDays(cur, 1)) {
    if (yearFilter !== undefined && cur.getUTCFullYear() !== yearFilter) continue;
    const dow = cur.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const iso = dateToIso(cur);
    if (holidaysForYear(cur.getUTCFullYear()).has(iso)) continue;
    count += 1;
  }
  return count;
}

export function allowanceKey(year: number, userId: string) {
  return `${year}:${userId}`;
}

export function getAllowance(store: VacationStore, userId: string, year: number): VacationAllowance {
  const found = store.allowances[allowanceKey(year, userId)];
  return {
    baseDays: typeof found?.baseDays === "number" && Number.isFinite(found.baseDays) && found.baseDays >= 0 ? found.baseDays : DEFAULT_VACATION_DAYS,
    carriedOver: typeof found?.carriedOver === "number" && Number.isFinite(found.carriedOver) ? found.carriedOver : 0,
  };
}

export function collaboratorBalance(store: VacationStore, userId: string, year: number): CollaboratorBalance {
  const { baseDays, carriedOver } = getAllowance(store, userId, year);
  let marcadas = 0;
  let aprovadas = 0;
  let gozadas = 0;
  for (const entry of store.entries) {
    if (entry.userId !== userId) continue;
    const days = countWorkingDays(entry.startDate, entry.endDate, year);
    if (days <= 0) continue;
    if (entry.status === "gozadas") gozadas += days;
    else if (entry.status === "aprovadas") aprovadas += days;
    else marcadas += days;
  }
  const total = baseDays + carriedOver;
  const usados = marcadas + aprovadas + gozadas;
  return {
    baseDays,
    carriedOver,
    total,
    marcadas,
    aprovadas,
    gozadas,
    usados,
    restantes: total - usados,
  };
}

/** Detects working-day overlaps where 2+ active collaborators are on vacation on the same day. */
export function findVacationOverlaps(
  entries: VacationEntry[],
  activeUserIds: string[],
  year: number,
): VacationOverlap[] {
  const active = new Set(activeUserIds);
  const byDay = new Map<string, Set<string>>();
  const yearStart = toIso(year, 1, 1);
  const yearEnd = toIso(year, 12, 31);
  for (const entry of entries) {
    if (!active.has(entry.userId)) continue;
    if (entry.endDate < yearStart || entry.startDate > yearEnd) continue;
    const start = parseIso(entry.startDate < yearStart ? yearStart : entry.startDate);
    const end = parseIso(entry.endDate > yearEnd ? yearEnd : entry.endDate);
    if (!start || !end) continue;
    for (let cur = start; cur.getTime() <= end.getTime(); cur = addDays(cur, 1)) {
      const iso = dateToIso(cur);
      if (!isWorkingDay(iso)) continue;
      let set = byDay.get(iso);
      if (!set) {
        set = new Set();
        byDay.set(iso, set);
      }
      set.add(entry.userId);
    }
  }
  const overlapDays = [...byDay.entries()]
    .filter(([, users]) => users.size >= 2)
    .sort(([a], [b]) => a.localeCompare(b));
  const groups: VacationOverlap[] = [];
  for (const [iso, users] of overlapDays) {
    const userIds = [...users].sort();
    const prev = groups.at(-1);
    const prevEnd = prev ? parseIso(prev.endDate) : null;
    const curDate = parseIso(iso)!;
    const sameUsers = prev && prev.userIds.length === userIds.length && prev.userIds.every((u, i) => u === userIds[i]);
    // Group consecutive calendar days (or across a weekend/holiday with no working day between)
    const gapDays = prevEnd ? Math.round((curDate.getTime() - prevEnd.getTime()) / 86_400_000) : 99;
    let contiguous = false;
    if (sameUsers && prevEnd && gapDays >= 1 && gapDays <= 4) {
      contiguous = true;
      for (let d = 1; d < gapDays; d++) {
        if (isWorkingDay(dateToIso(addDays(prevEnd, d)))) {
          contiguous = false;
          break;
        }
      }
    }
    if (prev && contiguous) {
      prev.endDate = iso;
      prev.workingDays += 1;
    } else {
      groups.push({ startDate: iso, endDate: iso, workingDays: 1, userIds });
    }
  }
  return groups;
}

export function getTechnicianVacationOnDate(
  store: VacationStore,
  userId: string | null | undefined,
  isoDate: string,
): VacationEntry | null {
  if (!userId || !isoDate) return null;
  return store.entries.find((entry) => entry.userId === userId && entry.startDate <= isoDate && isoDate <= entry.endDate) ?? null;
}

export function formatShortPtDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return m ? `${m[3]}/${m[2]}` : isoDate;
}

export function formatFullPtDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

// ---- Pure store helpers ----

function isVacationStatus(v: unknown): v is VacationStatus {
  return v === "marcadas" || v === "aprovadas" || v === "gozadas";
}

export function readVacationsIn(store: Record<string, unknown> | null | undefined): VacationStore {
  const raw = store?.[VACATIONS_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { allowances: {}, entries: [] };
  const obj = raw as Record<string, unknown>;
  const allowances: Record<string, VacationAllowance> = {};
  if (obj.allowances && typeof obj.allowances === "object" && !Array.isArray(obj.allowances)) {
    for (const [key, val] of Object.entries(obj.allowances as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const item = val as Record<string, unknown>;
      allowances[key] = {
        baseDays: typeof item.baseDays === "number" && Number.isFinite(item.baseDays) ? item.baseDays : DEFAULT_VACATION_DAYS,
        carriedOver: typeof item.carriedOver === "number" && Number.isFinite(item.carriedOver) ? item.carriedOver : 0,
      };
    }
  }
  const entries: VacationEntry[] = [];
  if (Array.isArray(obj.entries)) {
    for (const val of obj.entries) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const item = val as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.userId !== "string") continue;
      if (typeof item.startDate !== "string" || typeof item.endDate !== "string") continue;
      if (!parseIso(item.startDate) || !parseIso(item.endDate)) continue;
      entries.push({
        id: item.id,
        userId: item.userId,
        startDate: item.startDate,
        endDate: item.endDate,
        status: isVacationStatus(item.status) ? item.status : "marcadas",
        note: typeof item.note === "string" && item.note.trim() ? item.note.trim() : undefined,
      });
    }
  }
  entries.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  return { allowances, entries };
}

export function upsertVacationIn(store: Record<string, unknown>, entry: VacationEntry): Record<string, unknown> {
  const current = readVacationsIn(store);
  const clean: VacationEntry = { ...entry, note: entry.note?.trim() || undefined };
  const exists = current.entries.some((e) => e.id === clean.id);
  const entries = (exists ? current.entries.map((e) => (e.id === clean.id ? clean : e)) : [...current.entries, clean])
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  return { ...store, [VACATIONS_KEY]: { ...current, entries } };
}

export function deleteVacationIn(store: Record<string, unknown>, id: string): Record<string, unknown> {
  const current = readVacationsIn(store);
  return {
    ...store,
    [VACATIONS_KEY]: { ...current, entries: current.entries.filter((e) => e.id !== id) },
  };
}

export function setVacationAllowanceIn(
  store: Record<string, unknown>,
  userId: string,
  year: number,
  allowance: VacationAllowance,
): Record<string, unknown> {
  const current = readVacationsIn(store);
  return {
    ...store,
    [VACATIONS_KEY]: {
      ...current,
      allowances: {
        ...current.allowances,
        [allowanceKey(year, userId)]: {
          baseDays: Math.max(0, Math.round(allowance.baseDays)),
          carriedOver: Math.round(allowance.carriedOver),
        },
      },
    },
  };
}

// ---- Browser storage (synced company_settings.symptoms blob) ----

const STORE = "hyperion-oficina-sintomas";
const listeners = new Set<() => void>();

function readStore(): Record<string, unknown> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeStore(next: Record<string, unknown>) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  for (const listener of listeners) listener();
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite());
}

export function readVacations(): VacationStore {
  return readVacationsIn(readStore());
}

export function saveVacationEntry(entry: VacationEntry) {
  writeStore(upsertVacationIn(readStore(), entry));
}

export function deleteVacationEntry(id: string) {
  writeStore(deleteVacationIn(readStore(), id));
}

export function setVacationAllowance(userId: string, year: number, allowance: VacationAllowance) {
  writeStore(setVacationAllowanceIn(readStore(), userId, year, allowance));
}

export function vacationsSnapshot(): string {
  return JSON.stringify(readVacations());
}

export function subscribeVacations(listener: () => void) {
  listeners.add(listener);
  const onRemote = () => listener();
  if (typeof window !== "undefined") window.addEventListener("oficinaplan-settings", onRemote);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("oficinaplan-settings", onRemote);
  };
}
