import type { SymptomItem } from "@/lib/browser-cache";

/**
 * «Sintomas/Requisitos do Cliente» are stored per obra (key = obra id) in one map.
 * A sheet that is not saved yet (a new obra, a new orçamento) has no id, so what is typed there lives under this
 * key until the sheet is created. It belongs to that open sheet only: it is never shared with the next sheet
 * and never synced to the server or to other devices.
 */
export const DRAFT_SYMPTOMS_ID = "rascunho";

export type SymptomMap = Record<string, SymptomItem[]>;

/** The map without the unsaved-sheet entry. Returns the same object when there is nothing to drop. */
export function withoutDraftSymptoms(map: SymptomMap): SymptomMap {
  if (!(DRAFT_SYMPTOMS_ID in map)) return map;
  const rest = { ...map };
  delete rest[DRAFT_SYMPTOMS_ID];
  return rest;
}

/** A new sheet starts clean: forget whatever an earlier unsaved sheet left behind. */
export function startNewSheetSymptoms(map: SymptomMap): SymptomMap {
  return withoutDraftSymptoms(map);
}

/** The sheet was just created: its requirements move from the draft entry to the new obra's id. */
export function moveDraftSymptoms(map: SymptomMap, to: string): SymptomMap {
  const items = map[DRAFT_SYMPTOMS_ID];
  if (!items) return map;
  const rest = withoutDraftSymptoms(map);
  if (!items.length || to === DRAFT_SYMPTOMS_ID) return rest;
  return { ...rest, [to]: items };
}

/** Settings coming from (or going to) the server: the local unsaved-sheet entry is kept, the server's is ignored. */
export function keepLocalDraftSymptoms(remote: unknown, local: unknown): SymptomMap {
  const base = remote && typeof remote === "object" && !Array.isArray(remote) ? withoutDraftSymptoms(remote as SymptomMap) : {};
  const draft = local && typeof local === "object" && !Array.isArray(local) ? (local as SymptomMap)[DRAFT_SYMPTOMS_ID] : undefined;
  return draft && draft.length ? { ...base, [DRAFT_SYMPTOMS_ID]: draft } : base;
}
