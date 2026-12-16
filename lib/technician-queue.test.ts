import assert from "node:assert/strict";
import { test } from "node:test";
import { estimatedHours, isOpenForTechnician, technicianQueue } from "./technician-queue";
import type { Assignment } from "./workshop-ops";

// Fictional data only.
const tec = "tec-a";
const other = "tec-b";
const orders = [
  { id: "o-aberta", status: "aberta", invoiceNumber: null },
  { id: "o-curso", status: "em_curso", invoiceNumber: null },
  { id: "o-fechada", status: "concluida", invoiceNumber: null },
  { id: "o-externa", status: "faturada", invoiceNumber: "FT0000/1" }, // «Marcar como faturada (externa)»
  { id: "o-historico", status: "faturada", invoiceNumber: "FT0000/2" }, // history import
  { id: "o-normal", status: "faturada", invoiceNumber: "FT0000/3" },
  { id: "o-com-fatura", status: "em_curso", invoiceNumber: "FT0000/4" },
];
const assignments: Assignment[] = [
  { orderId: "o-externa", userId: tec, position: 0 },
  { orderId: "o-curso", userId: tec, position: 2 },
  { orderId: "o-aberta", userId: tec, position: 1 },
  { orderId: "o-fechada", userId: tec, position: 3 },
  { orderId: "o-historico", userId: tec, position: 4 },
  { orderId: "o-normal", userId: tec, position: 5 },
  { orderId: "o-com-fatura", userId: tec, position: 6 },
  { orderId: "o-apagada", userId: tec, position: 7 },
  { orderId: "o-aberta", userId: other, position: 0 },
  { orderId: "o-espera", userId: "", position: 0, waiting: "material" },
];

test("a technician's list shows only open obras, in assignment order", () => {
  assert.deepEqual(technicianQueue(assignments, tec, orders).map((item) => item.orderId), ["o-aberta", "o-curso"]);
});

test("faturada obras stay out however they were invoiced, and concluida follows the home page (out of the technician's list)", () => {
  for (const id of ["o-externa", "o-historico", "o-normal", "o-com-fatura", "o-fechada"]) {
    assert.equal(isOpenForTechnician(orders.find((order) => order.id === id)), false, id);
  }
  assert.equal(isOpenForTechnician({ status: "aberta" }), true);
});

test("no technician chosen, another technician's obras and obras that no longer exist are not listed", () => {
  assert.deepEqual(technicianQueue(assignments, "", orders), []);
  assert.deepEqual(technicianQueue(assignments, other, orders).map((item) => item.orderId), ["o-aberta"]);
  assert.ok(!technicianQueue(assignments, tec, orders).some((item) => item.orderId === "o-apagada"));
});

test("the assignments themselves are not changed", () => {
  const before = JSON.stringify(assignments);
  technicianQueue(assignments, tec, orders);
  assert.equal(JSON.stringify(assignments), before);
});

test("an obra the technician is clocked in on stays in the list even when its status would hide it", () => {
  assert.deepEqual(technicianQueue(assignments, tec, orders, "o-fechada").map((item) => item.orderId), ["o-fechada", "o-aberta", "o-curso"]);
  // running on an obra that is not assigned to this technician: listed first anyway
  const withOther = [...orders, { id: "o-outro-tec", status: "concluida", invoiceNumber: null }];
  const assignedOther: Assignment[] = [...assignments, { orderId: "o-outro-tec", userId: other, position: 1 }];
  assert.deepEqual(technicianQueue(assignedOther, tec, withOther, "o-outro-tec").map((item) => item.orderId), ["o-outro-tec", "o-aberta", "o-curso"]);
  // a running obra that exists but is not assigned anywhere is listed too
  assert.deepEqual(technicianQueue(assignments, tec, withOther, "o-outro-tec").map((item) => item.orderId), ["o-outro-tec", "o-aberta", "o-curso"]);
  // a running obra that no longer exists is not listed; an already listed running obra is not duplicated
  assert.deepEqual(technicianQueue(assignments, tec, orders, "o-apagada").map((item) => item.orderId), ["o-aberta", "o-curso"]);
  assert.deepEqual(technicianQueue(assignments, tec, orders, "o-curso").map((item) => item.orderId), ["o-aberta", "o-curso"]);
  // faturada obras without a running clock stay hidden
  assert.ok(!technicianQueue(assignments, tec, orders, "o-fechada").some((item) => ["o-externa", "o-historico", "o-normal"].includes(item.orderId)));
});

test("«tempo estipulado» counts labour and workshop service lines, not parts or external services", () => {
  const lines = [
    { orderId: "bmw", kind: "servico", quantity: 1 },
    { orderId: "bmw", kind: "peca", quantity: 5 },
    { orderId: "mix", kind: "mao_de_obra", quantity: "2" },
    { orderId: "mix", kind: "servico", quantity: 1.5 },
    { orderId: "mix", kind: "servico_externo", quantity: 3 },
    { orderId: "parts", kind: "peca", quantity: 2 },
  ];
  assert.equal(estimatedHours(lines, "bmw"), 1);
  assert.equal(estimatedHours(lines, "mix"), 3.5);
  assert.equal(estimatedHours(lines, "parts"), null);
});

test("«Aguarda verificação» leaves the technician's list; «Teste de estrada» is listed for the road-test user only", () => {
  const list = [{ id: "v", status: "em_curso" }, { id: "e", status: "em_curso" }, { id: "n", status: "aberta" }];
  const rows = [
    { orderId: "v", userId: "tec-1", position: 0, waiting: "verificacao" as const },
    { orderId: "e", userId: "u-angelo", position: 0, waiting: "estrada" as const },
    { orderId: "n", userId: "tec-1", position: 1 },
  ];
  assert.deepEqual(technicianQueue(rows, "tec-1", list).map((item) => item.orderId), ["n"]);
  assert.deepEqual(technicianQueue(rows, "u-angelo", list).map((item) => item.orderId), ["e"]);
});
