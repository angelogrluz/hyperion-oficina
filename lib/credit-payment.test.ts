import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CREDIT_PAYMENT, PAID_PAYMENTS, SHEET_PAYMENTS, isCreditPayment, paidAtAfterInvoice, receiptCanBePrinted } from "./moloni/service";
import { invoiceOwed as owedOnInvoice } from "./settle-invoice";
import { PAYMENT_METHODS } from "./labels";

// Fictional data only.
test("«Crédito» está na lista de modos de pagamento da fatura, e os outros continuam lá", () => {
  assert.ok((SHEET_PAYMENTS as readonly string[]).includes("Crédito"));
  for (const method of ["Numerário", "Multibanco", "MB Way", "Transferência", "Cartão"]) assert.ok((SHEET_PAYMENTS as readonly string[]).includes(method));
  assert.equal(CREDIT_PAYMENT, "Crédito");
  // only the paid methods are mapped to the invoicing program (Integrações); «Crédito» needs no mapping
  assert.ok(!(PAID_PAYMENTS as readonly string[]).includes("Crédito"));
  assert.equal(PAID_PAYMENTS.length, 5);
});

test("os métodos de pagamento das compras não mudam", () => {
  assert.deepEqual([...PAYMENT_METHODS], ["Transferência", "Multibanco", "Numerário", "Cartão", "Crédito"]);
});

test("fatura a «Crédito» não fica paga; os outros modos ficam pagos ao faturar", () => {
  assert.equal(isCreditPayment("Crédito"), true);
  assert.equal(isCreditPayment("Numerário"), false);
  assert.equal(paidAtAfterInvoice("Crédito", null), null);
  assert.equal(paidAtAfterInvoice("Crédito", "2026-12-15T10:00:00.000Z"), null);
  assert.equal(paidAtAfterInvoice("Numerário", null, "2026-12-16T16:18:29.000Z"), "2026-12-16T16:18:29.000Z");
  assert.equal(paidAtAfterInvoice("Cartão", "2026-12-15T10:00:00.000Z"), "2026-12-15T10:00:00.000Z");
});

test("conta corrente: a fatura a crédito fica por pagar com o valor todo em dívida; paga, deixa de dever", () => {
  const credit = { total: 246, paid: false, creditNotes: [] };
  assert.equal(owedOnInvoice(credit), 246);
  assert.equal(owedOnInvoice({ ...credit, paid: true }), 0);
  // credit notes lower what is owed
  assert.equal(owedOnInvoice({ total: 246, paid: false, creditNotes: [{ total: 46 }] }), 200);
  const account = [credit, { total: 100, paid: true }, { total: 50, paid: false }];
  assert.equal(account.reduce((sum, invoice) => sum + owedOnInvoice(invoice), 0), 296);
});

test("na função de faturação, «Crédito» não regista pagamento nem exige método associado, e emite fatura simples", () => {
  const source = readFileSync("supabase/functions/moloni/index.ts", "utf8");
  const issue = source.slice(source.indexOf("async function issue("), source.indexOf("async function creditNote("));
  assert.match(issue, /const creditSale = kind !== "orcamento" && String\(body\.payment_method \?\? ""\) === "Crédito"/);
  // no mapped method for credit, so no `payments[0]` is sent
  assert.match(issue, /const chosenMethod = kind !== "orcamento" && !creditSale \?/);
  assert.match(issue, /if \(kind !== "orcamento" && !creditSale && !chosenMethod\)/);
  assert.match(issue, /if \(method\) \{\s*params\.set\("payments\[0\]\[payment_method_id\]"/);
  // credit is never a fatura-recibo (a receipt means paid): plain fatura series and endpoint
  assert.match(issue, /row\.issue_as === "fatura_recibo" && !creditSale \? row\.series_fatura_recibo : row\.series_fatura/);
  assert.match(issue, /row\.issue_as === "fatura_recibo" && !creditSale \? "invoiceReceipts\/insert" : "invoices\/insert"/);
  // the document note keeps saying «Modo de pagamento: <método>», so it says Crédito
  assert.match(issue, /Modo de pagamento: \$\{String\(body\.payment_method\)\}/);
});

test("a janela Faturar não exige método associado para «Crédito» e a folha guarda o modo escolhido", () => {
  const editor = readFileSync("components/document-editor.tsx", "utf8");
  assert.match(editor, /!isCreditPayment\(method\) && !billing\.payments\[method\]/);
  const store = readFileSync("browser/src/store.ts", "utf8");
  assert.match(store, /saved\.paymentMethod = paymentMethod;/);
  assert.match(store, /saved\.paidAt = paidAtAfterInvoice\(paymentMethod, saved\.paidAt\)/);
});

test("recibo pode imprimir-se numa fatura em numerário ainda sem paidAt, mas não numa fatura a crédito por pagar", () => {
  assert.equal(receiptCanBePrinted({ paidAt: null, paymentMethod: "Numerário", invoiceProvider: "Fatura certificada" }), true);
  assert.equal(receiptCanBePrinted({ paidAt: null, paymentMethod: "Crédito", invoiceProvider: "Fatura certificada" }), false);
  assert.equal(receiptCanBePrinted({ paidAt: "2026-12-16T16:00:00.000Z", paymentMethod: "Crédito", invoiceProvider: "Fatura certificada" }), true);
  assert.equal(receiptCanBePrinted({ paidAt: null, paymentMethod: null, invoiceProvider: "importado" }), true);
});
