import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPicagens,
  datePresetRange,
  deletePunchEntry,
  editPunchEntry,
  filterPicagens,
  formatDurationHM,
  localDateKey,
  LONG_PICAGEM_MS,
} from "./picagens";
import { buildOpenClientBalances, filterOpenClientBalances } from "./financeiro";
import { CREDIT_NOTE_PROVIDER } from "./credit-notes";
import { deleteWorkLog, editWorkLog, totalMs } from "./work-log-edit";
import { isBareWorkshopPath } from "./workshop-slug";
import type { InternalService, Punch, WorkLog } from "./workshop-ops";

const FICTIONAL_USERS = [
  { id: "tech-1", name: "Duarte Silva" },
  { id: "tech-2", name: "Marta Costa" },
];

const FICTIONAL_ORDERS = [
  { id: "ord-1", number: "2026/101", plate: "AA-11-BB" },
  { id: "ord-2", number: "2026/102", plate: "CC-22-DD" },
];

const FICTIONAL_SERVICES: InternalService[] = [
  { id: "srv-pausa", name: "Almoço", active: true },
  { id: "srv-limpeza", name: "Limpeza", active: true },
];

test("Picagens: builds unified list sorted newest first with open, long (>10h), and midnight flags", () => {
  const now = new Date("2026-12-30T15:00:00.000Z").getTime();
  const logs: WorkLog[] = [
    {
      id: "wl-1",
      userId: "tech-1",
      kind: "obra",
      targetId: "ord-1",
      startedAt: "2026-12-30T09:00:00.000Z",
      endedAt: "2026-12-30T11:30:00.000Z",
    },
    {
      id: "wl-2",
      userId: "tech-2",
      kind: "interno",
      targetId: "srv-pausa",
      startedAt: "2026-12-30T12:00:00.000Z",
      endedAt: null, // open
    },
    {
      id: "wl-3",
      userId: "tech-1",
      kind: "obra",
      targetId: "ord-2",
      startedAt: "2026-12-28T08:00:00.000Z",
      endedAt: "2026-12-28T19:30:00.000Z", // 11h30 (> 10h)
    },
    {
      id: "wl-4",
      userId: "tech-2",
      kind: "interno",
      targetId: "srv-limpeza",
      startedAt: "2026-12-29T22:00:00.000Z",
      endedAt: "2026-12-30T01:00:00.000Z", // crosses midnight
    },
  ];
  const punches: Punch[] = [
    {
      id: "p-1",
      userId: "tech-1",
      inAt: "2026-12-30T08:30:00.000Z",
      outAt: null, // open attendance punch
    },
  ];

  const items = buildPicagens({
    logs,
    punches,
    users: FICTIONAL_USERS,
    orders: FICTIONAL_ORDERS,
    services: FICTIONAL_SERVICES,
    now,
  });

  assert.equal(items.length, 5);
  assert.equal(items[0].id, "wl-2"); // newest first
  assert.equal(items[0].isOpen, true);
  assert.equal(items[0].flagged, true);
  assert.equal(items[0].typeLabel, "Almoço");

  const wl1 = items.find((i) => i.id === "wl-1")!;
  assert.equal(wl1.obraNumber, "2026/101");
  assert.equal(wl1.obraPlate, "AA-11-BB");
  assert.equal(wl1.durationMs, 2.5 * 3_600_000);
  assert.equal(wl1.flagged, false);
  assert.equal(formatDurationHM(wl1.durationMs), "2h 30m");

  const wl3 = items.find((i) => i.id === "wl-3")!;
  assert.equal(wl3.isLong, true);
  assert.equal(wl3.durationMs > LONG_PICAGEM_MS, true);
  assert.equal(wl3.flagged, true);

  const wl4 = items.find((i) => i.id === "wl-4")!;
  assert.equal(wl4.crossesMidnight, true);
  assert.equal(wl4.flagged, true);

  const p1 = items.find((i) => i.id === "p-1")!;
  assert.equal(p1.type, "ponto");
  assert.equal(p1.typeLabel, "Ponto");
  assert.equal(p1.isOpen, true);
});

test("Picagens: filters by date preset, date range, technician, and type", () => {
  const nowDate = new Date("2026-12-30T15:00:00.000Z");
  const todayRange = datePresetRange("hoje", nowDate);
  assert.equal(todayRange.from, localDateKey(nowDate));
  assert.equal(todayRange.to, localDateKey(nowDate));

  const yesterdayRange = datePresetRange("ontem", nowDate);
  assert.equal(yesterdayRange.from, "2026-12-29");
  assert.equal(yesterdayRange.to, "2026-12-29");

  const weekRange = datePresetRange("semana", nowDate);
  assert.equal(weekRange.from, "2026-12-28"); // Monday
  assert.equal(weekRange.to, "2026-12-30");

  const monthRange = datePresetRange("mes", nowDate);
  assert.equal(monthRange.from, "2026-12-01");
  assert.equal(monthRange.to, "2026-12-30");

  const items = buildPicagens({
    logs: [
      { id: "a", userId: "tech-1", kind: "obra", targetId: "ord-1", startedAt: "2026-12-30T09:00:00.000Z", endedAt: "2026-12-30T10:00:00.000Z" },
      { id: "b", userId: "tech-2", kind: "interno", targetId: "srv-pausa", startedAt: "2026-12-29T12:00:00.000Z", endedAt: "2026-12-29T13:00:00.000Z" },
      { id: "c", userId: "tech-2", kind: "obra", targetId: "ord-2", startedAt: "2026-12-29T17:00:00.000Z", endedAt: null }, // still open from yesterday
    ],
    punches: [
      { id: "p", userId: "tech-1", inAt: "2026-12-30T08:00:00.000Z", outAt: "2026-12-30T17:00:00.000Z" },
    ],
    users: FICTIONAL_USERS,
    orders: FICTIONAL_ORDERS,
    services: FICTIONAL_SERVICES,
    now: nowDate.getTime(),
  });

  // Today includes today's logs + still-open log from yesterday
  const todayItems = filterPicagens(items, todayRange, nowDate);
  assert.deepEqual(todayItems.map((i) => i.id).sort(), ["a", "c", "p"]);

  // Technician filter
  const tech1Only = filterPicagens(items, { ...todayRange, userId: "tech-1" }, nowDate);
  assert.deepEqual(tech1Only.map((i) => i.id).sort(), ["a", "p"]);

  // Type filter
  const pontoOnly = filterPicagens(items, { ...todayRange, type: "ponto" }, nowDate);
  assert.deepEqual(pontoOnly.map((i) => i.id), ["p"]);
});

test("Picagens: edit validation and deletion for both work logs and punches recompute totals", () => {
  const now = new Date("2026-12-30T16:00:00.000Z").getTime();
  const logs: WorkLog[] = [
    { id: "l1", userId: "tech-1", kind: "obra", targetId: "ord-1", startedAt: "2026-12-30T09:00:00.000Z", endedAt: null },
  ];

  // End before start fails
  const badLog = editWorkLog(logs, "l1", { startedAt: "2026-12-30T10:00:00.000Z", endedAt: "2026-12-30T09:30:00.000Z" }, now);
  assert.equal(badLog.ok, false);

  // Closing an open log succeeds and updates obra total
  const closed = editWorkLog(logs, "l1", { startedAt: "2026-12-30T09:00:00.000Z", endedAt: "2026-12-30T11:00:00.000Z" }, now);
  assert.equal(closed.ok, true);
  if (closed.ok) {
    assert.equal(totalMs(closed.logs, "obra", "ord-1", now), 2 * 3_600_000);
    const removed = deleteWorkLog(closed.logs, "l1");
    assert.equal(removed.ok, true);
    if (removed.ok) assert.equal(totalMs(removed.logs, "obra", "ord-1", now), 0);
  }

  // Punch editing & deletion
  const punches: Punch[] = [
    { id: "p1", userId: "tech-1", inAt: "2026-12-30T08:00:00.000Z", outAt: null },
    { id: "p2", userId: "tech-1", inAt: "2026-12-29T08:00:00.000Z", outAt: "2026-12-29T17:00:00.000Z" },
  ];

  const badPunch = editPunchEntry(punches, "p1", { startedAt: "2026-12-30T12:00:00.000Z", endedAt: "2026-12-30T11:00:00.000Z" }, now);
  assert.equal(badPunch.ok, false);

  const overlapPunch = editPunchEntry(punches, "p1", { startedAt: "2026-12-29T16:00:00.000Z", endedAt: "2026-12-29T18:00:00.000Z" }, now);
  assert.equal(overlapPunch.ok, false);

  const okPunch = editPunchEntry(punches, "p1", { startedAt: "2026-12-30T08:00:00.000Z", endedAt: "2026-12-30T15:00:00.000Z" }, now);
  assert.equal(okPunch.ok, true);
  if (okPunch.ok) {
    assert.equal(okPunch.punches.find((p) => p.id === "p1")?.outAt, "2026-12-30T15:00:00.000Z");
    const del = deletePunchEntry(okPunch.punches, "p1");
    assert.equal(del.ok, true);
    if (del.ok) assert.equal(del.punches.length, 1);
  }
});

test("Financeiro: aggregates open balances per client, subtracts credit notes, ignores paid invoices, sorts descending", () => {
  const clients = [
    { id: "c1", name: "Oficina Alfa Lda" },
    { id: "c2", name: "Transportes Beta" },
    { id: "c3", name: "Cliente Regularizado" },
    { id: "c4", name: "Cliente Anulado por NC" },
  ];
  const orders = [
    // c1: two unpaid credit invoices (123.00 + 246.00 = 369.00) and one paid invoice (ignored)
    { id: "o1", clientId: "c1", invoiceNumber: "FT 2026/1", paidAt: null, paymentMethod: "Crédito" },
    { id: "o2", clientId: "c1", invoiceNumber: "FT 2026/2", paidAt: null, paymentMethod: "Crédito" },
    { id: "o3", clientId: "c1", invoiceNumber: "FT 2026/3", paidAt: "2026-12-20T10:00:00.000Z", paymentMethod: "Crédito" },
    // c2: one unpaid invoice of 615.00 with a partial credit note of 115.00 -> 500.00 owed
    { id: "o4", clientId: "c2", invoiceNumber: "FT 2026/4", paidAt: null, paymentMethod: "Crédito" },
    // c3: paid immediately via Multibanco (no paidAt, but non-Crédito paymentMethod) -> ignored
    { id: "o5", clientId: "c3", invoiceNumber: "FT 2026/5", paidAt: null, paymentMethod: "Multibanco" },
    // c4: unpaid invoice of 123.00 fully cancelled by credit note of 123.00 -> 0 owed (excluded)
    { id: "o6", clientId: "c4", invoiceNumber: "FT 2026/6", paidAt: null, paymentMethod: "Crédito" },
    // uninvoiced order -> ignored
    { id: "o7", clientId: "c3", invoiceNumber: null, paidAt: null, paymentMethod: null },
  ];
  const lines = [
    { orderId: "o1", quantity: 1, unitPrice: 100, discountPercent: 0, vatRate: 23 }, // 123.00
    { orderId: "o2", quantity: 2, unitPrice: 100, discountPercent: 0, vatRate: 23 }, // 246.00
    { orderId: "o3", quantity: 1, unitPrice: 500, discountPercent: 0, vatRate: 23 }, // paid
    { orderId: "o4", quantity: 5, unitPrice: 100, discountPercent: 0, vatRate: 23 }, // 615.00
    { orderId: "o5", quantity: 1, unitPrice: 200, discountPercent: 0, vatRate: 23 }, // paid MB
    { orderId: "o6", quantity: 1, unitPrice: 100, discountPercent: 0, vatRate: 23 }, // 123.00
    { orderId: "o7", quantity: 1, unitPrice: 999, discountPercent: 0, vatRate: 23 }, // no invoice
  ];
  const invoiceLogs = [
    {
      id: "nc-1",
      orderId: "o4",
      providerId: CREDIT_NOTE_PROVIDER,
      documentNumber: "NC 2026/1",
      createdAt: "2026-12-21T10:00:00.000Z",
      responseJson: JSON.stringify({ number: "NC 2026/1", total: 115, invoiceNumber: "FT 2026/4", reason: "Acerto" }),
    },
    {
      id: "nc-2",
      orderId: "o6",
      providerId: CREDIT_NOTE_PROVIDER,
      documentNumber: "NC 2026/2",
      createdAt: "2026-12-22T10:00:00.000Z",
      responseJson: JSON.stringify({ number: "NC 2026/2", total: 123, invoiceNumber: "FT 2026/6", reason: "Anulação" }),
    },
  ];

  const summary = buildOpenClientBalances({ clients, orders, lines, invoiceLogs });
  assert.equal(summary.clients.length, 2);
  assert.equal(summary.clients[0].clientId, "c2");
  assert.equal(summary.clients[0].totalOwed, 500);
  assert.equal(summary.clients[1].clientId, "c1");
  assert.equal(summary.clients[1].totalOwed, 369);
  assert.equal(summary.grandTotal, 869);

  // Search filter (case & accent insensitive)
  assert.equal(filterOpenClientBalances(summary.clients, "beta").length, 1);
  assert.equal(filterOpenClientBalances(summary.clients, "ALFA")[0].clientId, "c1");
  assert.equal(filterOpenClientBalances(summary.clients, "inexistente").length, 0);

  // Deep-link support for /financeiro
  assert.equal(isBareWorkshopPath("/financeiro"), true);
  assert.equal(isBareWorkshopPath("/minha-oficina/financeiro"), false);
});
