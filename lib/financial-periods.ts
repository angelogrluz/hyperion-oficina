/**
 * Análise financeira by week, month and year: periods, sales split (labour / parts / services), products sold,
 * goals, hours per technician (clocked vs billed), quotes and the bars of the charts.
 * Every money figure here is WITHOUT IVA (base), so sales, purchases, goals and margins compare like with like.
 * Pure functions: the screen passes plain data in, nothing is read from storage here.
 */
import { lineAmounts, round2 } from "@/lib/domain";
import { lisbonISODate } from "@/lib/format";
import { analysisDay, postedPurchase, purchaseLineAmounts, type AnalysisPurchase, type AnalysisPurchaseLine } from "@/lib/financial-analysis";
import type { YearTarget } from "@/lib/company-settings";

export type PeriodKind = "semana" | "mes" | "ano";
export type Period = {
  kind: PeriodKind;
  /** First day (YYYY-MM-DD, Lisbon calendar). */
  start: string;
  /** Day after the last day (exclusive). */
  end: string;
  year: number;
  /** 0–11 for a month; for a week, the month of its Thursday (ISO rule). */
  month: number;
  /** ISO week number (weeks only). */
  week?: number;
  label: string;
  short: string;
};

export const MONTH_NAMES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const MONTH_SHORT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

const DAY_MS = 86_400_000;

function toUtc(day: string) {
  return Date.parse(`${day}T00:00:00Z`);
}
function fromUtc(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}
export function addDays(day: string, days: number) {
  return fromUtc(toUtc(day) + days * DAY_MS);
}
function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** ISO week (Monday first; week 1 holds the year's first Thursday). */
export function isoWeek(day: string) {
  const date = new Date(toUtc(day));
  const weekday = (date.getUTCDay() + 6) % 7;
  const thursday = new Date(date.getTime() + (3 - weekday) * DAY_MS);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return { year: thursday.getUTCFullYear(), week: Math.floor((thursday.getTime() - yearStart) / DAY_MS / 7) + 1, month: thursday.getUTCMonth() };
}

export function weekPeriod(day: string): Period {
  const weekday = (new Date(toUtc(day)).getUTCDay() + 6) % 7;
  const start = addDays(day, -weekday);
  const end = addDays(start, 7);
  const last = addDays(start, 6);
  const { year, week, month } = isoWeek(start);
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ly, lm, ld] = last.split("-").map(Number);
  const range = sm === lm
    ? `${sd} a ${ld} ${MONTH_SHORT[lm - 1].toLowerCase()} ${ly}`
    : `${sd} ${MONTH_SHORT[sm - 1].toLowerCase()}${sy !== ly ? ` ${sy}` : ""} a ${ld} ${MONTH_SHORT[lm - 1].toLowerCase()} ${ly}`;
  return { kind: "semana", start, end, year, month, week, label: `Semana ${week} · ${range}`, short: `${sd}/${pad(sm)}` };
}

export function monthPeriod(year: number, month: number): Period {
  const start = `${year}-${pad(month + 1)}-01`;
  const end = month === 11 ? `${year + 1}-01-01` : `${year}-${pad(month + 2)}-01`;
  return { kind: "mes", start, end, year, month, label: `${MONTH_NAMES[month]} ${year}`, short: MONTH_SHORT[month] };
}

export function yearPeriod(year: number): Period {
  return { kind: "ano", start: `${year}-01-01`, end: `${year + 1}-01-01`, year, month: 0, label: String(year), short: String(year) };
}

export function periodFor(kind: PeriodKind, day: string): Period {
  const [year, month] = day.split("-").map(Number);
  if (kind === "semana") return weekPeriod(day);
  if (kind === "mes") return monthPeriod(year, month - 1);
  return yearPeriod(year);
}

export function shiftPeriod(period: Period, delta: number): Period {
  if (period.kind === "semana") return weekPeriod(addDays(period.start, delta * 7));
  if (period.kind === "mes") {
    const index = period.year * 12 + period.month + delta;
    return monthPeriod(Math.floor(index / 12), ((index % 12) + 12) % 12);
  }
  return yearPeriod(period.year + delta);
}

/** Bars of the charts: 12 weeks up to the selected week, or the 12 months of the selected year. */
export function chartPeriods(period: Period): Period[] {
  if (period.kind === "semana") return Array.from({ length: 12 }, (_, index) => shiftPeriod(period, index - 11));
  return Array.from({ length: 12 }, (_, index) => monthPeriod(period.year, index));
}

export function todayLisbon(now = new Date()) {
  return lisbonISODate(now);
}

/** UTC milliseconds of 00:00 in Lisbon on that day. */
export function lisbonMidnight(day: string) {
  const guess = toUtc(day);
  const offset = (instant: number) => {
    const text = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Lisbon", timeZoneName: "shortOffset" }).formatToParts(new Date(instant)).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    const match = text.match(/GMT([+-]\d+)(?::(\d+))?/);
    if (!match) return 0;
    const hours = Number(match[1]);
    return (Math.abs(hours) * 60 + Number(match[2] ?? 0)) * Math.sign(hours || 1) * 60_000;
  };
  return guess - offset(guess - offset(guess));
}

// ---------------------------------------------------------------- sales

export type FinLine = {
  kind?: string;
  ref?: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  discountPercent?: number;
  vatRate: number;
  /** Purchase cost of the part bought for this obra (stock entry), per unit. Wins over unitCost. */
  purchaseCost?: number | null;
};

export type FinOrder = {
  /** Obra id (for a credit note: the obra it corrects). Used to give billed hours to technicians. */
  orderId?: string;
  invoiceNumber: string | null;
  invoiceIssuedAt: string | null;
  dateOut: string | null;
  updatedAt: string;
  sign?: 1 | -1;
  lines: FinLine[];
};

export type ProductRow = { key: string; ref: string; description: string; quantity: number; value: number; cost: number | null; margin: number | null; costPartial: boolean };

export type SalesSummary = {
  base: number;
  vat: number;
  total: number;
  margin: number;
  marginPct: number;
  invoices: number;
  creditNotes: number;
  averageInvoice: number;
  labourBase: number;
  labourHours: number;
  partsBase: number;
  servicesBase: number;
  labourShare: number;
  products: ProductRow[];
};

export function invoiceDay(order: FinOrder) {
  return analysisDay(order.invoiceIssuedAt || order.dateOut || order.updatedAt);
}

function inRange(day: string | null, start: string, end: string) {
  return Boolean(day && day >= start && day < end);
}

export function salesIn(orders: FinOrder[], start: string, end: string): SalesSummary {
  let base = 0, vat = 0, total = 0, margin = 0, labourBase = 0, labourHours = 0, partsBase = 0, servicesBase = 0, invoices = 0, creditNotes = 0;
  const products = new Map<string, ProductRow & { knownValue: number }>();
  for (const order of orders) {
    if (!order.invoiceNumber || !inRange(invoiceDay(order), start, end)) continue;
    const sign = order.sign === -1 ? -1 : 1;
    if (sign > 0) invoices += 1;
    else creditNotes += 1;
    for (const line of order.lines) {
      const amounts = lineAmounts({ quantity: line.quantity, unitPrice: line.unitPrice, unitCost: line.unitCost ?? 0, discountPercent: line.discountPercent ?? 0, vatRate: line.vatRate });
      base += sign * amounts.base;
      vat += sign * amounts.vat;
      total += sign * amounts.total;
      margin += sign * amounts.margin;
      const kind = line.kind ?? "peca";
      if (kind === "mao_de_obra") {
        labourBase += sign * amounts.base;
        labourHours += sign * line.quantity;
      } else if (kind === "peca") {
        partsBase += sign * amounts.base;
        const ref = (line.ref ?? "").trim();
        const description = (line.description ?? "").trim();
        const key = (ref || description || "—").toUpperCase();
        const row = products.get(key) ?? { key, ref, description, quantity: 0, value: 0, cost: 0, margin: 0, costPartial: false, knownValue: 0 };
        row.quantity += sign * line.quantity;
        row.value += sign * amounts.base;
        const unit = line.purchaseCost != null && line.purchaseCost > 0 ? line.purchaseCost : (line.unitCost ?? 0) > 0 ? line.unitCost! : null;
        if (unit == null) row.costPartial = true;
        else {
          row.cost = (row.cost ?? 0) + sign * unit * line.quantity;
          row.knownValue += sign * amounts.base;
        }
        products.set(key, row);
      } else {
        servicesBase += sign * amounts.base;
      }
    }
  }
  const roundedBase = round2(base);
  const productRows = [...products.values()].map(({ knownValue, ...row }): ProductRow => {
    const hasCost = knownValue !== 0 || (row.cost ?? 0) !== 0;
    return {
      ...row,
      quantity: round2(row.quantity),
      value: round2(row.value),
      cost: hasCost ? round2(row.cost ?? 0) : null,
      margin: hasCost ? round2(knownValue - (row.cost ?? 0)) : null,
    };
  }).filter((row) => row.quantity !== 0 || row.value !== 0).sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  return {
    base: roundedBase,
    vat: round2(vat),
    total: round2(total),
    margin: round2(margin),
    marginPct: roundedBase > 0 ? round2((margin / roundedBase) * 100) : 0,
    invoices,
    creditNotes,
    averageInvoice: invoices > 0 ? round2(roundedBase / invoices) : 0,
    labourBase: round2(labourBase),
    labourHours: round2(labourHours),
    partsBase: round2(partsBase),
    servicesBase: round2(servicesBase),
    labourShare: roundedBase > 0 ? round2((labourBase / roundedBase) * 100) : 0,
    products: productRows,
  };
}

/** Purchases posted in the period, without IVA (credit notes subtract; voided and non-tax documents are left out). */
export function purchasesIn(purchases: AnalysisPurchase[], lines: AnalysisPurchaseLine[], start: string, end: string) {
  const open = new Map(purchases.filter((item) => postedPurchase(item) && inRange(analysisDay(item.date), start, end)).map((item) => [item.id, item]));
  let base = 0;
  for (const line of lines) {
    const purchase = open.get(line.purchaseId);
    if (purchase) base += purchaseLineAmounts(purchase, line).base;
  }
  return round2(base);
}

// ---------------------------------------------------------------- goals

export type LabourTarget = { weekHours: number; monthHours: number; rate: number };
export const DEFAULT_LABOUR_TARGET: LabourTarget = { weekHours: 35, monthHours: 150, rate: 45 };

export function readLabourTarget(value: Partial<LabourTarget> | null | undefined): LabourTarget {
  const pick = (key: keyof LabourTarget) => {
    const number = Number(value?.[key]);
    return Number.isFinite(number) && number >= 0 && value?.[key] != null ? number : DEFAULT_LABOUR_TARGET[key];
  };
  return { weekHours: pick("weekHours"), monthHours: pick("monthHours"), rate: pick("rate") };
}

export type Goals = { revenue: number; margin: number; hours: number; labourValue: number };

/**
 * Goals of a period (empty goals are 0):
 * - month: the month's revenue and margin from Definições › Objetivos; hours = monthly hours goal.
 * - week: the revenue goal of its month × 12 / 52; that month's margin; hours = weekly hours goal.
 * - year: the annual revenue (or the sum of the months) and annual margin; hours = monthly goal × 12.
 * labourValue = hours × hourly rate of the goal.
 */
export function periodGoals(period: Period, targets: Record<string, YearTarget> | undefined, labour: LabourTarget): Goals {
  const year = targets?.[String(period.year)];
  const month = year?.months?.[period.month];
  let revenue = 0;
  let margin = 0;
  let hours = 0;
  if (period.kind === "mes") {
    revenue = Number(month?.revenue) || 0;
    margin = Number(month?.margin) || 0;
    hours = labour.monthHours;
  } else if (period.kind === "semana") {
    revenue = round2(((Number(month?.revenue) || 0) * 12) / 52);
    margin = Number(month?.margin) || 0;
    hours = labour.weekHours;
  } else {
    const months = (year?.months ?? []).reduce((sum, item) => sum + (Number(item?.revenue) || 0), 0);
    revenue = Number(year?.revenue) || round2(months);
    margin = Number(year?.margin) || 0;
    hours = labour.monthHours * 12;
  }
  return { revenue, margin, hours, labourValue: round2(hours * labour.rate) };
}

/** Difference and % achieved; % is null when there is no goal. */
export function progress(actual: number, goal: number) {
  return { difference: round2(actual - goal), percent: goal > 0 ? round2((actual / goal) * 100) : null };
}

/** Change from the previous period in %; null when the previous value is 0. */
export function change(current: number, previous: number) {
  if (!previous) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}

// ---------------------------------------------------------------- hours

export type HoursLog = { userId: string; kind: "obra" | "interno"; targetId: string; startedAt: string; endedAt: string | null };
export type HoursPunch = { userId: string; inAt: string; outAt: string | null };
export type HoursRow = { userId: string; name: string; punched: number; onObras: number; internal: number; clocked: number; billed: number; efficiency: number | null };

function overlapHours(from: string, to: string | null, startMs: number, endMs: number, now: number) {
  const a = Date.parse(from);
  const b = to ? Date.parse(to) : now;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const ms = Math.min(b, endMs) - Math.max(a, startMs);
  return ms > 0 ? ms / 3_600_000 : 0;
}

/**
 * Hours per technician in the period.
 * - punched: Pontos (entrada → saída; an open punch counts until now).
 * - onObras / internal: times started on obras / internal services in Modo oficina.
 * - clocked = the larger of punched and (onObras + internal), so a forgotten punch still counts the obra time
 *   without adding the same hours twice.
 * - billed: MO hours on invoices of the period (credit notes subtract). An obra's MO hours go to its technicians in
 *   proportion to the time each one logged on it; with no time logged, to the assigned technician; otherwise to
 *   «Sem técnico».
 * - efficiency = billed / clocked × 100.
 */
export function hoursByTechnician(input: {
  period: Period;
  technicians: Array<{ id: string; name: string }>;
  logs: HoursLog[];
  punches: HoursPunch[];
  assignments: Array<{ orderId: string; userId: string }>;
  orders: FinOrder[];
  now?: number;
}): { rows: HoursRow[]; total: HoursRow } {
  const now = input.now ?? Date.now();
  const startMs = lisbonMidnight(input.period.start);
  const endMs = lisbonMidnight(input.period.end);
  const names = new Map(input.technicians.map((item) => [item.id, item.name]));
  const rows = new Map<string, HoursRow>();
  const row = (userId: string) => {
    let found = rows.get(userId);
    if (!found) {
      found = { userId, name: userId ? names.get(userId) ?? "Colaborador" : "Sem técnico", punched: 0, onObras: 0, internal: 0, clocked: 0, billed: 0, efficiency: null };
      rows.set(userId, found);
    }
    return found;
  };
  for (const tech of input.technicians) row(tech.id);
  for (const punch of input.punches) {
    const hours = overlapHours(punch.inAt, punch.outAt, startMs, endMs, now);
    if (hours > 0) row(punch.userId).punched += hours;
  }
  const loggedOnObra = new Map<string, Map<string, number>>();
  for (const log of input.logs) {
    if (log.kind === "obra") {
      const all = overlapHours(log.startedAt, log.endedAt, -Infinity, Infinity, now);
      const perUser = loggedOnObra.get(log.targetId) ?? new Map<string, number>();
      perUser.set(log.userId, (perUser.get(log.userId) ?? 0) + all);
      loggedOnObra.set(log.targetId, perUser);
    }
    const hours = overlapHours(log.startedAt, log.endedAt, startMs, endMs, now);
    if (hours <= 0) continue;
    if (log.kind === "obra") row(log.userId).onObras += hours;
    else row(log.userId).internal += hours;
  }
  const assigned = new Map(input.assignments.filter((item) => item.userId).map((item) => [item.orderId, item.userId]));
  for (const order of input.orders) {
    if (!order.invoiceNumber || !inRange(invoiceDay(order), input.period.start, input.period.end)) continue;
    const sign = order.sign === -1 ? -1 : 1;
    const hours = sign * order.lines.filter((line) => line.kind === "mao_de_obra").reduce((sum, line) => sum + line.quantity, 0);
    if (!hours) continue;
    const logged = order.orderId ? loggedOnObra.get(order.orderId) : undefined;
    const loggedTotal = logged ? [...logged.values()].reduce((sum, value) => sum + value, 0) : 0;
    if (logged && loggedTotal > 0) {
      for (const [userId, value] of logged) row(userId).billed += (hours * value) / loggedTotal;
    } else {
      row((order.orderId && assigned.get(order.orderId)) || "").billed += hours;
    }
  }
  const finish = (item: HoursRow): HoursRow => {
    const clocked = Math.max(item.punched, item.onObras + item.internal);
    return {
      ...item,
      punched: round2(item.punched),
      onObras: round2(item.onObras),
      internal: round2(item.internal),
      clocked: round2(clocked),
      billed: round2(item.billed),
      efficiency: clocked > 0 ? round2((item.billed / clocked) * 100) : null,
    };
  };
  const list = [...rows.values()].map(finish).filter((item) => item.userId === "" ? item.billed !== 0 : true);
  const sum = (key: "punched" | "onObras" | "internal" | "clocked" | "billed") => list.reduce((total, item) => total + item[key], 0);
  const clocked = sum("clocked");
  const billed = sum("billed");
  const total: HoursRow = {
    userId: "*",
    name: "Total",
    punched: round2(sum("punched")),
    onObras: round2(sum("onObras")),
    internal: round2(sum("internal")),
    clocked: round2(clocked),
    billed: round2(billed),
    efficiency: clocked > 0 ? round2((billed / clocked) * 100) : null,
  };
  return { rows: list.sort((a, b) => (a.userId === "" ? 1 : 0) - (b.userId === "" ? 1 : 0) || a.name.localeCompare(b.name, "pt")), total };
}

// ---------------------------------------------------------------- quotes

export type QuoteInput = { day: string | null; approval: string };

/**
 * Quotes of the period (by entry day): obras with lines (imported history left out) plus standalone quotes not yet
 * converted into an obra. Accepted = «Aprovado»; refused = «Não aprovado»; the rest is still waiting.
 */
export function quotesIn(items: QuoteInput[], start: string, end: string) {
  let made = 0, accepted = 0, refused = 0;
  for (const item of items) {
    if (!inRange(item.day, start, end)) continue;
    made += 1;
    if (item.approval === "aprovado") accepted += 1;
    else if (item.approval === "recusado") refused += 1;
  }
  return { made, accepted, refused, waiting: made - accepted - refused, rate: made > 0 ? round2((accepted / made) * 100) : null };
}

// ---------------------------------------------------------------- charts

export type ChartBar = { label: string; period: Period; revenue: number; revenueGoal: number; hours: number; hoursGoal: number };

export function chartBars(period: Period, orders: FinOrder[], targets: Record<string, YearTarget> | undefined, labour: LabourTarget): ChartBar[] {
  return chartPeriods(period).map((item) => {
    const sales = salesIn(orders, item.start, item.end);
    const goals = periodGoals(item, targets, labour);
    return { label: item.short, period: item, revenue: sales.base, revenueGoal: goals.revenue, hours: sales.labourHours, hoursGoal: goals.hours };
  });
}
