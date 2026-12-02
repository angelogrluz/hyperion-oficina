import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  endOpenWork,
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
