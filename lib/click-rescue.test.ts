import assert from "node:assert/strict";
import test from "node:test";
import { isStationary, isStrayCover, sameControl, type LayerFacts } from "@/lib/click-rescue";

const cover: LayerFacts = { position: "fixed", pointerEvents: "auto", width: 1440, height: 900, viewportWidth: 1440, viewportHeight: 900, transparent: true, insideDialog: false, hasControls: false };

test("a transparent full-screen layer is released", () => {
  assert.equal(isStrayCover(cover), true);
});

test("dialogs, dim backdrops, small boxes and layers that already ignore the mouse are left alone", () => {
  assert.equal(isStrayCover({ ...cover, insideDialog: true }), false);
  assert.equal(isStrayCover({ ...cover, transparent: false }), false);
  assert.equal(isStrayCover({ ...cover, width: 300 }), false);
  assert.equal(isStrayCover({ ...cover, pointerEvents: "none" }), false);
  assert.equal(isStrayCover({ ...cover, position: "static" }), false);
  assert.equal(isStrayCover({ ...cover, hasControls: true }), false);
});

test("a control re-created while the button was down is recognised", () => {
  const a = { tag: "A", text: " Obras / Serviços ", href: "/teste/ordens", type: "" };
  assert.equal(sameControl(a, { ...a, text: "Obras / Serviços" }), true);
  assert.equal(sameControl(a, { ...a, href: "/teste/clientes" }), false);
  assert.equal(sameControl(a, { ...a, tag: "BUTTON" }), false);
  assert.equal(sameControl(a, { ...a, text: "Nova ordem" }), false);
});

test("only a stationary press and release counts as a click", () => {
  assert.equal(isStationary(100, 100, 102, 101), true);
  assert.equal(isStationary(100, 100, 140, 100), false);
});
