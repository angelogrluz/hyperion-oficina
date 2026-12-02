import assert from "node:assert/strict";
import test from "node:test";
import {
  analysisDay,
  inQuarter,
  quarterRange,
  quarterTotals,
  yearMonthTotals,
} from "@/lib/financial-analysis";

// Posted in Oficina Teste on 2 Dec 2026 (C-TST-001..004). Figures taken from the
// workshop tables the same day: 4 non-voided faturas, 9 lines, no stock-movement filter.
const testePurchases = [
  { id: "c1", date: "2026-12-02T12:00:00+00:00", voided: false, documentType: "Fatura" },
  { id: "c2", date: "2026-12-02T12:00:00+00:00", voided: false, documentType: "Fatura" },
  { id: "c3", date: "2026-12-02T12:00:00+00:00", voided: false, documentType: "Fatura" },
  { id: "c4", date: "2026-12-02T12:00:00+00:00", voided: false, documentType: "Fatura" },
];

const testePurchaseLines = [
  { purchaseId: "c1", quantity: 10, cost: 6.5, vatRate: 23 },
  { purchaseId: "c1", quantity: 8, cost: 8.2, vatRate: 23 },
  { purchaseId: "c1", quantity: 6, cost: 7, vatRate: 23 },
  { purchaseId: "c2", quantity: 20, cost: 6.8, vatRate: 23 },
  { purchaseId: "c2", quantity: 20, cost: 0.09, vatRate: 23 },
  { purchaseId: "c3", quantity: 4, cost: 22, vatRate: 13 },
  { purchaseId: "c3", quantity: 5, cost: 18, vatRate: 23 },
  { purchaseId: "c4", quantity: 10, cost: 7.4, vatRate: 23 },
  { purchaseId: "c4", quantity: 10, cost: 0.09, vatRate: 23 },
];

test("Lisbon calendar day is not shifted by midnight UTC", () => {
  assert.equal(analysisDay("2026-10-01"), "2026-10-01");
  assert.equal(analysisDay("2026-12-02T12:00:00+00:00"), "2026-12-02");
  // Lisbon is UTC+0 or UTC+1, so midnight UTC on 1 Oct is still 1 Oct in Lisbon.
  assert.equal(analysisDay("2026-10-01T00:00:00.000Z"), "2026-10-01");
  const q4 = quarterRange(2026, 4);
  assert.equal(q4.startDay, "2026-10-01");
  assert.equal(q4.endDay, "2027-01-01");
  assert.equal(inQuarter("2026-12-02T12:00:00+00:00", q4.startDay, q4.endDay), true);
  assert.equal(inQuarter("2026-09-30T12:00:00+00:00", q4.startDay, q4.endDay), false);
  assert.equal(inQuarter("2026-10-01", q4.startDay, q4.endDay), true);
});

test("Oficina Teste C-TST-001..004 IVA dedutível in Q4 2026", () => {
  const totals = quarterTotals([], testePurchases, testePurchaseLines, 2026, 4);
  assert.equal(totals.purchaseBase, 563.3);
  assert.equal(totals.purchaseVat, 120.76);
  assert.equal(totals.purchaseTotal, 684.06);
  assert.equal(totals.salesVat, 0);
  assert.equal(totals.due, -120.76);
});

const testeInvoices = [
  { invoiceNumber: "FT-Q4-1", invoiceIssuedAt: "2026-11-18T21:47:23.231+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T21:47:23.231+00:00", lines: [
    { quantity: 0.75, unitPrice: 45, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-2", invoiceIssuedAt: "2026-11-18T21:50:09.76+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T21:50:09.76+00:00", lines: [
    { quantity: 1, unitPrice: 307.7, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 40, discountPercent: 0, vatRate: 23 },
    { quantity: 1.42, unitPrice: 40.08, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-3", invoiceIssuedAt: "2026-11-18T21:54:33.649+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T21:54:33.649+00:00", lines: [
    { quantity: 2, unitPrice: 12.27, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 22.9, discountPercent: 0, vatRate: 23 },
    { quantity: 2, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 30.46, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10.12, discountPercent: 10, vatRate: 23 },
    { quantity: 1, unitPrice: 22.9, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 20.33, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-4", invoiceIssuedAt: "2026-11-18T22:08:18.983+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T22:08:18.983+00:00", lines: [
    { quantity: 2, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 2, unitPrice: 12.265, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 20.33, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10.12, discountPercent: 10, vatRate: 23 },
    { quantity: 1, unitPrice: 22.9, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 30.46, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 22.9, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-5", invoiceIssuedAt: "2026-11-18T22:14:00.743+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T22:14:00.743+00:00", lines: [
    { quantity: 1, unitPrice: 3, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 4.4, discountPercent: 0, vatRate: 23 },
    { quantity: 10, unitPrice: 0, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 15.92, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 0, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 64.29, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 16.77, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-6", invoiceIssuedAt: "2026-11-18T22:28:32.645+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T22:28:32.646+00:00", lines: [
    { quantity: 0.5, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 5, unitPrice: 0.09, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 214.18, discountPercent: 0, vatRate: 23 },
    { quantity: 5, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 73.71, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 9.47, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 11.4, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 15.22, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 202.45, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-7", invoiceIssuedAt: "2026-11-18T22:38:16.175+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T22:38:16.175+00:00", lines: [
    { quantity: 1, unitPrice: 15.22, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 54.19, discountPercent: 0, vatRate: 23 },
    { quantity: 5, unitPrice: 0.09, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 145.1, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 6.57, discountPercent: 0, vatRate: 23 },
    { quantity: 4, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 32.15, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 19.78, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10.8, discountPercent: 0, vatRate: 23 },
    { quantity: 1.59, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 18.05, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 18.29, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1.9, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 36.3, discountPercent: 0, vatRate: 23 },
    { quantity: 2, unitPrice: 15.015, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 19.92, discountPercent: 0, vatRate: 23 },
  ]},
  { invoiceNumber: "FT-Q4-8", invoiceIssuedAt: "2026-11-18T22:52:51.471+00:00", dateOut: "2026-11-18T12:00:00+00:00", updatedAt: "2026-11-18T22:52:51.471+00:00", lines: [
    { quantity: 1, unitPrice: 30.46, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 0.5, unitPrice: 45, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 9.47, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 20, discountPercent: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 15.22, discountPercent: 0, vatRate: 23 },
  ]},
];

test("IVA a pagar = IVA das vendas − IVA das compras, using Oficina Teste Q4 2026 documents", () => {
  // Anonymized lines of the 8 posted invoices and purchases C-TST-001..004,
  // copied from Oficina Teste tables on 2 Dec 2026.
  const totals = quarterTotals(testeInvoices, testePurchases, testePurchaseLines, 2026, 4);
  assert.equal(totals.salesBase, 2869.14);
  assert.equal(totals.salesVat, 659.91);
  assert.equal(totals.purchaseBase, 563.3);
  assert.equal(totals.purchaseVat, 120.76);
  assert.equal(totals.due, 539.15);
  assert.equal(totals.due, totals.salesVat - totals.purchaseVat);
});

test("voided purchases and other quarters are ignored", () => {
  const purchases = [
    ...testePurchases,
    { id: "old", date: "2026-09-15T12:00:00+00:00", voided: false, documentType: "Fatura" },
    { id: "voided", date: "2026-12-02T12:00:00+00:00", voided: true, documentType: "Fatura" },
  ];
  const lines = [
    ...testePurchaseLines,
    { purchaseId: "old", quantity: 1, cost: 1000, vatRate: 23 },
    { purchaseId: "voided", quantity: 1, cost: 1000, vatRate: 23 },
  ];
  const totals = quarterTotals([], purchases, lines, 2026, 4);
  assert.equal(totals.purchaseVat, 120.76);
  const q3 = quarterTotals([], purchases, lines, 2026, 3);
  assert.equal(q3.purchaseVat, 230);
  assert.equal(q3.purchaseBase, 1000);
});

test("purchases that do not move stock still count, credit notes subtract", () => {
  const purchases = [
    { id: "exp", date: "2026-12-01T12:00:00+00:00", voided: false, documentType: "Fatura" },
    { id: "nc", date: "2026-12-01T12:00:00+00:00", voided: false, documentType: "Nota de crédito" },
    { id: "skip", date: "2026-12-01T12:00:00+00:00", voided: false, documentType: "Fatura", countsForVat: false },
  ];
  const lines = [
    { purchaseId: "exp", quantity: 1, cost: 100, vatRate: 23 },
    { purchaseId: "nc", quantity: 1, cost: 20, vatRate: 23 },
    { purchaseId: "skip", quantity: 1, cost: 500, vatRate: 23 },
  ];
  const totals = quarterTotals([], purchases, lines, 2026, 4);
  assert.equal(totals.purchaseBase, 80);
  assert.equal(totals.purchaseVat, 18.4);
});

test("unnumbered obras do not add IVA liquidado", () => {
  const totals = quarterTotals(
    [
      {
        invoiceNumber: null,
        invoiceIssuedAt: "2026-12-01T12:00:00+00:00",
        dateOut: null,
        updatedAt: "2026-12-01T12:00:00+00:00",
        lines: [{ quantity: 1, unitPrice: 100, vatRate: 23 }],
      },
    ],
    [],
    [],
    2026,
    4,
  );
  assert.equal(totals.salesVat, 0);
  assert.equal(totals.due, 0);
});

test("monthly purchase totals include the test purchases in December", () => {
  const months = yearMonthTotals([], testePurchases, testePurchaseLines, 2026);
  assert.equal(months[11].purchaseBase, 563.3);
  assert.equal(months[10].purchaseBase, 0);
});
