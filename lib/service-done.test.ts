import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { markServiceDone } from "./service-done";
import { readRoadTester, roadTesterIn, withRoadTester, writeRoadTester } from "./road-test";
import { technicianQueue } from "./technician-queue";
import { buildBoard } from "./home-board";
import {
  assignTechnician,
  finishWork,
  readAssignments,
  readLogs,
  startWork,
  technicianOf,
  waitingOf,
  writeAssignments,
} from "./workshop-ops";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem(key: string) { return memory.get(key) ?? null; },
    setItem(key: string, value: string) { memory.set(key, value); },
    removeItem(key: string) { memory.delete(key); },
  },
});

afterEach(() => memory.clear());

const ROAD = "u-angelo";
const orders = [{ id: "obra-a", status: "em_curso" }, { id: "obra-b", status: "aberta" }];
const technicians = [{ id: "tec-1", name: "Técnico Teste" }, { id: ROAD, name: "Angelo Luz" }];
const sectionOf = (orderId: string) => buildBoard(orders, readAssignments(), technicians).find((section) => section.rows.some((row) => row.id === orderId))?.key;
const queueOf = (userId: string) => technicianQueue(readAssignments(), userId, orders).map((item) => item.orderId);

test("«Serviço terminado» stops this technician's clock on that obra and sends it to «Teste de estrada» with the road-test user", () => {
  writeAssignments([{ orderId: "obra-a", userId: "tec-1", position: 0 }]);
  startWork("tec-1", "obra", "obra-a");
  const result = markServiceDone("tec-1", "obra-a", "2026-12-14T10:00:00.000Z", ROAD);
  assert.deepEqual(result, { stopped: true, to: "estrada", assignedTo: ROAD });
  assert.equal(readLogs().find((item) => item.userId === "tec-1")!.endedAt, "2026-12-14T10:00:00.000Z");
  assert.equal(waitingOf("obra-a"), "estrada");
  assert.equal(technicianOf("obra-a"), ROAD);
});

test("without an open clock on that obra it only moves the obra; a clock on another obra keeps running", () => {
  writeAssignments([{ orderId: "obra-a", userId: "tec-1", position: 0 }]);
  startWork("tec-1", "obra", "obra-b");
  const result = markServiceDone("tec-1", "obra-a", undefined, ROAD);
  assert.equal(result.stopped, false);
  assert.equal(readLogs().find((item) => item.targetId === "obra-b")!.endedAt, null);
  assert.equal(waitingOf("obra-a"), "estrada");
});

test("another technician's clock on the same obra is not touched", () => {
  startWork("tec-2", "obra", "obra-a");
  markServiceDone("tec-1", "obra-a", undefined, ROAD);
  assert.equal(readLogs().find((item) => item.userId === "tec-2")!.endedAt, null);
});

test("the road-test user comes from Definições when not given", () => {
  writeAssignments([{ orderId: "obra-a", userId: "tec-1", position: 0 }]);
  writeRoadTester(ROAD);
  assert.equal(markServiceDone("tec-1", "obra-a").assignedTo, ROAD);
  assert.equal(technicianOf("obra-a"), ROAD);
});

test("with no road-test user chosen the obra goes to «Teste de estrada» with nobody", () => {
  writeAssignments([{ orderId: "obra-a", userId: "tec-1", position: 0 }]);
  const result = markServiceDone("tec-1", "obra-a");
  assert.deepEqual(result, { stopped: false, to: "estrada", assignedTo: "" });
  assert.equal(technicianOf("obra-a"), "");
  assert.equal(sectionOf("obra-a"), "teste_estrada");
});

test("the obra goes to the end of the road-test user's list", () => {
  writeAssignments([{ orderId: "obra-b", userId: ROAD, position: 0 }, { orderId: "obra-a", userId: "tec-1", position: 0 }]);
  markServiceDone("tec-1", "obra-a", undefined, ROAD);
  assert.deepEqual(queueOf(ROAD), ["obra-b", "obra-a"]);
});

test("full flow: Terminar keeps it with the technician, Serviço terminado → Teste de estrada → Aguarda verificação", () => {
  writeAssignments([{ orderId: "obra-a", userId: "tec-1", position: 0 }]);
  startWork("tec-1", "obra", "obra-a");
  finishWork("tec-1");
  assert.equal(waitingOf("obra-a"), "");
  assert.equal(technicianOf("obra-a"), "tec-1");
  assert.equal(sectionOf("obra-a"), "tecnico:tec-1");
  assert.deepEqual(queueOf("tec-1"), ["obra-a"]);

  markServiceDone("tec-1", "obra-a", undefined, ROAD);
  assert.equal(sectionOf("obra-a"), "teste_estrada");
  assert.deepEqual(queueOf("tec-1"), []);
  assert.deepEqual(queueOf(ROAD), ["obra-a"]);

  // The road-test person can time the test: starting the clock keeps «Teste de estrada».
  startWork(ROAD, "obra", "obra-a");
  assert.equal(waitingOf("obra-a"), "estrada");
  finishWork(ROAD);
  assert.equal(waitingOf("obra-a"), "estrada");
  assert.deepEqual(queueOf(ROAD), ["obra-a"]);

  const done = markServiceDone(ROAD, "obra-a", undefined, ROAD);
  assert.deepEqual(done, { stopped: false, to: "verificacao", assignedTo: "" });
  assert.equal(waitingOf("obra-a"), "verificacao");
  assert.equal(technicianOf("obra-a"), "");
  assert.equal(sectionOf("obra-a"), "aguarda_verificacao");
  assert.deepEqual(queueOf(ROAD), []);
  assert.deepEqual(queueOf("tec-1"), []);

  // Something to do again: the manager puts the technician again on the obra sheet.
  assignTechnician("obra-a", "tec-1");
  assert.equal(waitingOf("obra-a"), "");
  assert.equal(sectionOf("obra-a"), "tecnico:tec-1");
  assert.deepEqual(queueOf("tec-1"), ["obra-a"]);
});

test("the road-test user doing the repair himself: first Serviço terminado → road test with him, second → verificação", () => {
  writeAssignments([{ orderId: "obra-a", userId: ROAD, position: 0 }]);
  assert.equal(markServiceDone(ROAD, "obra-a", undefined, ROAD).to, "estrada");
  assert.equal(technicianOf("obra-a"), ROAD);
  assert.equal(markServiceDone(ROAD, "obra-a", undefined, ROAD).to, "verificacao");
  assert.equal(technicianOf("obra-a"), "");
});

test("road-test setting lives in the permissions blob under a reserved key and keeps the role matrix", () => {
  const blob = { gestor: { oficina: true }, mecanico: { oficina: true } };
  const next = withRoadTester(blob, ROAD);
  assert.equal(roadTesterIn(next), ROAD);
  assert.deepEqual(next.gestor, blob.gestor);
  assert.deepEqual(withRoadTester(next, ""), blob);
  assert.equal(roadTesterIn(null), "");
  assert.equal(roadTesterIn({ __testeEstrada: 5 }), "");
  memory.set("hyperion-oficina-permissoes", JSON.stringify(blob));
  writeRoadTester(ROAD);
  assert.equal(readRoadTester(), ROAD);
  assert.deepEqual(JSON.parse(memory.get("hyperion-oficina-permissoes")!).mecanico, blob.mecanico);
});
