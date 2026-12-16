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

test("«Terminar» on an obra only stops the clock: the obra stays with the technician, not in «Aguarda verificação»", () => {
  writeAssignments([{ orderId: "a", userId: "t1", position: 0 }]);
  writeLogs([]);
  startWork("t1", "obra", "a");
  finishWork("t1");
  assert.equal(waitingOf("a"), "");
  assert.equal(technicianOf("a"), "t1");
  assert.ok(readLogs().every((item) => item.endedAt));
  // A waiting state set by the manager is left as it is.
  setWaiting("a", "material");
  startWork("t1", "interno", "srv-limpeza");
  finishWork("t1");
  assert.equal(waitingOf("a"), "material");
  assert.deepEqual(readAssignments().map((item) => item.orderId), ["a"]);
});

test("putting a technician again takes the obra out of «Aguarda verificação» and «Teste de estrada»; «Aguarda material» stays", () => {
  writeAssignments([{ orderId: "v", userId: "", position: 0, waiting: "verificacao" }, { orderId: "e", userId: "u-angelo", position: 0, waiting: "estrada" }, { orderId: "m", userId: "", position: 0, waiting: "material" }]);
  assignTechnician("v", "t1");
  assignTechnician("e", "t1");
  assignTechnician("m", "t1");
  assert.equal(waitingOf("v"), "");
  assert.equal(waitingOf("e"), "");
  assert.equal(waitingOf("m"), "material");
  assert.equal(technicianOf("e"), "t1");
});

test("serviços internos: o relógio conta só o dia de hoje (desde a meia-noite de Lisboa), sem alterar os registos", async () => {
  const { personMs } = await import("./workshop-ops");
  const H = 3_600_000;
  // Winter time (UTC+0): now = 15 Dec 2026 10:00 Lisbon.
  const now = Date.parse("2026-12-15T10:00:00Z");
  const logs = [
    // two days ago: 2 h
    { id: "a", userId: "t1", kind: "interno" as const, targetId: "srv", startedAt: "2026-12-13T09:00:00Z", endedAt: "2026-12-13T11:00:00Z" },
    // yesterday: 1 h, latest row carries the previous days
    { id: "b", userId: "t1", kind: "interno" as const, targetId: "srv", startedAt: "2026-12-14T14:00:00Z", endedAt: "2026-12-14T15:00:00Z", carriedMs: 2 * H },
    // today: 30 min
    { id: "c", userId: "t1", kind: "interno" as const, targetId: "srv", startedAt: "2026-12-15T08:00:00Z", endedAt: "2026-12-15T08:30:00Z", carriedMs: 3 * H },
    // another technician and another service today do not count
    { id: "d", userId: "t2", kind: "interno" as const, targetId: "srv", startedAt: "2026-12-15T08:00:00Z", endedAt: "2026-12-15T09:00:00Z" },
    { id: "e", userId: "t1", kind: "interno" as const, targetId: "outro", startedAt: "2026-12-15T08:00:00Z", endedAt: "2026-12-15T09:00:00Z" },
  ];
  writeLogs(logs);
  const before = JSON.stringify(readLogs());
  assert.equal(personMs("t1", "interno", "srv", now), 0.5 * H);
  assert.equal(JSON.stringify(readLogs()), before);
  // nothing today: 00:00:00 even with time on previous days
  assert.equal(personMs("t1", "interno", "srv", Date.parse("2026-12-16T09:00:00Z")), 0);
});

test("serviços internos: um registo a decorrer desde ontem conta só a parte depois da meia-noite; um que atravessa a meia-noite também", async () => {
  const { personMs } = await import("./workshop-ops");
  const H = 3_600_000;
  const now = Date.parse("2026-12-15T01:30:00Z");
  writeLogs([{ id: "r", userId: "t1", kind: "interno", targetId: "srv", startedAt: "2026-12-14T22:00:00Z", endedAt: null, carriedMs: 5 * H }]);
  assert.equal(personMs("t1", "interno", "srv", now), 1.5 * H);
  writeLogs([{ id: "r", userId: "t1", kind: "interno", targetId: "srv", startedAt: "2026-12-14T22:00:00Z", endedAt: "2026-12-15T00:45:00Z", carriedMs: 5 * H }]);
  assert.equal(personMs("t1", "interno", "srv", now), 0.75 * H);
});

test("serviços internos: a meia-noite é a de Lisboa também na hora de verão (UTC+1)", async () => {
  const { lisbonDayStart, personMs } = await import("./workshop-ops");
  const H = 3_600_000;
  assert.equal(new Date(lisbonDayStart(Date.parse("2026-07-15T10:00:00Z"))).toISOString(), "2026-07-14T23:00:00.000Z");
  assert.equal(new Date(lisbonDayStart(Date.parse("2026-12-15T10:00:00Z"))).toISOString(), "2026-12-15T00:00:00.000Z");
  // 00:30 Lisbon on 15 Jul = 14 Jul 23:30 UTC: counts as today
  const now = Date.parse("2026-07-15T08:00:00Z");
  writeLogs([
    { id: "s1", userId: "t1", kind: "interno", targetId: "srv", startedAt: "2026-07-14T22:30:00Z", endedAt: "2026-07-14T22:50:00Z" }, // 23:30–23:50 Lisbon, yesterday
    { id: "s2", userId: "t1", kind: "interno", targetId: "srv", startedAt: "2026-07-14T23:30:00Z", endedAt: "2026-07-14T23:50:00Z" }, // 00:30–00:50 Lisbon, today
  ]);
  assert.equal(personMs("t1", "interno", "srv", now), 20 * 60_000);
  // DST change days: 29 Mar 2026 (clocks forward) and 25 Oct 2026 (clocks back)
  assert.equal(new Date(lisbonDayStart(Date.parse("2026-03-29T12:00:00Z"))).toISOString(), "2026-03-29T00:00:00.000Z"); // 00:00 ainda em hora de inverno
  assert.equal(new Date(lisbonDayStart(Date.parse("2026-10-25T12:00:00Z"))).toISOString(), "2026-10-24T23:00:00.000Z"); // 00:00 ainda em hora de verão
  assert.equal(new Date(lisbonDayStart(Date.parse("2026-10-25T23:30:00Z"))).toISOString(), "2026-10-24T23:00:00.000Z"); // 23:30 de 25 out, já em hora de inverno
  assert.equal(H > 0, true);
});

test("obras: o relógio da pessoa continua a somar os dias anteriores", async () => {
  const { personMs } = await import("./workshop-ops");
  const H = 3_600_000;
  const now = Date.parse("2026-12-15T10:00:00Z");
  writeLogs([
    { id: "o1", userId: "t1", kind: "obra", targetId: "obra", startedAt: "2026-12-13T09:00:00Z", endedAt: "2026-12-13T11:00:00Z" },
    { id: "o2", userId: "t1", kind: "obra", targetId: "obra", startedAt: "2026-12-15T09:00:00Z", endedAt: null, carriedMs: 2 * H },
  ]);
  assert.equal(personMs("t1", "obra", "obra", now), 3 * H);
});
