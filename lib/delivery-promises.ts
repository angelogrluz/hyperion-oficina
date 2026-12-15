import { DRAFT_SYMPTOMS_ID } from "@/lib/symptom-drafts";

/**
 * «Promessa de entrega» (previsão de entrega) of each obra.
 *
 * Before, the field in the obra header was only local screen state: it was lost when the print page opened,
 * on reload and on other devices.
 *
 * It is now kept per obra (key = obra id) in one small map, stored inside the synced «sintomas» settings blob
 * (company_settings.symptoms, a jsonb object keyed by obra id) under the reserved key below. That blob is
 * already saved and merged between devices by the existing settings sync, so no SQL migration and no new
 * column are needed, and no other data is replaced: every write copies the rest of the blob unchanged.
 * The reserved key starts with «__», so it can never be an obra id.
 *
 * A sheet not created yet keeps its value under the draft key (same as the requirements draft); it stays on
 * this device, is not synced, and moves to the obra when the obra is created.
 */
export const DELIVERY_PROMISES_KEY = "__previsoesEntrega";
export const DRAFT_DELIVERY_ID = DRAFT_SYMPTOMS_ID;

const STORE = "hyperion-oficina-sintomas";

export type DeliveryPromises = Record<string, string>;
type Store = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readPromisesIn(store: unknown): DeliveryPromises {
  if (!isObject(store)) return {};
  const raw = store[DELIVERY_PROMISES_KEY];
  if (!isObject(raw)) return {};
  const out: DeliveryPromises = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") out[key] = value;
  return out;
}

function withPromises(store: Store, promises: DeliveryPromises): Store {
  const next = { ...store };
  if (Object.keys(promises).length) next[DELIVERY_PROMISES_KEY] = promises;
  else delete next[DELIVERY_PROMISES_KEY];
  return next;
}

/** Store with one obra's promise set (or removed when empty). Returns the same object when nothing changes. */
export function setPromiseIn(store: Store, documentId: string, value: string): Store {
  const promises = readPromisesIn(store);
  if ((promises[documentId] ?? "") === value) return store;
  const next = { ...promises };
  if (value.trim()) next[documentId] = value;
  else delete next[documentId];
  return withPromises(store, next);
}

/** A new sheet starts clean: forget the promise left by an earlier sheet that was never created. */
export function startNewSheetPromises(store: Store): Store {
  const promises = readPromisesIn(store);
  if (!(DRAFT_DELIVERY_ID in promises)) return store;
  const next = { ...promises };
  delete next[DRAFT_DELIVERY_ID];
  return withPromises(store, next);
}

/** The obra was just created: its promise moves from the draft entry to the new obra's id. */
export function moveDraftPromise(store: Store, to: string): Store {
  const promises = readPromisesIn(store);
  const draft = promises[DRAFT_DELIVERY_ID];
  if (draft === undefined) return store;
  const next = { ...promises };
  delete next[DRAFT_DELIVERY_ID];
  if (draft.trim() && to !== DRAFT_DELIVERY_ID && !next[to]) next[to] = draft;
  return withPromises(store, next);
}

/** Settings going to, or coming from, the server: the draft entry is never on the server. */
export function withoutDraftPromise(store: unknown): unknown {
  if (!isObject(store)) return store;
  return startNewSheetPromises(store);
}

/** Settings applied from the server: keep this device's own draft entry. */
export function keepLocalDraftPromise(remote: unknown, local: unknown): unknown {
  const base = withoutDraftPromise(remote);
  if (!isObject(base)) return base;
  const draft = readPromisesIn(local)[DRAFT_DELIVERY_ID];
  if (!draft || !draft.trim()) return base;
  return withPromises(base, { ...readPromisesIn(base), [DRAFT_DELIVERY_ID]: draft });
}

/** Same wording as the «Folha de serviços (oficina)»: «18/12/2026 17:30» → «18/12/2026 às 17h30m»; free text stays as typed. */
export function deliveryPromiseLabel(value: string) {
  const match = value.trim().match(/^(\d{2}\/\d{2}\/\d{4})\s+(\d{2}):(\d{2})$/);
  if (!match) return value.trim();
  return match[1] + " às " + match[2] + "h" + match[3] + "m";
}

// ---- Browser storage (the synced symptoms blob) ---------------------------------------------------------

const listeners = new Set<() => void>();

function readStore(): Store {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORE);
    const parsed = raw ? JSON.parse(raw) : {};
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function commit(before: Store, next: Store, quiet = false) {
  if (next === before || typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  if (!quiet) for (const listener of listeners) listener();
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite());
}

export function readDeliveryPromise(documentId: string) {
  return readPromisesIn(readStore())[documentId] ?? "";
}

export function writeDeliveryPromise(documentId: string, value: string) {
  const store = readStore();
  commit(store, setPromiseIn(store, documentId, value));
}

export function moveDraftDeliveryPromise(to: string) {
  const store = readStore();
  commit(store, moveDraftPromise(store, to));
}

export function startNewSheetDeliveryPromise() {
  const store = readStore();
  commit(store, startNewSheetPromises(store), true);
}

export function subscribeDeliveryPromises(listener: () => void) {
  listeners.add(listener);
  // Changes made on another device arrive through the settings sync, which announces «oficinaplan-settings».
  const onRemote = () => listener();
  if (typeof window !== "undefined") window.addEventListener("oficinaplan-settings", onRemote);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("oficinaplan-settings", onRemote);
  };
}
