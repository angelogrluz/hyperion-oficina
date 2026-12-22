import { DRAFT_SYMPTOMS_ID } from "@/lib/symptom-drafts";

/**
 * Per-obra invoice observation settings («Dados do veículo» toggle + extra observations text).
 * Stored inside the synced company_settings.symptoms blob under a reserved "__" key,
 * matching the pattern of lib/delivery-promises.ts so it syncs across devices with no extra column.
 */
export const INVOICE_OBSERVATIONS_KEY = "__observacoesFatura";
export const DRAFT_OBSERVATIONS_ID = DRAFT_SYMPTOMS_ID;
const STORE = "hyperion-oficina-sintomas";

export type InvoiceObservationConfig = {
  includeVehicleData: boolean;
  customText: string;
};

export const DEFAULT_INVOICE_OBSERVATIONS: InvoiceObservationConfig = {
  includeVehicleData: true,
  customText: "",
};

type ObservationsMap = Record<string, InvoiceObservationConfig>;
type Store = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanConfig(raw: unknown): InvoiceObservationConfig | null {
  if (!isObject(raw)) return null;
  const includeVehicleData = raw.includeVehicleData !== false;
  const customText = typeof raw.customText === "string" ? raw.customText : "";
  return { includeVehicleData, customText };
}

export function readInvoiceObservationsIn(store: unknown): ObservationsMap {
  if (!isObject(store)) return {};
  const raw = store[INVOICE_OBSERVATIONS_KEY];
  if (!isObject(raw)) return {};
  const out: ObservationsMap = {};
  for (const [key, value] of Object.entries(raw)) {
    const clean = cleanConfig(value);
    if (clean) out[key] = clean;
  }
  return out;
}

export function getInvoiceObservationsIn(store: unknown, documentId: string): InvoiceObservationConfig {
  const map = readInvoiceObservationsIn(store);
  return map[documentId] ?? DEFAULT_INVOICE_OBSERVATIONS;
}

function withObservations(store: Store, map: ObservationsMap): Store {
  const next = { ...store };
  if (Object.keys(map).length) next[INVOICE_OBSERVATIONS_KEY] = map;
  else delete next[INVOICE_OBSERVATIONS_KEY];
  return next;
}

export function setInvoiceObservationsIn(store: Store, documentId: string, config: InvoiceObservationConfig): Store {
  const map = readInvoiceObservationsIn(store);
  const clean: InvoiceObservationConfig = {
    includeVehicleData: config.includeVehicleData !== false,
    customText: config.customText.trim(),
  };
  const current = map[documentId] ?? DEFAULT_INVOICE_OBSERVATIONS;
  if (current.includeVehicleData === clean.includeVehicleData && current.customText === clean.customText) {
    return store;
  }
  const next = { ...map };
  if (clean.includeVehicleData && !clean.customText) {
    delete next[documentId];
  } else {
    next[documentId] = clean;
  }
  return withObservations(store, next);
}

export function startNewSheetObservations(store: Store): Store {
  const map = readInvoiceObservationsIn(store);
  if (!(DRAFT_OBSERVATIONS_ID in map)) return store;
  const next = { ...map };
  delete next[DRAFT_OBSERVATIONS_ID];
  return withObservations(store, next);
}

export function moveDraftObservations(store: Store, to: string): Store {
  const map = readInvoiceObservationsIn(store);
  const draft = map[DRAFT_OBSERVATIONS_ID];
  if (!draft) return store;
  const next = { ...map };
  delete next[DRAFT_OBSERVATIONS_ID];
  if (to !== DRAFT_OBSERVATIONS_ID && !next[to]) next[to] = draft;
  return withObservations(store, next);
}

export function withoutDraftObservations(store: unknown): unknown {
  if (!isObject(store)) return store;
  return startNewSheetObservations(store);
}

export function keepLocalDraftObservations(remote: unknown, local: unknown): unknown {
  const base = withoutDraftObservations(remote);
  if (!isObject(base)) return base;
  const draft = readInvoiceObservationsIn(local)[DRAFT_OBSERVATIONS_ID];
  if (!draft) return base;
  return withObservations(base, { ...readInvoiceObservationsIn(base), [DRAFT_OBSERVATIONS_ID]: draft });
}

export function formatVehicleObservationLine(vehicle?: {
  plate?: string | null;
  brand?: string | null;
  model?: string | null;
  km?: number | null;
} | null): string {
  if (!vehicle) return "";
  const parts: string[] = [];
  const plate = String(vehicle.plate ?? "").trim();
  const brandModel = [String(vehicle.brand ?? "").trim(), String(vehicle.model ?? "").trim()].filter(Boolean).join(" ");
  const km = Number(vehicle.km ?? 0);
  if (plate) parts.push("Matrícula: " + plate);
  if (brandModel) parts.push("Viatura: " + brandModel);
  if (Number.isFinite(km) && km > 0) parts.push("Kms: " + Math.round(km).toLocaleString("pt-PT"));
  return parts.join(" · ");
}

/** Builds the complete notes string sent to the invoicing program. */
export function buildInvoiceNotes(input: {
  includeVehicleData?: boolean;
  vehicle?: { plate?: string | null; brand?: string | null; model?: string | null; km?: number | null } | null;
  customText?: string | null;
  paymentMethod?: string | null;
  isQuote?: boolean;
}): string {
  const lines: string[] = [];
  if (input.includeVehicleData !== false) {
    const vehicleLine = formatVehicleObservationLine(input.vehicle);
    if (vehicleLine) lines.push(vehicleLine);
  }
  const extra = String(input.customText ?? "").trim();
  if (extra) lines.push(extra);
  if (!input.isQuote && input.paymentMethod && String(input.paymentMethod).trim()) {
    lines.push("Modo de pagamento: " + String(input.paymentMethod).trim());
  }
  return lines.join("\n");
}

function readStore(): Store {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(next: Store) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  window.dispatchEvent(new Event("oficinaplan-settings"));
  if (typeof window !== "undefined") void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite()).catch(() => {});
}

export function readInvoiceObservations(documentId: string): InvoiceObservationConfig {
  return getInvoiceObservationsIn(readStore(), documentId || DRAFT_OBSERVATIONS_ID);
}

export function writeInvoiceObservations(documentId: string, config: InvoiceObservationConfig) {
  const next = setInvoiceObservationsIn(readStore(), documentId || DRAFT_OBSERVATIONS_ID, config);
  writeStore(next);
}

export function promoteDraftInvoiceObservations(documentId: string) {
  if (!documentId) return;
  const current = readStore();
  const next = moveDraftObservations(current, documentId);
  if (next !== current) writeStore(next);
}

export function clearDraftInvoiceObservations() {
  const current = readStore();
  const next = startNewSheetObservations(current);
  if (next !== current) writeStore(next);
}

export function subscribeInvoiceObservations(listener: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => listener();
  window.addEventListener("oficinaplan-settings", handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener("oficinaplan-settings", handler);
    window.removeEventListener("storage", handler);
  };
}
