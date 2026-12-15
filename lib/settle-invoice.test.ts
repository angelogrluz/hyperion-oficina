import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { invoiceOwed, settleInvoice, settleInvoices, settleSelection, unpaidInvoiceIds } from "./settle-invoice";

test("Liquidar marks an invoiced obra as paid and keeps the original date when repeated", () => {
  const order = { invoiceNumber: "FT2026/50", paidAt: null as string | null };
  assert.equal(settleInvoice(order, "2026-12-15T10:00:00.000Z"), true);
  assert.equal(order.paidAt, "2026-12-15T10:00:00.000Z");
  assert.equal(settleInvoice(order, "2026-12-16T10:00:00.000Z"), false);
  assert.equal(order.paidAt, "2026-12-15T10:00:00.000Z");
});

test("Liquidar refuses an obra that has no invoice", () => {
  assert.throws(() => settleInvoice({ invoiceNumber: null, paidAt: null }, "2026-12-15T10:00:00.000Z"), /faturada/);
});

test("a settled invoice no longer counts as owed in the conta corrente", () => {
  const before = invoiceOwed({ total: 100, paid: false });
  const after = invoiceOwed({ total: 100, paid: true });
  assert.equal(before, 100);
  assert.equal(after, 0);
});

test("conta corrente: Liquidar button, confirmation, permission and no document or invoicing call", () => {
  const view = readFileSync("components/client-account.tsx", "utf8");
  assert.match(view, /data-testid="conta-liquidar"/);
  assert.match(view, /!invoice\.paid && onSettle/);
  assert.match(view, /data-testid="dialogo-liquidar"/);
  assert.match(view, /Não é emitido nenhum documento/);
  assert.match(view, /data-testid="liquidar-confirmar"/);
  assert.doesNotMatch(view, /moloni|keymaster|issueInvoice/i);
  const main = readFileSync("browser/src/main.tsx", "utf8");
  assert.match(main, /onSettle=\{can\("faturacao\.faturar"\)/);
  const store = readFileSync("browser/src/store.ts", "utf8");
  assert.match(store, /settleInvoice\(order, new Date\(\)\.toISOString\(\)\)/);
});

const conta = [
  { id: "a", number: "FT2026/50", total: 123, paid: false },
  { id: "b", number: "FT2026/47", total: 61.5, paid: false, creditNotes: [{ total: 11.5 }] },
  { id: "c", number: "FT2026/41", total: 200, paid: true },
  { id: "d", number: "FT2026/39", total: 10.1, paid: false },
];

test("select all picks only the unpaid invoices of the client", () => {
  assert.deepEqual(unpaidInvoiceIds(conta), ["a", "b", "d"]);
});

test("the selection shows how many invoices and the total owed, net of credit notes, ignoring paid ones", () => {
  const none = settleSelection(conta, []);
  assert.deepEqual([none.count, none.total], [0, 0]);
  const some = settleSelection(conta, ["b", "a", "c"]);
  assert.deepEqual(some.items.map((item) => item.number), ["FT2026/50", "FT2026/47"]);
  assert.equal(some.count, 2);
  assert.equal(some.total, 173);
  assert.equal(settleSelection(conta, unpaidInvoiceIds(conta)).total, 183.1);
});

test("settling several marks each as paid with the same rule as one Liquidar and keeps earlier payment dates", () => {
  const orders = [
    { id: "a", invoiceNumber: "FT2026/50", paidAt: null as string | null },
    { id: "b", invoiceNumber: "FT2026/47", paidAt: null as string | null },
    { id: "c", invoiceNumber: "FT2026/41", paidAt: "2026-11-20T10:00:00.000Z" as string | null },
    { id: "z", invoiceNumber: "FT2026/10", paidAt: null as string | null },
  ];
  const settled = settleInvoices(orders, ["a", "b", "c", "a"], "2026-12-15T12:00:00.000Z");
  assert.deepEqual(settled, ["a", "b"]);
  assert.equal(orders[0].paidAt, "2026-12-15T12:00:00.000Z");
  assert.equal(orders[1].paidAt, "2026-12-15T12:00:00.000Z");
  assert.equal(orders[2].paidAt, "2026-11-20T10:00:00.000Z");
  assert.equal(orders[3].paidAt, null);
});

test("settling several is all or nothing: one order without invoice, one unknown id or an empty choice changes nothing", () => {
  const orders = [
    { id: "a", invoiceNumber: "FT2026/50", paidAt: null as string | null },
    { id: "x", invoiceNumber: null, paidAt: null as string | null },
  ];
  assert.throws(() => settleInvoices(orders, ["a", "x"], "2026-12-15T12:00:00.000Z"), /faturada/);
  assert.throws(() => settleInvoices(orders, ["a", "nao-existe"], "2026-12-15T12:00:00.000Z"), /faturada/);
  assert.throws(() => settleInvoices(orders, [], "2026-12-15T12:00:00.000Z"), /pelo menos uma/);
  assert.equal(orders[0].paidAt, null);
});

test("after settling several, the amount owed drops by the selected total", () => {
  const before = conta.reduce((sum, item) => sum + invoiceOwed(item), 0);
  const picked = settleSelection(conta, ["a", "d"]);
  const after = conta.map((item) => (picked.items.some((p) => p.id === item.id) ? { ...item, paid: true } : item)).reduce((sum, item) => sum + invoiceOwed(item), 0);
  assert.equal(Math.round((before - after) * 100) / 100, picked.total);
  assert.equal(Math.round(after * 100) / 100, 50);
});

test("conta corrente: several can be selected and settled together, with a single confirmation, without documents or invoicing calls", () => {
  const view = readFileSync("components/client-account.tsx", "utf8");
  assert.match(view, /data-testid="conta-escolher"/);
  assert.match(view, /data-testid="conta-selecionar-todas"/);
  assert.match(view, /data-testid="liquidar-escolhidas"/);
  assert.match(view, /data-testid="liquidar-resumo"/);
  assert.match(view, /data-testid="dialogo-liquidar-varias"/);
  assert.match(view, /data-testid="liquidar-lista"/);
  assert.match(view, /marcadas como pagas só no OficinaPlan/);
  assert.match(view, /Não é emitido nenhum documento/);
  assert.match(view, /selectable = Boolean\(onSettleMany\)/);
  assert.match(view, /!invoice\.paid \? <input data-testid="conta-escolher"/);
  assert.match(view, /data-testid="conta-liquidar"/);
  assert.match(view, /h-9 w-9/);
  assert.match(view, /h-8 w-8/);
  assert.doesNotMatch(view, /moloni|keymaster|issueInvoice/i);
  const main = readFileSync("browser/src/main.tsx", "utf8");
  assert.match(main, /onSettleMany=\{can\("faturacao\.faturar"\)/);
  const store = readFileSync("browser/src/store.ts", "utf8");
  assert.match(store, /settleInvoices\(snap\.orders, orderIds, new Date\(\)\.toISOString\(\)\)/);
  const block = store.slice(store.indexOf("export async function markOrdersPaidRecord"), store.indexOf("export async function markOrderInvoicedExternalRecord"));
  assert.doesNotMatch(block, /issueInvoice|moloni|keymaster/i);
});
