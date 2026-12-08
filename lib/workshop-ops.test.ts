import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  assignTechnician,
  endOpenWork,
  finishWork,
  setWaiting,
  stopWork,
  technicianOf,
  waitingOf,
  punch,
  readAssignments,
  readLogs,
  readPunches,
  reorderAssignments,
  startWork,
  writeAssignments,
  writeLogs,
  writePunches,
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

test("reorderAssignments persists the technician's obra order", () => {
  writeAssignments([
    { orderId: "a", userId: "t1", position: 0 },
    { orderId: "b", userId: "t1", position: 1 },
    { orderId: "c", userId: "t1", position: 2 },
    { orderId: "x", userId: "t2", position: 0 },
  ]);
  reorderAssignments("t1", ["c", "a", "b"]);
  assert.deepEqual(
    readAssignments().filter((item) => item.userId === "t1").sort((a, b) => a.position - b.position).map((item) => item.orderId),
    ["c", "a", "b"],
  );
  assert.deepEqual(
    readAssignments().filter((item) => item.userId === "t2").map((item) => item.orderId),
    ["x"],
  );
});

test("clocking out ends the obra or internal service in progress", () => {
  writePunches([{ id: "p1", userId: "t1", inAt: "2026-12-02T08:00:00.000Z", outAt: null }]);
  writeLogs([]);
  startWork("t1", "obra", "o-1");
  assert.equal(readLogs().filter((item) => !item.endedAt).length, 1);
  punch("t1");
  const punches = readPunches();
  assert.ok(punches[0].outAt);
  const open = readLogs().filter((item) => item.userId === "t1" && !item.endedAt);
  assert.equal(open.length, 0);
  assert.equal(readLogs()[0].targetId, "o-1");
  assert.ok(readLogs()[0].endedAt);
});

test("clocking in does not start or end work", () => {
  writePunches([]);
  writeLogs([]);
  punch("t1");
  assert.equal(readPunches().length, 1);
  assert.equal(readPunches()[0].outAt, null);
  assert.equal(readLogs().length, 0);
});

test("endOpenWork is a no-op when nothing is in progress", () => {
  writeLogs([{ id: "l1", userId: "t1", kind: "interno", targetId: "srv", startedAt: "2026-12-02T09:00:00.000Z", endedAt: "2026-12-02T10:00:00.000Z" }]);
  assert.equal(endOpenWork("t1"), false);
  assert.ok(readLogs()[0].endedAt);
});

test("a waiting state is kept apart from the technician and old rows still read fine", () => {
  writeAssignments([{ orderId: "a", userId: "t1", position: 0 }]);
  assert.equal(waitingOf("a"), "");
  setWaiting("a", "material");
  assert.equal(waitingOf("a"), "material");
  assert.equal(technicianOf("a"), "t1");
  // Changing the technician keeps «Aguarda material»; removing the technician too.
  assignTechnician("a", "t2");
  assert.equal(waitingOf("a"), "material");
  assignTechnician("a", "");
  assert.equal(technicianOf("a"), "");
  assert.equal(waitingOf("a"), "material");
  setWaiting("a", "");
  assert.deepEqual(readAssignments(), []);
});

test("an obra without any row can be put in a waiting state and cleared again", () => {
  writeAssignments([]);
  setWaiting("x", "verificacao");
  assert.deepEqual(readAssignments(), [{ orderId: "x", userId: "", position: 0, waiting: "verificacao" }]);
  setWaiting("x", "");
  assert.deepEqual(readAssignments(), []);
});

test("giving an obra a technician answers «Aguarda técnico»", () => {
  writeAssignments([]);
  setWaiting("x", "tecnico");
  assignTechnician("x", "t1");
  assert.equal(waitingOf("x"), "");
  assert.equal(technicianOf("x"), "t1");
});

test("«Terminar» on an obra sends it to «Aguarda verificação»; an internal service does not", () => {
  writeAssignments([{ orderId: "a", userId: "t1", position: 0 }]);
  writeLogs([]);
  startWork("t1", "obra", "a");
  finishWork("t1");
  assert.equal(waitingOf("a"), "verificacao");
  assert.equal(technicianOf("a"), "t1");
  assert.ok(readLogs().every((item) => item.endedAt));
  // Working on it again takes it out of the waiting state.
  startWork("t1", "obra", "a");
  assert.equal(waitingOf("a"), "");
  stopWork("t1");
  assert.equal(waitingOf("a"), "");
  startWork("t1", "interno", "srv-limpeza");
  finishWork("t1");
  assert.equal(waitingOf("a"), "");
  assert.deepEqual(readAssignments().map((item) => item.orderId), ["a"]);
});
