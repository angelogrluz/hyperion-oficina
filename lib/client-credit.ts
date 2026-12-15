/**
 * «Crédito autorizado»: which customers may be invoiced with the payment mode «Crédito» (fatura emitida mas por pagar,
 * o valor fica na conta corrente). Off by default: a customer not in the map is not authorized.
 *
 * Stored like the «Promessa de entrega»: one small map (key = client id, value = true) inside the synced «sintomas»
 * settings blob (company_settings.symptoms, jsonb) under the reserved key below. That blob is already saved and
 * merged between devices by the settings sync, so no SQL migration and no new column are needed; every write copies
 * the rest of the blob unchanged. The key starts with «__», so it can never be an obra id.
 * The invoicing edge function reads the same map and refuses «Crédito» for a customer who is not in it.
 */
import { isConsumidorFinal } from "@/lib/consumidor";

export const CREDIT_CLIENTS_KEY = "__creditoAutorizado";

const STORE = "hyperion-oficina-sintomas";

export type CreditClients = Record<string, true>;
type Store = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readCreditClientsIn(store: unknown): CreditClients {
  if (!isObject(store)) return {};
  const raw = store[CREDIT_CLIENTS_KEY];
  if (!isObject(raw)) return {};
  const out: CreditClients = {};
  for (const [key, value] of Object.entries(raw)) if (key && value === true) out[key] = true;
  return out;
}

/** Only an explicit `true` authorizes; anything else (missing, false, text) is off. */
export function isCreditAuthorizedIn(store: unknown, clientId: string | null | undefined) {
  if (!clientId) return false;
  return readCreditClientsIn(store)[clientId] === true;
}

/** Store with one customer's authorization turned on or off. Returns the same object when nothing changes. */
export function setCreditAuthorizedIn(store: Store, clientId: string, on: boolean): Store {
  if (!clientId) return store;
  const current = readCreditClientsIn(store);
  if (Boolean(current[clientId]) === on) return store;
  const nextMap: CreditClients = { ...current };
  if (on) nextMap[clientId] = true;
  else delete nextMap[clientId];
  const next = { ...store };
  if (Object.keys(nextMap).length) next[CREDIT_CLIENTS_KEY] = nextMap;
  else delete next[CREDIT_CLIENTS_KEY];
  return next;
}

/** «Consumidor final» (no NIF) can never be authorized: an unpaid invoice needs an identified customer. */
export function canAuthorizeCredit(client: { nif?: string | null } | null | undefined) {
  if (!client || isConsumidorFinal(client)) return false;
  const nif = String(client.nif ?? "").replace(/\s/g, "");
  return nif !== "" && nif !== "999999990";
}

/** «Crédito» is offered in «Faturar» only for an identified customer that is authorized. */
export function creditOfferedFor(store: unknown, client: { id: string; nif?: string | null } | null | undefined) {
  return Boolean(client) && canAuthorizeCredit(client) && isCreditAuthorizedIn(store, client!.id);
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

export function readCreditStore(): Store {
  return readStore();
}

export function isClientCreditAuthorized(clientId: string | null | undefined) {
  return isCreditAuthorizedIn(readStore(), clientId);
}

export function setClientCreditAuthorized(clientId: string, on: boolean) {
  const store = readStore();
  const next = setCreditAuthorizedIn(store, clientId, on);
  if (next === store || typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  for (const listener of listeners) listener();
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite());
}

/** Text snapshot for useSyncExternalStore (stable between renders while nothing changes). */
export function creditClientsSnapshot() {
  return JSON.stringify(readCreditClientsIn(readStore()));
}

export function subscribeCreditClients(listener: () => void) {
  listeners.add(listener);
  // Changes made on another device arrive through the settings sync, which announces «oficinaplan-settings».
  const onRemote = () => listener();
  if (typeof window !== "undefined") window.addEventListener("oficinaplan-settings", onRemote);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("oficinaplan-settings", onRemote);
  };
}
