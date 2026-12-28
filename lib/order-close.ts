/**
 * Motivo de fecho de processo por obra (Obra finalizada, Cancelar obra, Garantia).
 * Guardado em company_settings.symptoms sob a chave reservada "__fechoObras",
 * sincronizado automaticamente com a cloud sem alterações de schema.
 */

export const ORDER_CLOSES_KEY = "__fechoObras";

export type CloseReason = "finalizada" | "cancelada" | "garantia";

export type OrderCloseRecord = {
  reason: CloseReason;
  note?: string;
  closedAt: string;
  stockRestored?: boolean;
};

export const CLOSE_REASONS: Array<{ value: CloseReason; label: string; description: string }> = [
  {
    value: "finalizada",
    label: "Obra finalizada",
    description: "Trabalho concluído; a obra fica fechada e pronta a faturar.",
  },
  {
    value: "cancelada",
    label: "Cancelar obra",
    description: "Anula a obra (por ex. duplicada ou desistência) e repõe o stock descontado.",
  },
  {
    value: "garantia",
    label: "Garantia",
    description: "Encerra a obra em garantia, sem faturação ao cliente.",
  },
];

export const CLOSE_REASON_LABEL: Record<CloseReason, string> = {
  finalizada: "Obra finalizada",
  cancelada: "Obra cancelada",
  garantia: "Garantia",
};

export const CLOSE_REASON_STYLE: Record<CloseReason, string> = {
  finalizada: "bg-[#e1f2e8] text-[#166534] ring-1 ring-[#86efac]",
  cancelada: "bg-[#fee2e2] text-[#991b1b] ring-1 ring-[#fca5a5]",
  garantia: "bg-[#fef3c7] text-[#92400e] ring-1 ring-[#fcd34d]",
};

export function isCloseReason(value: unknown): value is CloseReason {
  return value === "finalizada" || value === "cancelada" || value === "garantia";
}

export function canCancelOrder(input: { invoiced: boolean }) {
  return !input.invoiced;
}

/** Obras encerradas em garantia ou canceladas saem do Painel «Obras em curso». */
export function hidesFromHomeBoard(record: OrderCloseRecord | null | undefined): boolean {
  return record?.reason === "cancelada" || record?.reason === "garantia";
}

export function readOrderClosesIn(store: Record<string, unknown> | null | undefined): Record<string, OrderCloseRecord> {
  const raw = store?.[ORDER_CLOSES_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, OrderCloseRecord> = {};
  for (const [orderId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!orderId || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    if (!isCloseReason(item.reason)) continue;
    out[orderId] = {
      reason: item.reason,
      note: typeof item.note === "string" && item.note.trim() ? item.note.trim() : undefined,
      closedAt: typeof item.closedAt === "string" ? item.closedAt : "",
      stockRestored: Boolean(item.stockRestored),
    };
  }
  return out;
}

export function readOrderCloseIn(
  store: Record<string, unknown> | null | undefined,
  orderId: string | null | undefined,
): OrderCloseRecord | null {
  if (!orderId) return null;
  return readOrderClosesIn(store)[orderId] ?? null;
}

export function setOrderCloseIn(
  store: Record<string, unknown>,
  orderId: string,
  record: OrderCloseRecord | null,
): Record<string, unknown> {
  if (!orderId) return store;
  const current = readOrderClosesIn(store);
  const next = { ...current };
  if (record) next[orderId] = { ...record, note: record.note?.trim() || undefined };
  else delete next[orderId];
  return { ...store, [ORDER_CLOSES_KEY]: next };
}

// ---- Browser storage (synced company_settings.symptoms blob) ----

const STORE = "hyperion-oficina-sintomas";
const listeners = new Set<() => void>();

function readStore(): Record<string, unknown> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readOrderCloses(): Record<string, OrderCloseRecord> {
  return readOrderClosesIn(readStore());
}

export function readOrderClose(orderId: string | null | undefined): OrderCloseRecord | null {
  return readOrderCloseIn(readStore(), orderId);
}

export function setOrderClose(orderId: string, record: OrderCloseRecord | null) {
  const store = readStore();
  const next = setOrderCloseIn(store, orderId, record);
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  for (const listener of listeners) listener();
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite());
}

export function orderClosesSnapshot(): string {
  return JSON.stringify(readOrderCloses());
}

export function subscribeOrderCloses(listener: () => void) {
  listeners.add(listener);
  const onRemote = () => listener();
  if (typeof window !== "undefined") window.addEventListener("oficinaplan-settings", onRemote);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("oficinaplan-settings", onRemote);
  };
}
