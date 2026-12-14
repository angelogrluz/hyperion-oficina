import assert from "node:assert/strict";
import { test } from "node:test";
import { runningTimeClass } from "./running-time";

test("a running time without an estimated time is green", () => {
  assert.equal(runningTimeClass(60_000, null), "text-[#1f9d55]");
  assert.equal(runningTimeClass(60_000, 0), "text-[#1f9d55]");
  assert.equal(runningTimeClass(60_000, undefined), "text-[#1f9d55]");
});

test("with an estimated time the pace colours stay", () => {
  assert.equal(runningTimeClass(1 * 3_600_000, 2), "text-[#1f9d55]");
  assert.equal(runningTimeClass(1.85 * 3_600_000, 2), "text-[#b8860b]");
  assert.equal(runningTimeClass(2 * 3_600_000, 2), "text-[#d64545]");
});
