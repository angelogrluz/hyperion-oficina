import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultMargin,
  ecolubAmount,
  inheritedPurchaseHeader,
  includesSearch,
  isValidNif,
  isValidPlate,
  lineAmounts,
  nextCost,
  nifCheckDigit,
  normalizePlate,
  platesMatch,
  priceFromMargin,
  latestEntryCost,
  marginFromCost,
  prefillUnitCost,
  salePrice,
  stockDelta,
  sumTotals,
} from "./domain";
import { zonedDateTime } from "./format";

test("matrícula em texto livre", () => {
  assert.equal(normalizePlate("  ab 19 ck  "), "AB 19 CK");
  assert.equal(normalizePlate("12-AB-34"), "12-AB-34");
  assert.equal(normalizePlate("m-123-ab"), "M-123-AB");
  assert.equal(isValidPlate("AB-19-CK"), true);
  assert.equal(isValidPlate("00-AB-00"), true);
  assert.equal(isValidPlate("  "), false);
  assert.equal(platesMatch("AB-19-CK", "ab19ck"), true);
  assert.equal(platesMatch("AB 19 CK", "AB-19-CK"), true);
  assert.equal(includesSearch("Peugeot AB-19-CK", "ab19ck"), true);
});

test("NIF português", () => {
  const nif = nifCheckDigit("24517839");
  assert.equal(nif.length, 9);
  assert.equal(isValidNif(nif), true);
  assert.equal(isValidNif(`${nif.slice(0, 8)}${(Number(nif[8]) + 1) % 10}`), false);
  assert.equal(isValidNif("123"), false);
});

test("PVP, margem e ECOLUB", () => {
  assert.equal(salePrice(10, 40), 14);
  assert.equal(salePrice(22.5, 40), 31.5);
  assert.equal(marginFromCost(22.5, 31.5), 40);
  assert.equal(latestEntryCost([{ date: "2026-01-01", cost: 8 }, { date: "2026-03-01", cost: 10 }]), 10);
  assert.equal(prefillUnitCost({ costPrice: 22.5, lastCost: 10 }), 10);
  assert.equal(prefillUnitCost({ costPrice: 22.5, lastCost: null }), 22.5);
  assert.equal(marginFromCost(6.8, salePrice(6.8, 30)), 30);
  assert.equal(salePrice(6.8, 30), 8.84);
  assert.equal(salePrice(0.09, 0), 0.09);
  assert.equal(defaultMargin({ family: "Óleo" }), 30);
  assert.equal(defaultMargin({ family: "Produto" }), 40);
  assert.equal(defaultMargin({ family: "Eco Taxa", ref: "ECOLUB" }), 0);
  assert.equal(ecolubAmount(5), 0.45);
  assert.equal(ecolubAmount(4.5), 0.41);
});

test("custo médio e impacto no stock", () => {
  assert.equal(nextCost(0, 0, 10, 5), 5);
  assert.equal(nextCost(10, 5, 10, 7), 6);
  assert.equal(stockDelta("Fatura", 3), 3);
  assert.equal(stockDelta("Nota de crédito", 3), -3);
});

test("totais de linha com IVA por linha", () => {
  const line = lineAmounts({ quantity: 2, unitPrice: 10, unitCost: 6, vatRate: 23 });
  assert.deepEqual(line, { base: 20, vat: 4.6, total: 24.6, margin: 8 });
  const sum = sumTotals([
    { quantity: 1, unitPrice: 45, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10, unitCost: 6, vatRate: 23 },
  ]);
  assert.equal(sum.base, 55);
  assert.equal(sum.margin, 49);
  const discounted = lineAmounts({ quantity: 2, unitPrice: 10, unitCost: 6, vatRate: 23, discountPercent: 10 });
  assert.equal(discounted.base, 18);
  assert.equal(discounted.vat, 4.14);
  assert.equal(discounted.total, 22.14);
});

test("a linha nova herda o cabeçalho e nunca a quantidade", () => {
  const next = inheritedPurchaseHeader("2026-11-05", {
    date: "2026-11-01",
    supplierId: "fornecedor-1",
    documentType: "Fatura",
    invoiceNumber: "FT 441",
    paymentMethod: "Numerário",
  });
  assert.equal(next.date, "2026-11-01");
  assert.equal(next.supplierId, "fornecedor-1");
  assert.equal(next.documentType, "Fatura");
  assert.equal(next.invoiceNumber, "FT 441");
  assert.equal(next.paymentMethod, "Numerário");
  assert.equal("quantity" in next, false);
});

test("hora de Lisboa no inverno e no verão", () => {
  const winter = zonedDateTime("2026-11-05", "09:30");
  assert.equal(winter.toISOString(), "2026-11-05T09:30:00.000Z");
  const summer = zonedDateTime("2026-07-15", "09:30");
  assert.equal(summer.toISOString(), "2026-07-15T08:30:00.000Z");
});

test("margem escrita na folha → preço sem arredondar a cêntimos, margem mostrada exata", () => {
  // O arredondamento a cêntimos dava 10,92 % para custo 2,38 e margem 11 % (obra 2026/359).
  assert.equal(marginFromCost(2.38, salePrice(2.38, 11)), 10.92);
  assert.equal(priceFromMargin(2.38, 11), 2.6418);
  assert.equal(marginFromCost(2.38, priceFromMargin(2.38, 11)), 11);
  assert.equal(priceFromMargin(3.12, 11), 3.4632);
  assert.equal(priceFromMargin(35.29, 11), 39.1719);
  // 6 casas no máximo, sem ruído de vírgula flutuante
  assert.equal(priceFromMargin(2.3857, 11), 2.648127);
  assert.equal(priceFromMargin(10, 40), 14);
  assert.equal(priceFromMargin(0, 40), 0);
});

test("ida e volta margem ↔ preço: a margem escrita volta igual (custos e margens com 2 casas)", () => {
  const margins = [0, 5, 10, 11, 12.5, 15, 20, 25, 30, 33.33, 40, 45.5, 50, 60, 75, 100];
  let checked = 0;
  for (let cents = 1; cents <= 20000; cents += 7) {
    const cost = cents / 100;
    for (const margin of margins) {
      const price = priceFromMargin(cost, margin);
      assert.equal(marginFromCost(cost, price), margin, `custo ${cost} margem ${margin} preço ${price}`);
      checked += 1;
    }
  }
  assert.ok(checked > 40000);
});

test("totais continuam a arredondar ao cêntimo com preços de 4–6 casas (custos 2,38 · 3,12 · 35,29 a 11 %)", () => {
  const cases: Array<[number, number, number, number, number]> = [
    // custo, quantidade, base esperada, IVA 23 % esperado, total esperado
    [2.38, 8, 21.13, 4.87, 26.0], // 21,1344 × 1,23 = 25,995 → 26,00 (total da linha arredondado, como a faturação)
    [3.12, 6, 20.78, 4.78, 25.56],
    [35.29, 1, 39.17, 9.01, 48.18],
  ];
  for (const [cost, quantity, base, vat, total] of cases) {
    const unitPrice = priceFromMargin(cost, 11);
    const amounts = lineAmounts({ quantity, unitPrice, unitCost: cost, vatRate: 23, discountPercent: 0 });
    assert.equal(round2Check(amounts.base), base, `base ${cost}`);
    assert.equal(amounts.vat, vat, `iva ${cost}`);
    assert.equal(amounts.total, total, `total ${cost}`);
  }
  const all = sumTotals(cases.map(([cost, quantity]) => ({ quantity, unitPrice: priceFromMargin(cost, 11), unitCost: cost, vatRate: 23, discountPercent: 0 })));
  assert.equal(all.base, 81.08); // Σ das bases de linha já ao cêntimo, como o programa de faturação
  assert.equal(all.vat, 18.66);
  assert.equal(all.total, 99.74);
});

function round2Check(value: number) {
  return Math.round(value * 100) / 100;
}

test("artigo de stock escolhido na folha: preço com margem exata (6 casas), o PVP do stock continua ao cêntimo", () => {
  // Custo 2,38 · margem 11 %: o PVP do stock (salePrice) é 2,64 e mostra 10,92 %; na folha a linha fica com 2,6418 e 11,00 %.
  assert.equal(salePrice(2.38, 11), 2.64);
  assert.equal(marginFromCost(2.38, salePrice(2.38, 11)), 10.92);
  const picked = priceFromMargin(2.38, 11);
  assert.equal(picked, 2.6418);
  assert.equal(marginFromCost(2.38, picked), 11);
  // Totais continuam ao cêntimo: 8 × 2,6418 = 21,1344 → base 21,13; total arredondar(21,1344 × 1,23) = 26,00; IVA 4,87
  const totals = sumTotals([{ quantity: 8, unitPrice: picked, unitCost: 2.38, vatRate: 23, discountPercent: 0 }]);
  assert.equal(totals.base, 21.13);
  assert.equal(totals.vat, 4.87);
  assert.equal(totals.total, 26.0);
});

test("obra com preços de 3 casas: o total arredonda cada linha, como a faturação (2026/376)", () => {
  const totals = sumTotals([
    { quantity: 1, unitPrice: 45, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 8.162, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10.654, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 10.92, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 29.134, unitCost: 0, vatRate: 23 },
    { quantity: 5, unitPrice: 0.09, unitCost: 0, vatRate: 23 },
  ]);
  assert.equal(totals.base, 104.31);
  assert.equal(totals.vat, 23.99);
  assert.equal(totals.total, 128.30);
});

test("obra 2026/377: total da linha = arredondar(base × 1,23), como a faturação (798,53)", () => {
  const totals = sumTotals([
    { quantity: 1, unitPrice: 45, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 14.644, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 55.986, unitCost: 0, vatRate: 23 },
    { quantity: 5, unitPrice: 0.09, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 22.5, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 126, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 49.042, unitCost: 0, vatRate: 23 },
    { quantity: 2, unitPrice: 45, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 122.794, unitCost: 0, vatRate: 23 },
    { quantity: 1, unitPrice: 122.794, unitCost: 0, vatRate: 23 },
  ]);
  assert.equal(totals.base, 649.2);
  assert.equal(totals.vat, 149.33);
  assert.equal(totals.total, 798.53);
  // 22,50 × 1,23 = 27,675 → 27,68 (meio cêntimo para cima, sem ruído de vírgula flutuante)
  assert.equal(lineAmounts({ quantity: 1, unitPrice: 22.5, unitCost: 0, vatRate: 23 }).total, 27.68);
  assert.equal(lineAmounts({ quantity: 1, unitPrice: 55.986, unitCost: 0, vatRate: 23 }).total, 68.86);
});
