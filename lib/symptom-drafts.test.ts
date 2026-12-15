import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAFT_SYMPTOMS_ID, keepLocalDraftSymptoms, moveDraftSymptoms, startNewSheetSymptoms, withoutDraftSymptoms, type SymptomMap } from "./symptom-drafts";

// Fictional data only.
const revisao = [
  { id: "a1", text: "Revisão dos 15 000 km", done: true },
  { id: "a2", text: "Verificar luzes", done: false },
];
const travoes = [{ id: "b1", text: "Barulho ao travar", done: false }];

test("uma obra nova começa sem requisitos, mesmo que uma folha anterior os tenha deixado no rascunho", () => {
  const map: SymptomMap = { "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: travoes };
  const next = startNewSheetSymptoms(map);
  assert.equal(DRAFT_SYMPTOMS_ID in next, false);
  assert.deepEqual(next["obra-1"], revisao);
  // the input is not changed
  assert.deepEqual(map[DRAFT_SYMPTOMS_ID], travoes);
});

test("sem nada no rascunho nada muda", () => {
  const map: SymptomMap = { "obra-1": revisao };
  assert.equal(startNewSheetSymptoms(map), map);
  assert.equal(moveDraftSymptoms(map, "obra-2"), map);
});

test("ao criar a obra, os requisitos escritos na folha passam para a obra nova e o rascunho fica vazio", () => {
  const map: SymptomMap = { "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: travoes };
  const next = moveDraftSymptoms(map, "obra-2");
  assert.deepEqual(next["obra-2"], travoes);
  assert.deepEqual(next["obra-1"], revisao);
  assert.equal(DRAFT_SYMPTOMS_ID in next, false);
  // the next new obra starts clean
  assert.deepEqual(startNewSheetSymptoms(next)["obra-2"], travoes);
  assert.equal(startNewSheetSymptoms(next)[DRAFT_SYMPTOMS_ID], undefined);
});

test("um rascunho vazio é apenas limpo", () => {
  const next = moveDraftSymptoms({ "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: [] }, "obra-2");
  assert.deepEqual(Object.keys(next), ["obra-1"]);
});

test("as obras existentes mantêm os seus requisitos", () => {
  const map: SymptomMap = { "obra-1": revisao, "obra-2": travoes, [DRAFT_SYMPTOMS_ID]: [{ id: "c1", text: "Outro", done: false }] };
  const next = withoutDraftSymptoms(map);
  assert.deepEqual(next, { "obra-1": revisao, "obra-2": travoes });
});

test("o rascunho de uma folha não é enviado nem recebido do servidor; o deste dispositivo mantém-se", () => {
  const server: SymptomMap = { "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: travoes };
  const local: SymptomMap = { "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: [{ id: "c1", text: "Só neste ecrã", done: false }] };
  // what is sent / compared: no draft
  assert.deepEqual(keepLocalDraftSymptoms(local, null), { "obra-1": revisao });
  // what is received: the server's stale draft is ignored, the local one stays
  assert.deepEqual(keepLocalDraftSymptoms(server, local), { "obra-1": revisao, [DRAFT_SYMPTOMS_ID]: local[DRAFT_SYMPTOMS_ID] });
  // nothing local: nothing appears
  assert.deepEqual(keepLocalDraftSymptoms(server, {}), { "obra-1": revisao });
  assert.deepEqual(keepLocalDraftSymptoms(null, undefined), {});
});
