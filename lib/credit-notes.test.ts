import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CREDIT_NOTE_PROVIDER,
  canIssueReplacementInvoice,
  creditNotesForInvoice,
  replacementOrderReference,
  stockToReapplyOnReplacement,
  creditableLines,
  creditNotesForAnalysis,
  creditNotesFromLogs,
  creditedQuantities,
  fullSelection,
  netInvoiceTotal,
  planCreditNote,
  stockReturns,
  type CreditSourceLine,
} from "@/lib/credit-notes";
import { quarterTotals, yearMonthTotals } from "@/lib/financial-analysis";
import { searchWorkshop } from "@/lib/global-search";
import { buildStockLedger } from "@/lib/stock-movements";

const lines: CreditSourceLine[] = [
  { id: "l-mo", position: 0, kind: "mao_de_obra", ref: "MO", description: "SUBSTITUIÇÃO DO COMPRESSOR DO AC", quantity: 1, unitPrice: 40, unitCost: 0, vatRate: 23, articleId: null },
  { id: "l-comp", position: 1, kind: "peca", ref: "COMP.A.C", description: "COMPRESSOR DE AC", quantity: 1, unitPrice: 307.7, unitCost: 250, vatRate: 23, articleId: "a-comp" },
  { id: "l-oleo", position: 3, kind: "peca", ref: "OLEO", description: "ÓLEO 5W30", quantity: 4.5, unitPrice: 8.84, unitCost: 6.8, vatRate: 23, articleId: "a-oleo" },
  { id: "l-serv", position: 2, kind: "servico", ref: "", description: "CARREGAMENTO DE AC", quantity: 1.42, unitPrice: 40.077465, unitCost: 0, vatRate: 23, articleId: null },
];

function log(id: string, data: Record<string, unknown>, orderId = "o1") {
  return { id, orderId, providerId: CREDIT_NOTE_PROVIDER, documentNumber: String(data.number), responseJson: JSON.stringify(data), createdAt: String(data.issuedAt) };
}

test("lines come in invoice order with what is still creditable", () => {
  const view = creditableLines(lines, []);
  assert.deepEqual(view.map((line) => [line.id, line.index, line.remaining]), [["l-mo", 0, 1], ["l-comp", 1, 1], ["l-serv", 2, 1.42], ["l-oleo", 3, 4.5]]);
});

test("a credit note uses the invoice rounding and needs a reason", () => {
  const view = creditableLines(lines, []);
  const noReason = planCreditNote(view, { "l-comp": 1 }, "");
  assert.equal(noReason.ok, false);
  const plan = planCreditNote(view, { "l-comp": "1" }, "Devolução de peças");
  assert.ok(plan.ok);
  if (!plan.ok) return;
  assert.equal(plan.base, 307.7);
  assert.equal(plan.vat, 70.77);
  assert.equal(plan.total, 378.47);
  assert.deepEqual(plan.stockReturns, [{ articleId: "a-comp", quantity: 1 }]);
  assert.equal(plan.lines[0].index, 1);
});

test("the whole invoice equals the invoiced total", () => {
  const view = creditableLines(lines, []);
  const plan = planCreditNote(view, fullSelection(view), "Anulação da fatura");
  assert.ok(plan.ok);
  if (!plan.ok) return;
  // 40 + 307.7 + 56.91 (1.42 × 40.077465) + 39.78 (4.5 × 8.84)
  assert.equal(plan.base, 444.39);
  assert.equal(plan.total, round(plan.base + plan.vat));
  assert.deepEqual(plan.stockReturns, [{ articleId: "a-comp", quantity: 1 }, { articleId: "a-oleo", quantity: 4.5 }]);
});

function round(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

test("cannot credit more than invoiced, across several credit notes", () => {
  const first = log("nc1", { number: "NC FT2026/1", externalId: "900", invoiceNumber: "FT2026/35", reason: "Devolução", issuedAt: "2026-12-05T10:00:00Z", lines: [{ lineId: "l-oleo", index: 3, kind: "peca", quantity: 2, unitPrice: 8.84, vatRate: 23, articleId: "a-oleo" }], base: 17.68, vat: 4.07, total: 21.75 });
  const second = log("nc2", { number: "NC FT2026/2", externalId: "901", invoiceNumber: "FT2026/35", reason: "Devolução", issuedAt: "2026-12-05T11:00:00Z", lines: [{ lineId: "l-oleo", index: 3, kind: "peca", quantity: 1.5, unitPrice: 8.84, vatRate: 23, articleId: "a-oleo" }], base: 13.26, vat: 3.05, total: 16.31 });
  const other = log("nc3", { number: "NC FT2026/3", issuedAt: "2026-12-05T12:00:00Z", lines: [{ lineId: "l-oleo", quantity: 4.5 }] }, "o2");
  const notes = creditNotesFromLogs([second, first, other, { id: "x", orderId: "o1", providerId: "moloni", documentNumber: "FT2026/35", responseJson: "{}", createdAt: "" }], "o1");
  assert.deepEqual(notes.map((note) => note.number), ["NC FT2026/1", "NC FT2026/2"]);
  assert.equal(creditedQuantities(notes).get("l-oleo"), 3.5);
  const view = creditableLines(lines, notes);
  const oil = view.find((line) => line.id === "l-oleo");
  assert.equal(oil?.credited, 3.5);
  assert.equal(oil?.remaining, 1);
  const tooMuch = planCreditNote(view, { "l-oleo": "1,5" }, "Devolução de peças");
  assert.equal(tooMuch.ok, false);
  if (!tooMuch.ok) assert.match(tooMuch.error, /até 1/);
  assert.ok(planCreditNote(view, { "l-oleo": "1" }, "Devolução de peças").ok);
  assert.equal(fullSelection(view)["l-oleo"], 1);
});

test("nothing selected, zero or negative quantities are refused", () => {
  const view = creditableLines(lines, []);
  assert.equal(planCreditNote(view, {}, "Erro de faturação").ok, false);
  assert.equal(planCreditNote(view, { "l-mo": "0" }, "Erro de faturação").ok, false);
  assert.equal(planCreditNote(view, { "l-mo": "-1" }, "Erro de faturação").ok, false);
  assert.equal(planCreditNote(view, { "l-mo": "abc" }, "Erro de faturação").ok, false);
});

test("labour and services never go back into stock", () => {
  assert.deepEqual(stockReturns([
    { kind: "mao_de_obra", articleId: "a1", quantity: 1 },
    { kind: "servico", articleId: "a2", quantity: 1 },
    { kind: "servico_externo", articleId: "a3", quantity: 1 },
    { kind: "peca", articleId: null, quantity: 1 },
    { kind: "peca", articleId: "a4", quantity: 2 },
  ]), [{ articleId: "a4", quantity: 2 }]);
});

test("credit notes subtract from Faturação and IVA in Análise financeira", () => {
  const invoice = { invoiceNumber: "FT2026/35", invoiceIssuedAt: "2026-11-18T22:52:00Z", dateOut: null, updatedAt: "2026-11-18T22:52:00Z", lines: [{ quantity: 1, unitPrice: 307.7, unitCost: 250, vatRate: 23 }, { quantity: 1, unitPrice: 40, vatRate: 23 }] };
  const note = creditNotesFromLogs([log("nc1", { number: "NC FT2026/1", issuedAt: "2026-12-05T10:00:00Z", lines: [{ lineId: "l-comp", kind: "peca", quantity: 1, unitPrice: 307.7, unitCost: 250, vatRate: 23 }], total: 378.47 })]);
  const totals = quarterTotals([invoice, ...creditNotesForAnalysis(note)], [], [], 2026, 4);
  assert.equal(totals.salesBase, 40);
  assert.equal(totals.salesVat, 9.2);
  assert.equal(totals.salesTotal, 49.2);
  assert.equal(totals.due, 9.2);
  const months = yearMonthTotals([invoice, ...creditNotesForAnalysis(note)], [], [], 2026);
  assert.equal(months[10].revenue, 427.67);
  assert.equal(months[11].revenue, -378.47);
  assert.equal(months[11].margin, -57.7);
  // A credit note in the next quarter does not touch the invoice's quarter.
  const q1 = quarterTotals([invoice, ...creditNotesForAnalysis(creditNotesFromLogs([log("nc9", { number: "NC FT2027/1", issuedAt: "2027-01-03T10:00:00Z", lines: [{ quantity: 1, unitPrice: 40, vatRate: 23 }] })]))], [], [], 2026, 4);
  assert.equal(q1.salesTotal, 427.67);
});

test("what is owed on an invoice drops by its credit notes", () => {
  assert.equal(netInvoiceTotal(427.67, [{ total: 378.47 }]), 49.2);
  assert.equal(netInvoiceTotal(100, [{ total: 60 }, { total: 60 }]), 0);
});

test("global search finds credit notes in the invoices group", () => {
  const hits = searchWorkshop({
    clients: [{ id: "c1", name: "Vitorino Alentejano", nif: "", phone: "" }],
    vehicles: [],
    orders: [{ id: "o1", number: "OR-2026-9008", invoiceNumber: "Teste FT2026/35", clientId: "c1", vehicleId: null }],
    creditNotes: [{ id: "nc1", orderId: "o1", number: "Teste NCFT2026/1", invoiceNumber: "Teste FT2026/35" }],
  }, "NCFT2026/1");
  const hit = hits.find((item) => item.id === "nc:nc1");
  assert.ok(hit);
  assert.equal(hit?.group, "faturas");
  assert.equal(hit?.href, "/ordens/o1/nota-credito/nc1");
  assert.match(hit?.detail ?? "", /Nota de crédito · fatura Teste FT2026\/35/);
});

test("returned parts show as stock entries in Movimentos", () => {
  const ledger = buildStockLedger({
    article: { id: "a-comp", ref: "COMP.A.C", description: "COMPRESSOR DE AC", family: "AC", stockQty: 1 },
    purchases: [],
    purchaseLines: [],
    orders: [{ id: "o1", number: "OR-1", dateIn: "2026-11-18T10:00:00Z", createdAt: "2026-11-18T10:00:00Z", invoiceNumber: "FT2026/35", clientName: "Cliente", plate: "AA-00-AA" }],
    lines: [{ id: "l-comp", orderId: "o1", articleId: "a-comp", ref: "COMP.A.C", quantity: 1, unitPrice: 307.7, position: 1 }],
    creditReturns: [
      { id: "nc1-l-comp", orderId: "o1", number: "NC FT2026/1", date: "2026-12-05T10:00:00Z", articleId: "a-comp", kind: "peca", quantity: 1, unitPrice: 307.7, position: 1, entity: "Cliente" },
      { id: "nc1-l-mo", orderId: "o1", number: "NC FT2026/1", date: "2026-12-05T10:00:00Z", articleId: "a-comp", kind: "mao_de_obra", quantity: 1, unitPrice: 40, position: 0, entity: "Cliente" },
    ],
  });
  const entry = ledger.movements.find((row) => row.document === "Nota de crédito NC FT2026/1");
  assert.equal(entry?.kind, "entrada");
  assert.equal(entry?.qtyIn, 1);
  assert.equal(ledger.movements.filter((row) => row.document.startsWith("Nota de crédito")).length, 1);
  assert.equal(ledger.movements.at(-1)?.balance, 1);
});

test("canIssueReplacementInvoice is true only when the active invoice has a credit note", () => {
  const ncFirst = creditNotesFromLogs([
    log("nc1", { number: "NC2026/7", externalId: "700", invoiceNumber: "FT2026/269", reason: "Erro nos dados da viatura", issuedAt: "2026-12-23T17:15:00Z", lines: [{ lineId: "l-comp", kind: "peca", quantity: 1, unitPrice: 100, vatRate: 23, articleId: "a-comp" }], total: 123 }),
  ], "o1");
  // Open or closed without invoice: never
  assert.equal(canIssueReplacementInvoice({ status: "aberta", invoiceNumber: null }, []), false);
  assert.equal(canIssueReplacementInvoice({ status: "concluida", invoiceNumber: null }, ncFirst), false);
  // Normal invoiced obra with no credit note: never
  assert.equal(canIssueReplacementInvoice({ status: "faturada", invoiceNumber: "FT2026/269" }, []), false);
  // Invoiced obra whose active invoice was credited: true
  assert.equal(canIssueReplacementInvoice({ status: "faturada", invoiceNumber: "FT2026/269" }, ncFirst), true);
  // After replacement invoice FT2026/270 is issued: false (old NC belongs to FT2026/269)
  assert.equal(canIssueReplacementInvoice({ status: "faturada", invoiceNumber: "FT2026/270" }, ncFirst), false);
  assert.deepEqual(creditNotesForInvoice(ncFirst, "FT2026/270"), []);
  // If FT2026/270 itself is later credited: true again
  const ncSecond = creditNotesFromLogs([
    log("nc1", { number: "NC2026/7", invoiceNumber: "FT2026/269", issuedAt: "2026-12-23T17:15:00Z", lines: [], total: 123 }),
    log("nc2", { number: "NC2026/8", invoiceNumber: "FT2026/270", issuedAt: "2026-12-23T18:00:00Z", lines: [], total: 123 }),
  ], "o1");
  assert.equal(canIssueReplacementInvoice({ status: "faturada", invoiceNumber: "FT2026/270" }, ncSecond), true);
});

test("replacementOrderReference increments once per distinct prior invoice and ignores credit notes and duplicate cache logs", () => {
  const logs = [
    { orderId: "o1", providerId: "moloni", documentNumber: "FT2026/269" },
    { orderId: "o1", providerId: "certificado", documentNumber: "FT2026/269" },
    { orderId: "o1", providerId: CREDIT_NOTE_PROVIDER, documentNumber: "NC2026/7" },
    { orderId: "o2", providerId: "moloni", documentNumber: "FT2026/999" },
  ];
  assert.equal(replacementOrderReference("2026/386", [], "o1", null), "2026/386");
  assert.equal(replacementOrderReference("2026/386", logs, "o1", "FT2026/269"), "2026/386-2");
  assert.equal(
    replacementOrderReference("2026/386", [...logs, { orderId: "o1", providerId: "moloni", documentNumber: "FT2026/270" }], "o1", "FT2026/270"),
    "2026/386-3",
  );
});

test("stockToReapplyOnReplacement keeps final stock exact without double-deduction across edits and re-invoicing", () => {
  const nc = creditNotesFromLogs([
    log("nc1", {
      number: "NC2026/7",
      invoiceNumber: "FT2026/269",
      issuedAt: "2026-12-23T17:15:00Z",
      lines: [
        { lineId: "l-mo", kind: "mao_de_obra", quantity: 6, unitPrice: 45, vatRate: 23, articleId: null },
        { lineId: "l-comp", kind: "peca", quantity: 1, unitPrice: 85.43, vatRate: 23, articleId: "a-comp" },
        { lineId: "l-oleo", kind: "peca", quantity: 5, unitPrice: 12.6, vatRate: 23, articleId: "a-oleo" },
      ],
      total: 681.99,
    }),
  ], "o1");
  const reapply = stockToReapplyOnReplacement(nc);
  assert.deepEqual(reapply, [
    { articleId: "a-comp", quantity: 1 },
    { articleId: "a-oleo", quantity: 5 },
  ]);
  // Scenario: start with 10 of a-comp -> original obra took 1 (9) -> NC returned 1 (10) -> edit qty 1->2 took delta 1 (9) -> replacement deducts reapply 1 (8 = 10 - 2)
  const initialStock = 10;
  const afterOriginal = initialStock - 1;
  const afterCreditNote = afterOriginal + 1;
  const afterEditTo2 = afterCreditNote - (2 - 1);
  const afterReplacement = afterEditTo2 - reapply.find((x) => x.articleId === "a-comp")!.quantity;
  assert.equal(afterReplacement, initialStock - 2);
});
