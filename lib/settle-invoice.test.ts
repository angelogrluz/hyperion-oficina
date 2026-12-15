import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { invoiceOwed, settleInvoice } from "./settle-invoice";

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
