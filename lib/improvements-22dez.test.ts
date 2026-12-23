import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { buildStateDelta, countDeltaChanges, hasStateDeltaChanges, type StateTables } from "./state-delta";
import {
  consumableGroupUnitCost,
  deleteConsumableGroupIn,
  isConsumableGroupEntry,
  isPurchaseStockLink,
  lineStockItems,
  readConsumableGroupsIn,
  toConsumableGroupEntry,
  upsertConsumableGroupIn,
  type ConsumableGroup,
} from "./consumable-groups";
import { stockEntryToKeep } from "./stock-entry";
import {
  buildInvoiceNotes,
  DRAFT_OBSERVATIONS_ID,
  getInvoiceObservationsIn,
  keepLocalDraftObservations,
  moveDraftObservations,
  setInvoiceObservationsIn,
  withoutDraftObservations,
} from "./invoice-observations";
import { isBareWorkshopPath } from "./workshop-slug";
import { inheritedPurchaseHeader, isOilArticle, lineAmounts } from "./domain";

function emptyTables(): StateTables {
  return {
    clients: [],
    vehicles: [],
    articles: [],
    suppliers: [],
    orders: [],
    quotes: [],
    lines: [],
    purchases: [],
    purchaseLines: [],
    appointments: [],
    invoiceLogs: [],
  };
}

test("incremental state delta only includes changed and deleted rows", () => {
  const base = emptyTables();
  base.articles = Array.from({ length: 500 }, (_, i) => ({ id: `a-${i}`, ref: `REF-${i}`, stockQty: 10 }));
  base.orders = [{ id: "o-1", number: "2026/001", status: "aberta" }];
  base.lines = [
    { id: "l-1", orderId: "o-1", description: "Óleo", quantity: 1 },
    { id: "l-2", orderId: "o-1", description: "Filtro", quantity: 1 },
  ];

  const next = structuredClone(base);
  next.articles[42] = { ...next.articles[42], stockQty: 9 };
  next.lines = [
    { id: "l-1", orderId: "o-1", description: "Óleo", quantity: 2 },
    { id: "l-3", orderId: "o-1", description: "Mão de obra", quantity: 1 },
  ];

  const delta = buildStateDelta(base, next);
  assert.equal(hasStateDeltaChanges(delta), true);
  assert.equal(delta.clients, undefined);
  assert.equal(delta.orders, undefined);
  assert.equal(delta.articles?.upsert.length, 1);
  assert.equal(delta.articles?.upsert[0].id, "a-42");
  assert.deepEqual(delta.articles?.delete, []);
  assert.deepEqual(delta.lines?.upsert.map((r) => r.id), ["l-1", "l-3"]);
  assert.deepEqual(delta.lines?.delete, ["l-2"]);
  assert.equal(countDeltaChanges(delta), 4);
});

test("incremental state delta is empty when nothing changed", () => {
  const base = emptyTables();
  base.clients = [{ id: "c-1", name: "Teste" }];
  const delta = buildStateDelta(base, structuredClone(base));
  assert.equal(hasStateDeltaChanges(delta), false);
  assert.equal(countDeltaChanges(delta), 0);
});

test("consumable groups: CRUD, fixed price cost calculation, stock expansion, and invoice single-line preservation", () => {
  const group: ConsumableGroup = {
    id: "cg-1",
    name: "Consumíveis de oficina",
    ref: "CONS",
    fixedPrice: 12.5,
    vatRate: 23,
    items: [
      { articleId: "art-spray", ref: "SPRAY", description: "Spray limpeza travões", quantity: 0.5 },
      { articleId: "art-luvas", ref: "LUVAS", description: "Par de luvas nitrilo", quantity: 2 },
      { articleId: "art-pano", ref: "PANO", description: "Pano oficina", quantity: 1 },
    ],
  };

  let store: Record<string, unknown> = {};
  store = upsertConsumableGroupIn(store, group);
  const groups = readConsumableGroupsIn(store);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].fixedPrice, 12.5);
  assert.equal(groups[0].items.length, 3);

  // Unit cost from stock articles
  const cost = consumableGroupUnitCost(group, [
    { id: "art-spray", costPrice: 4.0 },
    { id: "art-luvas", costPrice: 0.5 },
    { id: "art-pano", costPrice: 0.8 },
  ]);
  assert.equal(cost, 3.8);

  // Stock entry metadata & stock expansion (qty = 2 multiplies all component items)
  const entry = toConsumableGroupEntry(group);
  assert.equal(isConsumableGroupEntry(entry), true);
  assert.equal(isPurchaseStockLink(entry), false);

  const stockItems = lineStockItems({ articleId: null, quantity: 2, stockEntry: entry });
  assert.deepEqual(stockItems, [
    { articleId: "art-spray", quantity: 1 },
    { articleId: "art-luvas", quantity: 4 },
    { articleId: "art-pano", quantity: 2 },
  ]);

  // stockEntryToKeep preserves consumable group across saves
  const kept = stockEntryToKeep(null, entry, [], []);
  assert.equal(isConsumableGroupEntry(kept), true);

  // Invoice rounding uses fixed price of the single group line (not component prices)
  const amounts = lineAmounts({ quantity: 1, unitPrice: group.fixedPrice, unitCost: cost, vatRate: group.vatRate, discountPercent: 0 });
  assert.equal(amounts.base, 12.5);
  assert.equal(amounts.total, 15.38);

  store = deleteConsumableGroupIn(store, "cg-1");
  assert.equal(readConsumableGroupsIn(store).length, 0);
});

test("invoice observations: vehicle data toggle ON/OFF and extra observations", () => {
  const vehicle = { plate: "AA-00-BB", brand: "BMW", model: "320d", km: 145000 };

  const withVehicle = buildInvoiceNotes({
    includeVehicleData: true,
    vehicle,
    customText: "Garantia de 12 meses na intervenção.",
    paymentMethod: "Multibanco",
  });
  assert.match(withVehicle, /Matrícula: AA-00-BB/);
  assert.match(withVehicle, /Viatura: BMW 320d/);
  assert.match(withVehicle, /Kms: 145/);
  assert.match(withVehicle, /Garantia de 12 meses/);
  assert.match(withVehicle, /Modo de pagamento: Multibanco/);

  const withoutVehicle = buildInvoiceNotes({
    includeVehicleData: false,
    vehicle,
    customText: "Entregue ao condutor.",
    paymentMethod: "Transferência",
  });
  assert.doesNotMatch(withoutVehicle, /Matrícula:/);
  assert.doesNotMatch(withoutVehicle, /BMW/);
  assert.match(withoutVehicle, /Entregue ao condutor./);
  assert.match(withoutVehicle, /Modo de pagamento: Transferência/);

  // Draft storage & promotion
  let store: Record<string, unknown> = {};
  store = setInvoiceObservationsIn(store, DRAFT_OBSERVATIONS_ID, { includeVehicleData: false, customText: "Obs rascunho" });
  assert.equal(getInvoiceObservationsIn(store, DRAFT_OBSERVATIONS_ID).includeVehicleData, false);
  const synced = withoutDraftObservations(store);
  assert.equal(getInvoiceObservationsIn(synced, DRAFT_OBSERVATIONS_ID).includeVehicleData, true);
  const kept = keepLocalDraftObservations(synced, store);
  assert.equal(getInvoiceObservationsIn(kept, DRAFT_OBSERVATIONS_ID).customText, "Obs rascunho");
  const promoted = moveDraftObservations(store, "order-99");
  assert.equal(getInvoiceObservationsIn(promoted, "order-99").includeVehicleData, false);
  assert.equal(getInvoiceObservationsIn(promoted, "order-99").customText, "Obs rascunho");
});

test("bare workshop deep-link detection fixes /movimentos redirect", () => {
  assert.equal(isBareWorkshopPath("/movimentos"), true);
  assert.equal(isBareWorkshopPath("/artigos"), true);
  assert.equal(isBareWorkshopPath("/ordens/123"), true);
  assert.equal(isBareWorkshopPath("/hyperion/movimentos"), false);
  assert.equal(isBareWorkshopPath("/entrar"), false);
  assert.equal(isBareWorkshopPath("/admin"), false);
  assert.equal(isBareWorkshopPath("/"), false);
});

test("purchase header inheritance preserves date, supplier and invoice number", () => {
  const next = inheritedPurchaseHeader("2026-12-22", {
    date: "2026-12-18",
    supplierId: "sup-1",
    documentType: "Fatura",
    invoiceNumber: "FT 2026/991",
    paymentMethod: "Transferência",
  });
  assert.equal(next.date, "2026-12-18");
  assert.equal(next.supplierId, "sup-1");
  assert.equal(next.invoiceNumber, "FT 2026/991");
});

test("ECOLUB triggers for real oils (including family Produto) and never for non-oil parts or services", () => {
  assert.equal(isOilArticle({ family: "Produto", ref: "BUJ-14", description: "BUJÃO DE ÓLEO" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "BUJ-14", description: "BUJÃO DE ÓLEO", isOil: true }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "BUJ-C", description: "BUJUÃO DO CARTER DE ÓLEO" }), false);
  assert.equal(isOilArticle({ family: "Peça", ref: "AN-14", description: "ANILHA BUJÃO ÓLEO", isOil: true }), false);
  assert.equal(isOilArticle({ family: "Filtros", ref: "FLT-OL", description: "FILTRO DE ÓLEO", isOil: true }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "BMB-OL", description: "BOMBA DE ÓLEO" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "SNS-OL", description: "SENSOR NÍVEL ÓLEO" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "INT-OL", description: "INTERRUPTOR DE PRESSÃO DE OLEO" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "CRT-OL", description: "CARTER DE ÓLEO DA CAIXA" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "12V5W", description: "LAMPADA 12V5W" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "DOT4", description: "LIQUIDO DE TRAVÕES DOT4" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "ANT-AZ", description: "ANTICONGELANTE AZUL" }), false);
  assert.equal(isOilArticle({ family: "Serviço", ref: "MUD-OL", description: "Mudança de óleo" }), false);
  assert.equal(isOilArticle({ family: "Serviço", ref: "SUB-OL", description: "Subst. Óleo da Caixa Velocidades" }), false);
  assert.equal(isOilArticle({ family: "Eco Taxa", ref: "ECOLUB", description: "ECOLUB" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "M5W30", description: "ÓLEO DE MOTOR 5W30 5L" }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "G75W80", description: "ÓLEO DE TRANSMISSÃO 75W80" }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "ATF-CVT", description: "LIGHT & HEAVY DUTY ATF CVT 5L" }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "DIR-ASS", description: "Óleo Direcção Assistida" }), true);
  assert.equal(isOilArticle({ family: "Produto", ref: "CX-AUT", description: "ÓLEO PARA CAIXA DE VELOCIDADES AUTOMÁTICA" }), true);
  assert.equal(isOilArticle({ family: "Óleo", ref: "5W30", description: "ÓLEO MOTOR 5W30" }), true);
  assert.equal(isOilArticle({ family: "Óleos", ref: "5W40", description: "LUBRIFICANTE 5W40" }), true);
  assert.equal(isOilArticle({ family: "Lubrificante", ref: "LUB1", description: "MARCA EXEMPLO 5L" }), true);
  assert.equal(isOilArticle({ family: "Lubrificantes", ref: "LUB2", description: "MARCA EXEMPLO SYNTH" }), true);
});

test("browser/src/main.tsx imports all runtime helpers it calls", () => {
  const src = readFileSync(new URL("../browser/src/main.tsx", import.meta.url), "utf8");
  for (const sym of ["isBareWorkshopPath", "rememberAfterLoginPath", "isConsumableGroupEntry", "isPurchaseStockLink", "round2"]) {
    assert.match(src, new RegExp(`import [^;]*\\b${sym}\\b`), `Missing import for ${sym} in browser/src/main.tsx`);
  }
});
