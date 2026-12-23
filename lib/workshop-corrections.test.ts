import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { canAuthorizeCredit } from "@/lib/client-credit";
import { vehicleClientForSheet } from "@/lib/consumidor";
import { reconcileEcolubLines } from "@/lib/ecolub-lines";
import { ecolubLitres, isOilArticle, isServiceArticle, optionalNifError } from "@/lib/domain";
import { stockReturns } from "@/lib/credit-notes";
import { stockEntryToKeep, type StockLink } from "@/lib/stock-entry";
import { lineMovesStock } from "@/lib/stock-policy";

const oilLine = {
  key: "oil-1",
  ref: "TOTALINEOLL",
  description: "TOTAL QUARTZ INEO LONG LIFE 5W30 5L",
  quantity: "1",
  unitPrice: "40",
  unitCost: "30",
  discount: "0",
  vatRate: "23",
  note: "",
  kind: "peca",
  articleId: "art-oil",
  stockEntry: null,
};

test("óleos reais (mesmo em família Produto) levam ECOLUB; peças com «óleo» na descrição não", () => {
  assert.equal(isOilArticle({ family: "Produto", ref: "OIL5W30", description: oilLine.description, isOil: false }), true);
  assert.equal(isOilArticle({ family: "Óleo", ref: "OLEO-5W30" }), true);
  assert.equal(isOilArticle({ family: "Lubrificante", ref: "LUB-5W40", description: "ÓLEO MOTOR 5W40 (L)" }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "ATF5L", description: "FLUIDO ATF CVT 5L", isOil: false }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "DIR1L", description: "Óleo Direcção Assistida", isOil: false }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "BUJ-OL", description: "BUJÃO DE ÓLEO", isOil: true }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "FLT-OL", description: "FILTRO DE ÓLEO" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "PST", description: "PASTILHAS DIANTEIRAS" }), false);
  assert.equal(isOilArticle({ family: "Serviço", ref: "MUD-OL", description: "Mudança de óleo" }), false);
  assert.equal(isOilArticle({ family: "Eco Taxa", ref: "ECOLUB", description: "ECOLUB" }), false);
  assert.equal(ecolubLitres({ description: oilLine.description, ref: oilLine.ref, quantity: 1 }), 5);
  assert.equal(ecolubLitres({ description: "ÓLEO MOTOR 5W30 5LT.", ref: "OIL5LT", quantity: 1 }), 5);
  assert.equal(ecolubLitres({ description: "ÓLEO MOTOR 5W30 (L)", ref: "OLEO-5W30", quantity: 4.5 }), 4.5);
});

test("lançar o óleo acrescenta ECOLUB a 0,09 €/L e margem 0; apagar o óleo tira a linha automática", () => {
  const withEco = reconcileEcolubLines([oilLine], {
    rate: 0.09,
    description: "ECO TAXA LUBRIFICANTES",
    articleId: "art-eco",
    isOil: () => true,
    quantityFor: () => "5",
  });
  assert.equal(withEco.length, 2);
  const eco = withEco[1];
  assert.equal(eco.ref, "ECOLUB");
  assert.equal(eco.note, "eco:oil-1");
  assert.equal(eco.quantity, "5");
  assert.equal(eco.unitPrice, "0,09");
  assert.equal(eco.unitCost, "0,09");
  assert.equal(eco.unitPrice, eco.unitCost);
  const gone = reconcileEcolubLines([eco], {
    rate: 0.09,
    description: "ECO TAXA LUBRIFICANTES",
    articleId: "art-eco",
    isOil: () => false,
    quantityFor: () => "5",
  });
  assert.equal(gone.length, 0);
});

test("uma ECOLUB escrita à mão não é duplicada nem apagada", () => {
  const manual = { ...oilLine, key: "eco-manual", ref: "ECOLUB", description: "ECO TAXA LUBRIFICANTES", quantity: "5", note: "", unitPrice: "0,09", unitCost: "0,09" };
  const next = reconcileEcolubLines([oilLine, manual], {
    rate: 0.09,
    description: "ECO TAXA LUBRIFICANTES",
    articleId: null,
    isOil: (line) => line.key === "oil-1",
    quantityFor: () => "5",
  });
  assert.equal(next.length, 2);
  assert.equal(next[1].key, "eco-manual");
  assert.equal(next[1].note, "");
});

test("mão de obra e serviços não mexem no stock, mesmo com a linha gravada como peça", () => {
  assert.equal(isServiceArticle({ family: "Serviço" }), true);
  assert.equal(isServiceArticle({ family: "Mão de obra" }), true);
  assert.equal(isServiceArticle({ family: "Produto" }), false);
  assert.equal(isServiceArticle({ family: "Óleo" }), false);
  assert.equal(lineMovesStock({ kind: "peca", articleId: "a-manut", family: "Serviço", ref: "MANUTENCAO.A" }), false);
  assert.equal(lineMovesStock({ kind: "peca", articleId: "a-emb", family: "Serviço", ref: "SUBS.EMB" }), false);
  assert.equal(lineMovesStock({ kind: "servico", articleId: "a-manut", family: "Serviço" }), false);
  assert.equal(lineMovesStock({ kind: "mao_de_obra", articleId: "a-mo", family: "Produto" }), false);
  assert.equal(lineMovesStock({ kind: "peca", articleId: "a-oil", family: "Produto", ref: "TOTALINEOLL" }), true);
  assert.deepEqual(stockReturns([
    { kind: "peca", articleId: "a-manut", quantity: 1, family: "Serviço", ref: "MANUTENCAO.A" },
    { kind: "peca", articleId: "a-part", quantity: 2, family: "Produto", ref: "FLT" },
  ]), [{ articleId: "a-part", quantity: 2 }]);
});

test("uma entrada de stock confirmada não é apagada por uma gravação da folha que ainda não a traz", () => {
  const link: StockLink = {
    purchaseId: "p1",
    purchaseLineId: "pl1",
    invoiceNumber: "FT TESTE/1",
    supplierId: "s1",
    supplierName: "Fornecedor Teste",
    quantity: 1,
    cost: 10,
    vatRate: 23,
    date: "2026-12-16",
  };
  const purchases = [{ id: "p1", voided: false }];
  const purchaseLines = [{ id: "pl1" }];
  assert.equal(stockEntryToKeep(null, link, purchaseLines, purchases), link);
  assert.equal(stockEntryToKeep(link, null, purchaseLines, purchases), link);
  assert.equal(stockEntryToKeep(null, link, [], purchases), null);
  assert.equal(stockEntryToKeep(null, link, purchaseLines, [{ id: "p1", voided: true }]), null);
});

test("faturar como consumidor final não tira a viatura ao cliente sem contribuinte", () => {
  const owner = "cli-teste";
  const consumidor = { id: "cli-cf", nif: "999999990" };
  assert.equal(vehicleClientForSheet(owner, consumidor), owner);
  assert.equal(vehicleClientForSheet(owner, { id: owner, nif: "" }), owner);
  assert.equal(vehicleClientForSheet(null, { id: "cli-com-nif", nif: "245178396" }), "cli-com-nif");
});

test("cliente sem contribuinte grava; NIF preenchido continua a ser validado; crédito continua fechado", () => {
  assert.equal(optionalNifError(""), null);
  assert.equal(optionalNifError("123"), "NIF inválido.");
  assert.equal(canAuthorizeCredit({ nif: "" }), false);
  assert.equal(canAuthorizeCredit({ nif: "999999990" }), false);
  assert.equal(canAuthorizeCredit({ nif: "245178396" }), true);
  const dialog = readFileSync("components/sheet-dialogs.tsx", "utf8");
  assert.match(dialog, /optionalNifError\(data\.nif\)/);
  assert.match(dialog, /Sem contribuinte podes gravar na mesma/);
  const editor = readFileSync("components/document-editor.tsx", "utf8");
  assert.match(editor, /reconcileEcolubLines/);
  assert.match(editor, /stockEntry: result\.link/);
  assert.match(editor, /flushRef\.current\(\{ silent: true, navigate: false \}\)/);
  const store = readFileSync("browser/src/store.ts", "utf8");
  assert.match(store, /stockEntryToKeep/);
  assert.match(store, /lineMovesStock/);
  assert.match(store, /Serviços e mão de obra não entram no stock/);
  assert.match(store, /vehicleClientForSheet/);
});
