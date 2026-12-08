import assert from "node:assert/strict";
import test from "node:test";
import { paceClass } from "@/lib/pace";

const H = 3_600_000;

test("pace colour: same thresholds as Modo oficina", () => {
  assert.equal(paceClass(1 * H, null), "");
  assert.equal(paceClass(1 * H, 0), "");
  assert.equal(paceClass(1 * H, 2), "text-[#1f9d55]");
  assert.equal(paceClass(1.8 * H, 2), "text-[#b8860b]");
  assert.equal(paceClass(2 * H, 2), "text-[#d64545]");
  assert.equal(paceClass(3 * H, 2), "text-[#d64545]");
});
