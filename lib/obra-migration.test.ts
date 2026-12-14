import assert from "node:assert/strict";
import test from "node:test";
import { applyExternalInvoice, applyObraMigration, externalInvoiceProblem, type MigLine, type MigOrder, type MigSnapshot, type ObraMigrationPlan } from "./obra-migration";

const NOW = new Date("2026-12-14T16:00:00.000Z");
const T = "2026-12-01T12:00:00.000Z";
const order = (id: string, number: string, extra: Partial<MigOrder> = {}): MigOrder => ({
  id, number, clientId: "c1", vehicleId: "v1", dateIn: "2026-12-01T12:00:00.000Z", dateOut: null, km: 0, problem: "", status: "aberta", approval: "aguarda",
  approvalAt: null, notes: "", invoiceNumber: null, invoiceProvider: null, invoiceIssuedAt: null, invoiceSimulated: false, quoteId: null, createdAt: T, updatedAt: T, ...extra,
});
const line = (id: string, orderId: string, position: number, extra: Partial<MigLine> = {}): MigLine => ({
  id, orderId, quoteId: null, kind: "peca", description: "Peça fictícia", quantity: 1, unitPrice: 10, unitCost: 0, discountPercent: 0, vatRate: 23, internalNote: "", articleId: null, ref: "X", position, stockEntry: null, ...extra,
});
const state = (): MigSnapshot => ({
  clients: [{ id: "c1", name: "Cliente Exemplo", nif: "123456789", phone: "", email: "", address: "", postalCode: "", city: "", notes: "", createdAt: T, updatedAt: T }],
  vehicles: [{ id: "v1", clientId: "c1", plate: "AA-00-AA", brand: "Marca", model: "Modelo", version: "", year: null, vin: "", engine: "", km: 0, fuel: "", createdAt: T, updatedAt: T }],
  orders: [order("o1", "2026/10"), order("o2", "2026/11", { status: "concluida", approval: "aprovado" }), order("o3", "2026/12", { status: "faturada", invoiceNumber: "FT2026/5", invoiceProvider: "importado" })],
  lines: [line("l1", "o1", 0), line("l2", "o2", 0)],
});
const emptyPlan = (): ObraMigrationPlan => ({ kind: "oficinaplan-obras-em-curso", version: 1, preparedAt: T, baseRevision: 1, clients: [], vehicles: [], create: [], addLines: [], setFields: [], markInvoiced: [] });

test("marcar como faturada (externa): só obra fechada e sem fatura, número único, data válida", () => {
  const s = state();
  assert.equal(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "FT2026/9", issuedOn: "2026-12-07" }, NOW), null);
  assert.match(externalInvoiceProblem(s.orders, "o1", { invoiceNumber: "FT2026/9", issuedOn: "2026-12-07" }, NOW)!, /processo fechado/);
  assert.match(externalInvoiceProblem(s.orders, "o3", { invoiceNumber: "FT2026/9", issuedOn: "2026-12-07" }, NOW)!, /já tem fatura/);
  assert.match(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "  ", issuedOn: "2026-12-07" }, NOW)!, /número/);
  assert.match(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "ft2026/5", issuedOn: "2026-12-07" }, NOW)!, /já está na obra 2026\/12/);
  assert.match(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "FT2026/9", issuedOn: "2026-12-20" }, NOW)!, /futuro/);
  assert.match(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "FT2026/9", issuedOn: "2026-11-20" }, NOW)!, /anterior à entrada/);
  assert.match(externalInvoiceProblem(s.orders, "o2", { invoiceNumber: "FT2026/9", issuedOn: "" }, NOW)!, /data/);
  assert.equal(externalInvoiceProblem(s.orders, "o1", { invoiceNumber: "FT2026/9", issuedOn: "2026-12-07" }, NOW, { allowOpen: true }), null);
});

test("marcar como faturada (externa) grava os campos sem emitir nada", () => {
  const o = order("o2", "2026/11", { status: "concluida" });
  applyExternalInvoice(o, { invoiceNumber: " FT2026/9 ", issuedOn: "2026-12-07" }, NOW);
  assert.equal(o.status, "faturada");
  assert.equal(o.invoiceNumber, "FT2026/9");
  assert.equal(o.invoiceProvider, "importado");
  assert.equal(o.invoiceIssuedAt, "2026-12-07T12:00:00.000Z");
  assert.equal(o.invoiceSimulated, false);
  assert.equal(o.dateOut, "2026-12-07T12:00:00.000Z");
  assert.equal(o.updatedAt, NOW.toISOString());
});

test("migração: cria clientes, viaturas e obras, acrescenta linhas, renumera e fecha como faturada", () => {
  const plan = emptyPlan();
  plan.clients.push({ ...state().clients[0], id: "c2", name: "Outro Cliente", nif: "" });
  plan.vehicles.push({ ...state().vehicles[0], id: "v2", clientId: "c2", plate: "BB-11-BB" });
  plan.create.push({ order: order("o9", "2026/40", { clientId: "c2", vehicleId: "v2" }), lines: [line("n1", "o9", 0), line("n2", "o9", 1, { unitPrice: 5 })] });
  plan.addLines.push({ orderId: "o1", expectNumber: "2026/10", lines: [line("n3", "o1", 0)] });
  plan.setFields.push({ orderId: "o1", expectNumber: "2026/10", fields: { number: "2026/36" } });
  plan.markInvoiced.push({ orderId: "o2", expectNumber: "2026/11", invoiceNumber: "FT2026/9", issuedOn: "2026-12-07", note: "Faturada fora da aplicação." });
  plan.setFields.push({ orderId: "o2", expectNumber: "2026/11", fields: { number: "2026/37" } });
  plan.fillVehicles = [{ vehicleId: "v1", expectPlate: "AA-00-AA", fields: { brand: "Outra", vin: "VIN123", year: 2010 } }];
  const before = state();
  const { state: after, report, errors } = applyObraMigration(before, plan, NOW);
  assert.deepEqual(errors, []);
  assert.deepEqual({ ...report, alreadyDone: report.alreadyDone.length }, { clientsAdded: 1, vehiclesAdded: 1, ordersCreated: 1, linesAdded: 3, ordersChanged: 3, ordersInvoiced: 1, vehiclesFilled: 1, alreadyDone: 0 });
  assert.equal(before.orders.length, 3, "o original não muda");
  const v1 = after.vehicles.find((v) => v.id === "v1")!;
  assert.deepEqual([v1.brand, v1.vin, v1.year], ["Marca", "VIN123", 2010], "só preenche campos vazios");
  assert.equal(after.orders.find((o) => o.id === "o1")!.number, "2026/36");
  assert.deepEqual(after.lines.filter((l) => l.orderId === "o1").map((l) => [l.id, l.position]), [["l1", 0], ["n3", 1]]);
  const o2 = after.orders.find((o) => o.id === "o2")!;
  assert.equal(o2.status, "faturada");
  assert.match(o2.notes, /Faturada fora/);
  // segunda vez: nada muda
  const again = applyObraMigration(after, plan, NOW);
  assert.deepEqual(again.errors, []);
  assert.equal(again.report.ordersCreated + again.report.linesAdded + again.report.ordersChanged + again.report.ordersInvoiced + again.report.clientsAdded + again.report.vehiclesAdded + again.report.vehiclesFilled, 0);
  assert.deepEqual(again.state, after);
});

test("migração é tudo ou nada: um erro deixa o estado como estava", () => {
  const plan = emptyPlan();
  plan.create.push({ order: order("o9", "2026/40"), lines: [line("n1", "o9", 0)] });
  plan.markInvoiced.push({ orderId: "o2", expectNumber: "2026/11", invoiceNumber: "FT2026/5", issuedOn: "2026-12-07" });
  const s = state();
  const result = applyObraMigration(s, plan, NOW);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /FT2026\/5 já está na obra 2026\/12/);
  assert.equal(result.state, s);
  assert.equal(result.report.ordersCreated, 0);
});

test("migração recusa números de obra repetidos, viaturas e NIF já existentes e obras faturadas", () => {
  const dup = emptyPlan();
  dup.create.push({ order: order("o9", "2026/11"), lines: [] });
  assert.match(applyObraMigration(state(), dup, NOW).errors.join(), /2026\/11 ficaria repetido/);
  const swap = emptyPlan();
  swap.setFields.push({ orderId: "o1", expectNumber: "2026/10", fields: { number: "2026/11" } }, { orderId: "o2", expectNumber: "2026/11", fields: { number: "2026/10" } });
  assert.deepEqual(applyObraMigration(state(), swap, NOW).errors, []);
  const plate = emptyPlan();
  plate.vehicles.push({ ...state().vehicles[0], id: "v9", plate: "aa00aa" });
  assert.match(applyObraMigration(state(), plate, NOW).errors.join(), /AA00AA|aa00aa/i);
  const nif = emptyPlan();
  nif.clients.push({ ...state().clients[0], id: "c9", name: "Repetido" });
  assert.match(applyObraMigration(state(), nif, NOW).errors.join(), /já existe como Cliente Exemplo/);
  const billed = emptyPlan();
  billed.addLines.push({ orderId: "o3", expectNumber: "2026/12", lines: [line("n1", "o3", 0)] });
  assert.match(applyObraMigration(state(), billed, NOW).errors.join(), /já está faturada/);
  const gone = emptyPlan();
  gone.setFields.push({ orderId: "zz", expectNumber: "2026/99", fields: { approval: "aprovado" } });
  assert.match(applyObraMigration(state(), gone, NOW).errors.join(), /já não existe/);
  const bad = { ...emptyPlan(), kind: "outra" } as unknown as ObraMigrationPlan;
  assert.match(applyObraMigration(state(), bad, NOW).errors.join(), /desconhecido/);
});
