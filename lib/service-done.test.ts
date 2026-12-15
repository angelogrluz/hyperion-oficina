import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { markServiceDone } from "./service-done";
import { readLogs, startWork, waitingOf, writeAssignments, writeLogs } from "./workshop-ops";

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

test("«Serviço terminado» stops this technician's open clock on that obra and sends it to «Aguarda verificação»", () => {
  startWork("tec-1", "obra", "obra-a");
  const result = markServiceDone("tec-1", "obra-a", "2026-12-14T10:00:00.000Z");
  assert.equal(result.stopped, true);
  const log = readLogs().find((item) => item.userId === "tec-1")!;
  assert.equal(log.endedAt, "2026-12-14T10:00:00.000Z");
  assert.equal(waitingOf("obra-a"), "verificacao");
});

test("without an open clock on that obra it only moves the obra to «Aguarda verificação»", () => {
  startWork("tec-1", "obra", "obra-b");
  const result = markServiceDone("tec-1", "obra-a");
  assert.equal(result.stopped, false);
  assert.equal(readLogs().find((item) => item.targetId === "obra-b")!.endedAt, null);
  assert.equal(waitingOf("obra-a"), "verificacao");
});

test("another technician's clock on the same obra is not touched", () => {
  startWork("tec-2", "obra", "obra-a");
  markServiceDone("tec-1", "obra-a");
  assert.equal(readLogs().find((item) => item.userId === "tec-2")!.endedAt, null);
  assert.equal(waitingOf("obra-a"), "verificacao");
});
