import assert from "node:assert/strict";
import test from "node:test";
import { deepEqual, mergeSettings } from "./settings-merge";

const punch = (id: string, userId: string, inAt: string, outAt: string | null = null) => ({ id, userId, inAt, outAt });
const log = (id: string, userId: string, startedAt: string, endedAt: string | null = null) => ({ id, userId, kind: "interno", targetId: "srv-limpeza", startedAt, endedAt });

test("a stale device does not wipe a picagem made on another device", () => {
  const base = { punches: [punch("p1", "u1", "2026-12-14T08:00:00Z", "2026-12-14T12:00:00Z")], workLogs: [] };
  // tablet: Angelo starts an internal service
  const remote = { ...base, workLogs: [log("w1", "u2", "2026-12-14T14:00:00Z")] };
  // computer: stale, changed something unrelated (a price)
  const local = { ...base, prices: { hourly: 45 } };
  const merged = mergeSettings(base, local, remote);
  assert.deepEqual(merged.workLogs, [log("w1", "u2", "2026-12-14T14:00:00Z")]);
  assert.deepEqual(merged.prices, { hourly: 45 });
  assert.deepEqual(merged.punches, base.punches);
});

test("new rows on both sides are both kept, in the server order first", () => {
  const base = { punches: [] as unknown[] };
  const merged = mergeSettings(base, { punches: [punch("a", "u1", "t1")] }, { punches: [punch("b", "u2", "t2")] });
  assert.deepEqual((merged.punches as Array<{ id: string }>).map((item) => item.id), ["b", "a"]);
});

test("a row closed on the server is not reopened by a stale copy; an edit made here wins on conflict", () => {
  const open = log("w1", "u1", "t1");
  const closed = log("w1", "u1", "t1", "t2");
  const base = { workLogs: [open] };
  assert.deepEqual(mergeSettings(base, { workLogs: [open] }, { workLogs: [closed] }).workLogs, [closed]);
  const mine = log("w1", "u1", "t1", "t3");
  assert.deepEqual(mergeSettings(base, { workLogs: [mine] }, { workLogs: [closed] }).workLogs, [mine]);
});

test("deletions: removed here stays removed, removed there goes away, unless edited on the other side", () => {
  const a = punch("a", "u1", "t1", "t2");
  const b = punch("b", "u1", "t3", "t4");
  const base = { punches: [a, b] };
  assert.deepEqual(mergeSettings(base, { punches: [a] }, { punches: [a, b] }).punches, [a]);
  assert.deepEqual(mergeSettings(base, { punches: [a, b] }, { punches: [a] }).punches, [a]);
  const editedThere = { ...b, outAt: "t9" };
  assert.deepEqual(mergeSettings(base, { punches: [a] }, { punches: [a, editedThere] }).punches, [a, editedThere]);
  const editedHere = { ...b, outAt: "t8" };
  assert.deepEqual(mergeSettings(base, { punches: [a, editedHere] }, { punches: [a] }).punches, [a, editedHere]);
});

test("technician assignments are matched by obra", () => {
  const base = { assignments: [{ orderId: "o1", userId: "u1", position: 0 }] };
  const remote = { assignments: [{ orderId: "o1", userId: "u1", position: 0 }, { orderId: "o2", userId: "u2", position: 0 }] };
  const local = { assignments: [{ orderId: "o1", userId: "u3", position: 0 }] };
  const merged = mergeSettings(base, local, remote);
  assert.deepEqual(merged.assignments, [{ orderId: "o1", userId: "u3", position: 0 }, { orderId: "o2", userId: "u2", position: 0 }]);
});

test("plain objects merge key by key (settings maps), scalars fall to the side that changed", () => {
  const base = { symptoms: { o1: "x" }, company: { tradeName: "A", phone: "1" }, ecolub: "0,1" };
  const remote = { symptoms: { o1: "x", o2: "y" }, company: { tradeName: "A", phone: "2" }, ecolub: "0,1" };
  const local = { symptoms: { o1: "x", o3: "z" }, company: { tradeName: "B", phone: "1" }, ecolub: "0,2" };
  const merged = mergeSettings(base, local, remote);
  assert.deepEqual(merged.symptoms, { o1: "x", o2: "y", o3: "z" });
  assert.deepEqual(merged.company, { tradeName: "B", phone: "2" });
  assert.equal(merged.ecolub, "0,2");
});

test("no base (first sync): rows from both sides are kept", () => {
  const merged = mergeSettings(null, { punches: [punch("a", "u1", "t1")] }, { punches: [punch("b", "u2", "t2")] });
  assert.equal((merged.punches as unknown[]).length, 2);
});

test("deepEqual", () => {
  assert.equal(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
  assert.equal(deepEqual({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(deepEqual([1], [1, 2]), false);
});
