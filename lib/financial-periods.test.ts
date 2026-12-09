import { test } from "node:test";
import assert from "node:assert/strict";
import {
  change,
  chartBars,
  hoursByTechnician,
  isoWeek,
  lisbonMidnight,
  monthPeriod,
  periodFor,
  periodGoals,
  progress,
  purchasesIn,
  quotesIn,
  readLabourTarget,
  salesIn,
  shiftPeriod,
  weekPeriod,
  yearPeriod,
  type FinOrder,
} from "./financial-periods";
import { purchaseCountsForVat } from "./financial-analysis";

const invoice = (day: string, lines: FinOrder["lines"], extra: Partial<FinOrder> = {}): FinOrder => ({
  invoiceNumber: `FT ${day}`,
  invoiceIssuedAt: `${day}T10:00:00+00:00`,
  dateOut: null,
  updatedAt: `${day}T10:00:00+00:00`,
  lines,
  ...extra,
});

test("weeks start on Monday and use ISO numbers; months and years shift", () => {
  const week = weekPeriod("2026-12-09");
  assert.equal(week.start, "2026-12-07");
  assert.equal(week.end, "2026-12-14");
  assert.equal(week.week, 50);
  assert.match(week.label, /Semana 50 · 7 a 13 dez 2026/);
  assert.equal(isoWeek("2027-01-01").week, 53);
  assert.equal(weekPeriod("2026-12-31").label, "Semana 53 · 28 dez 2026 a 3 jan 2027");
  assert.equal(shiftPeriod(week, -1).start, "2026-11-30");
  const month = monthPeriod(2026, 11);
  assert.deepEqual([month.start, month.end, month.label], ["2026-12-01", "2027-01-01", "Dezembro 2026"]);
  assert.equal(shiftPeriod(month, 1).label, "Janeiro 2027");
  assert.equal(shiftPeriod(monthPeriod(2026, 0), -1).label, "Dezembro 2025");
  assert.equal(shiftPeriod(yearPeriod(2026), -1).start, "2025-01-01");
  assert.equal(periodFor("mes", "2026-03-31").label, "Março 2026");
});

test("Lisbon midnight follows summer time", () => {
  assert.equal(new Date(lisbonMidnight("2026-12-09")).toISOString(), "2026-12-09T00:00:00.000Z");
  assert.equal(new Date(lisbonMidnight("2026-07-01")).toISOString(), "2026-06-30T23:00:00.000Z");
});

test("sales without IVA split into labour, parts and services; credit notes subtract", () => {
  const orders: FinOrder[] = [
    invoice("2026-12-08", [
      { kind: "mao_de_obra", quantity: 2, unitPrice: 45, vatRate: 23 },
      { kind: "peca", ref: "FO-1", description: "Filtro óleo", quantity: 1, unitPrice: 20, unitCost: 8, vatRate: 23 },
      { kind: "peca", ref: "OL-5", description: "Óleo 5W30", quantity: 5, unitPrice: 10, vatRate: 23, purchaseCost: 6 },
      { kind: "servico", quantity: 1, unitPrice: 30, vatRate: 23 },
    ]),
    invoice("2026-12-09", [{ kind: "peca", ref: "FO-1", description: "Filtro óleo", quantity: 1, unitPrice: 20, vatRate: 23 }]),
    invoice("2026-12-10", [{ kind: "mao_de_obra", quantity: 1, unitPrice: 45, vatRate: 23 }], { sign: -1, invoiceNumber: "NC 1" }),
    invoice("2026-12-20", [{ kind: "mao_de_obra", quantity: 9, unitPrice: 45, vatRate: 23 }]),
    { ...invoice("2026-12-08", [{ kind: "mao_de_obra", quantity: 9, unitPrice: 45, vatRate: 23 }]), invoiceNumber: null },
  ];
  const sales = salesIn(orders, "2026-12-07", "2026-12-14");
  assert.equal(sales.base, 90 + 20 + 50 + 30 + 20 - 45);
  assert.equal(sales.invoices, 2);
  assert.equal(sales.creditNotes, 1);
  assert.equal(sales.labourBase, 45);
  assert.equal(sales.labourHours, 1);
  assert.equal(sales.partsBase, 90);
  assert.equal(sales.servicesBase, 30);
  assert.equal(sales.labourShare, round(45 / 165 * 100));
  assert.equal(sales.averageInvoice, 82.5);
  const filter = sales.products.find((row) => row.ref === "FO-1")!;
  assert.deepEqual([filter.quantity, filter.value, filter.cost, filter.margin, filter.costPartial], [2, 40, 8, 12, true]);
  const oil = sales.products.find((row) => row.ref === "OL-5")!;
  assert.deepEqual([oil.value, oil.cost, oil.margin, oil.costPartial], [50, 30, 20, false]);
  assert.equal(sales.products[0].ref, "OL-5");
});

function round(value: number) {
  return Math.round(value * 100) / 100;
}

test("purchases without IVA; delivery notes and voided documents are out", () => {
  assert.equal(purchaseCountsForVat("Guia de remessa"), false);
  assert.equal(purchaseCountsForVat("Fatura"), true);
  const purchases = [
    { id: "a", date: "2026-12-08", voided: false, documentType: "Fatura" },
    { id: "g", date: "2026-12-08", voided: false, documentType: "Guia de remessa", countsForVat: purchaseCountsForVat("Guia de remessa") },
    { id: "v", date: "2026-12-08", voided: true, documentType: "Fatura" },
    { id: "nc", date: "2026-12-09", voided: false, documentType: "Nota de crédito" },
  ];
  const lines = ["a", "g", "v", "nc"].map((purchaseId) => ({ purchaseId, quantity: 1, cost: purchaseId === "nc" ? 10 : 100, vatRate: 23 }));
  assert.equal(purchasesIn(purchases, lines, "2026-12-07", "2026-12-14"), 90);
});

test("goals per period; empty goals are 0; labour goal defaults to 35 h/week, 150 h/month at 45 €/h", () => {
  const labour = readLabourTarget(undefined);
  assert.deepEqual(labour, { weekHours: 35, monthHours: 150, rate: 45 });
  assert.deepEqual(readLabourTarget({ weekHours: 30 }), { weekHours: 30, monthHours: 150, rate: 45 });
  const months = Array.from({ length: 12 }, (_, index) => ({ revenue: index === 11 ? 5200 : 1000, margin: 40 }));
  const targets = { "2026": { revenue: 0, margin: 35, months } };
  assert.deepEqual(periodGoals(monthPeriod(2026, 11), targets, labour), { revenue: 5200, margin: 40, hours: 150, labourValue: 6750 });
  assert.deepEqual(periodGoals(weekPeriod("2026-12-09"), targets, labour), { revenue: 1200, margin: 40, hours: 35, labourValue: 1575 });
  assert.deepEqual(periodGoals(yearPeriod(2026), targets, labour), { revenue: 16200, margin: 35, hours: 1800, labourValue: 81000 });
  assert.deepEqual(periodGoals(monthPeriod(2025, 0), targets, labour), { revenue: 0, margin: 0, hours: 150, labourValue: 6750 });
  assert.deepEqual(progress(750, 1000), { difference: -250, percent: 75 });
  assert.deepEqual(progress(750, 0), { difference: 750, percent: null });
  assert.equal(change(120, 100), 20);
  assert.equal(change(5, 0), null);
});

test("hours: punches and obra time clipped to the period; billed MO split by logged time", () => {
  const period = weekPeriod("2026-12-09");
  const orders: FinOrder[] = [
    invoice("2026-12-09", [{ kind: "mao_de_obra", quantity: 6, unitPrice: 45, vatRate: 23 }], { orderId: "o1" }),
    invoice("2026-12-10", [{ kind: "mao_de_obra", quantity: 2, unitPrice: 45, vatRate: 23 }], { orderId: "o2" }),
    invoice("2026-12-11", [{ kind: "mao_de_obra", quantity: 1, unitPrice: 45, vatRate: 23 }], { orderId: "o3" }),
    invoice("2026-12-11", [{ kind: "mao_de_obra", quantity: 1, unitPrice: 45, vatRate: 23 }], { orderId: "o1", sign: -1, invoiceNumber: "NC" }),
  ];
  const { rows, total } = hoursByTechnician({
    period,
    technicians: [{ id: "rui", name: "Rui" }, { id: "ana", name: "Ana" }],
    punches: [
      { userId: "rui", inAt: "2026-12-07T08:00:00Z", outAt: "2026-12-07T17:00:00Z" },
      { userId: "rui", inAt: "2026-12-06T08:00:00Z", outAt: "2026-12-06T17:00:00Z" },
    ],
    logs: [
      { userId: "rui", kind: "obra", targetId: "o1", startedAt: "2026-12-07T09:00:00Z", endedAt: "2026-12-07T13:00:00Z" },
      { userId: "ana", kind: "obra", targetId: "o1", startedAt: "2026-12-08T09:00:00Z", endedAt: "2026-12-08T11:00:00Z" },
      { userId: "ana", kind: "interno", targetId: "srv", startedAt: "2026-12-08T11:00:00Z", endedAt: "2026-12-08T12:00:00Z" },
    ],
    assignments: [{ orderId: "o2", userId: "ana" }],
    orders,
  });
  const rui = rows.find((row) => row.userId === "rui")!;
  const ana = rows.find((row) => row.userId === "ana")!;
  const none = rows.find((row) => row.userId === "")!;
  assert.deepEqual([rui.punched, rui.onObras, rui.clocked], [9, 4, 9]);
  assert.equal(rui.billed, round((5 * 4) / 6));
  assert.deepEqual([ana.punched, ana.onObras, ana.internal, ana.clocked], [0, 2, 1, 3]);
  assert.equal(ana.billed, round((5 * 2) / 6 + 2));
  assert.equal(none.billed, 1);
  assert.equal(none.name, "Sem técnico");
  assert.equal(total.billed, 8);
  assert.equal(total.clocked, 12);
  assert.equal(total.efficiency, round((8 / 12) * 100));
  assert.equal(rui.efficiency, round((((5 * 4) / 6) / 9) * 100));
});

test("quotes made vs accepted", () => {
  const quotes = quotesIn([
    { day: "2026-12-08", approval: "aprovado" },
    { day: "2026-12-08", approval: "recusado" },
    { day: "2026-12-09", approval: "aguarda" },
    { day: "2026-12-09", approval: "aprovado" },
    { day: "2026-11-09", approval: "aprovado" },
  ], "2026-12-07", "2026-12-14");
  assert.deepEqual(quotes, { made: 4, accepted: 2, refused: 1, waiting: 1, rate: 50 });
  assert.equal(quotesIn([], "2026-12-07", "2026-12-14").rate, null);
});

test("chart bars: 12 weeks up to the week, or the 12 months of the year", () => {
  const orders = [invoice("2026-12-08", [{ kind: "mao_de_obra", quantity: 3, unitPrice: 45, vatRate: 23 }])];
  const weeks = chartBars(weekPeriod("2026-12-09"), orders, undefined, readLabourTarget(undefined));
  assert.equal(weeks.length, 12);
  assert.equal(weeks[11].revenue, 135);
  assert.equal(weeks[11].hours, 3);
  assert.equal(weeks[11].hoursGoal, 35);
  assert.equal(weeks[0].period.start, "2026-09-21");
  const months = chartBars(monthPeriod(2026, 4), orders, undefined, readLabourTarget(undefined));
  assert.deepEqual(months.map((bar) => bar.label).slice(0, 2), ["Jan", "Fev"]);
  assert.equal(months[11].revenue, 135);
  assert.equal(months[11].revenueGoal, 0);
});
