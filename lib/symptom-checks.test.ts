import assert from "node:assert/strict";
import { test } from "node:test";
import { toggleSymptomDone } from "./symptom-checks";

// Fictional data only.
const items = [
  { id: "r1", text: "Barulho ao travar", done: false },
  { id: "r2", text: "Rever ar condicionado", done: true },
  { id: "r3", text: "Luz do motor acesa", done: false },
];

test("o técnico marca um requisito como feito, sem mexer nos outros", () => {
  const next = toggleSymptomDone(items, "r1");
  assert.deepEqual(next.map((item) => item.done), [true, true, false]);
  assert.deepEqual(next.map((item) => item.text), items.map((item) => item.text));
  assert.equal(items[0].done, false);
});

test("o técnico pode desmarcar; nada é acrescentado, editado ou apagado", () => {
  const next = toggleSymptomDone(items, "r2");
  assert.equal(next.length, items.length);
  assert.deepEqual(next.map((item) => item.id), ["r1", "r2", "r3"]);
  assert.equal(next[1].done, false);
  assert.deepEqual(toggleSymptomDone(next, "r2"), items);
});

test("um requisito que já não existe não altera a lista", () => {
  assert.deepEqual(toggleSymptomDone(items, "apagado"), items);
});
