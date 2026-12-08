import assert from "node:assert/strict";
import test from "node:test";
import { groupSearchHits, scoreDocumentNumber, searchWorkshop, type SearchCatalog } from "@/lib/global-search";

const catalog = {
  clients: [
    { id: "c1", name: "Maria Lopes", nif: "123456789", phone: "912 345 678" },
    { id: "c2", name: "João Silva", nif: "515383147", phone: "" },
  ],
  vehicles: [
    { id: "v1", clientId: "c1", plate: "86-XQ-46", brand: "Peugeot", model: "208" },
    { id: "v2", clientId: "c2", plate: "AB-19-CK", brand: "VW", model: "Golf" },
  ],
  orders: [
    { id: "o12", number: "OR-2026-0012", invoiceNumber: "FT2026/12", problem: "Revisão", clientId: "c1", vehicleId: "v1" },
    { id: "o13", number: "OR-2026-0013", invoiceNumber: "Teste FT2026/13", problem: "Travões", clientId: "c2", vehicleId: "v2" },
    { id: "o57", number: "2026/57", invoiceNumber: null, problem: "Diagnóstico", clientId: "c1", vehicleId: "v1", quoteId: "q1" },
  ],
  quotes: [{ id: "q1", number: "ORC-2026-0001", problem: "Diagnóstico", clientId: "c1", vehicleId: "v1" }],
};

test("scores invoice numbers, prefixes and trailing digits", () => {
  assert.equal(scoreDocumentNumber("FT2026/12", "FT2026/12"), 100);
  assert.ok(scoreDocumentNumber("FT2026/12", "ft2026/12") >= 95);
  assert.ok(scoreDocumentNumber("FT2026/12", "2026/12") >= 80);
  assert.ok(scoreDocumentNumber("FT2026/12", "12") >= 80);
  assert.ok(scoreDocumentNumber("Teste FT2026/13", "FT2026/13") >= 90);
  assert.ok(scoreDocumentNumber("FT2026/12", "FT2026") >= 70);
  assert.equal(scoreDocumentNumber("FT2026/12", ""), 0);
});

test("searching an invoice number finds the invoice and can open it", () => {
  const by12 = searchWorkshop(catalog, "FT2026/12");
  const invoice = by12.find((hit) => hit.group === "faturas" && hit.title === "FT2026/12");
  assert.ok(invoice);
  assert.equal(invoice?.href, "/ordens/o12/fatura");
  const justNumber = searchWorkshop(catalog, "12");
  assert.ok(justNumber.some((hit) => hit.title === "FT2026/12"));
  assert.ok(justNumber.some((hit) => hit.group === "obras" && hit.title === "OR-2026-0012"));
  const partial = searchWorkshop(catalog, "FT2026/1");
  assert.ok(partial.some((hit) => hit.title === "FT2026/12"));
  assert.ok(partial.some((hit) => hit.title === "Teste FT2026/13"));
});

test("searching an obra number or a plate is grouped and opens the record", () => {
  const obra = searchWorkshop(catalog, "2026/57");
  const hit = obra.find((item) => item.group === "obras" && item.title === "2026/57");
  assert.ok(hit);
  assert.equal(hit?.href, "/ordens/o57");
  const plate = searchWorkshop(catalog, "86xq46");
  assert.ok(plate.some((item) => item.group === "viaturas" && item.title === "86-XQ-46"));
  assert.ok(plate.some((item) => item.group === "clientes" && item.id === "c1"));
  const groups = groupSearchHits(plate).map((item) => item.group);
  assert.ok(groups.includes("clientes"));
  assert.ok(groups.includes("viaturas"));
});

test("empty search returns nothing, and any text is not only clients", () => {
  assert.deepEqual(searchWorkshop(catalog, "  "), []);
  const hits = searchWorkshop(catalog, "FT2026/12");
  assert.ok(hits.some((hit) => hit.group === "faturas"));
  assert.ok(!hits.every((hit) => hit.group === "clientes"));
});

test("an exact credit-note number is not drowned by look-alikes with the same digits", () => {
  const catalog: SearchCatalog = {
    clients: [],
    vehicles: [],
    orders: [
      { id: "o25", number: "2026/25", invoiceNumber: "FT2026/25", clientId: null, vehicleId: null },
      { id: "o358", number: "2026/358", invoiceNumber: "FT2026/4", clientId: null, vehicleId: null },
    ],
    creditNotes: [{ id: "n1", orderId: "o358", number: "Teste NCM2026/25", invoiceNumber: "FT2026/4" }],
  };
  const hits = searchWorkshop(catalog, "NCM2026/25");
  assert.deepEqual(hits.map((hit) => hit.title), ["Teste NCM2026/25"]);
  assert.deepEqual(searchWorkshop(catalog, "2026/25").map((hit) => hit.group).sort(), ["faturas", "faturas", "obras"].sort());
});
