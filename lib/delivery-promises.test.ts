import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DELIVERY_PROMISES_KEY,
  DRAFT_DELIVERY_ID,
  deliveryPromiseLabel,
  keepLocalDraftPromise,
  moveDraftPromise,
  readPromisesIn,
  setPromiseIn,
  startNewSheetPromises,
  withoutDraftPromise,
} from "./delivery-promises";
import { mergeSettings } from "./settings-merge";

// Fictional data only.
const revisao = [{ id: "a1", text: "Revisão dos 15 000 km", done: true }];
const store = { "obra-1": revisao, "obra-2": [] };

test("gravar a previsão de uma obra não mexe nos requisitos nem noutras obras", () => {
  const next = setPromiseIn(store, "obra-1", "18/12/2026 17:30");
  assert.deepEqual(next["obra-1"], revisao);
  assert.deepEqual(next["obra-2"], []);
  assert.deepEqual(readPromisesIn(next), { "obra-1": "18/12/2026 17:30" });
  const two = setPromiseIn(next, "obra-2", "sexta à tarde");
  assert.deepEqual(readPromisesIn(two), { "obra-1": "18/12/2026 17:30", "obra-2": "sexta à tarde" });
  const cleared = setPromiseIn(two, "obra-1", "");
  assert.deepEqual(readPromisesIn(cleared), { "obra-2": "sexta à tarde" });
  assert.deepEqual(cleared["obra-1"], revisao);
  assert.equal(DELIVERY_PROMISES_KEY in store, false);
});

test("alterar os requisitos de uma obra mantém as previsões (cópia do mapa)", () => {
  const withPromise = setPromiseIn(store, "obra-1", "18/12/2026 17:30");
  const symptomsEdited = { ...withPromise, "obra-1": [] };
  assert.equal(readPromisesIn(symptomsEdited)["obra-1"], "18/12/2026 17:30");
});

test("rascunho: folha nova começa limpa e a previsão passa para a obra criada", () => {
  const drafted = setPromiseIn(store, DRAFT_DELIVERY_ID, "19/12/2026 12:00");
  assert.deepEqual(readPromisesIn(startNewSheetPromises(drafted)), {});
  const moved = moveDraftPromise(drafted, "obra-9");
  assert.deepEqual(readPromisesIn(moved), { "obra-9": "19/12/2026 12:00" });
  assert.deepEqual(moved["obra-1"], revisao);
});

test("o rascunho não vai para o servidor e mantém-se neste dispositivo", () => {
  const local = setPromiseIn(setPromiseIn(store, "obra-1", "18/12/2026 17:30"), DRAFT_DELIVERY_ID, "rascunho local");
  assert.deepEqual(readPromisesIn(withoutDraftPromise(local)), { "obra-1": "18/12/2026 17:30" });
  const server = setPromiseIn(store, "obra-2", "20/12/2026 09:00");
  assert.deepEqual(readPromisesIn(keepLocalDraftPromise(server, local)), { "obra-2": "20/12/2026 09:00", [DRAFT_DELIVERY_ID]: "rascunho local" });
});

test("sincronização: previsões de obras diferentes feitas em dispositivos diferentes juntam-se", () => {
  const base = { symptoms: setPromiseIn(store, "obra-1", "18/12/2026 17:30") };
  const local = { symptoms: setPromiseIn(base.symptoms, "obra-2", "19/12/2026 10:00") };
  const remote = { symptoms: setPromiseIn(base.symptoms, "obra-3", "21/12/2026 16:00") };
  const merged = mergeSettings(base, local, remote) as { symptoms: Record<string, unknown> };
  assert.deepEqual(readPromisesIn(merged.symptoms), { "obra-1": "18/12/2026 17:30", "obra-2": "19/12/2026 10:00", "obra-3": "21/12/2026 16:00" });
  assert.deepEqual(merged.symptoms["obra-1"], revisao);
});

test("formato igual ao da folha de serviços", () => {
  assert.equal(deliveryPromiseLabel("18/12/2026 17:30"), "18/12/2026 às 17h30m");
  assert.equal(deliveryPromiseLabel(" sexta à tarde "), "sexta à tarde");
});
