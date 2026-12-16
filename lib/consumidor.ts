import { sumTotals } from "@/lib/domain";

export const CONSUMIDOR_FINAL = {
  name: "Consumidor final",
  nif: "999999990",
  address: "",
} as const;

export function isConsumidorFinal(client?: { nif?: string | null } | null) {
  return client?.nif === CONSUMIDOR_FINAL.nif;
}

/**
 * Invoicing as consumidor final must not take the vehicle off the client who owns it
 * (including a client saved without contribuinte).
 */
export function vehicleClientForSheet(
  vehicleClientId: string | null | undefined,
  sheetClient: { id: string; nif?: string | null } | null | undefined,
) {
  if (!sheetClient?.id) return vehicleClientId || "";
  if (isConsumidorFinal(sheetClient) && vehicleClientId && vehicleClientId !== sheetClient.id) return vehicleClientId;
  return sheetClient.id;
}

/** Above this total (with IVA) a final consumer must be identified on the invoice. */
export const CONSUMIDOR_FINAL_LIMIT = 1000;

/**
 * A final consumer (no NIF) can only be invoiced up to a legal limit; above it the customer must be identified.
 * Checked before anything is closed or sent. A vehicle is never required.
 */
export function consumerLimitError(
  client: { nif?: string | null; name?: string | null; address?: string | null; postalCode?: string | null; city?: string | null } | null | undefined,
  lines: Array<{ quantity: number; unitPrice: number; discountPercent?: number; vatRate: number }>,
) {
  const nif = String(client?.nif ?? "").replace(/\D/g, "");
  if (nif && nif !== CONSUMIDOR_FINAL.nif) return null;
  // A named customer with a full address is identified even without NIF.
  const named = Boolean(client?.name?.trim()) && !/consumidor final/i.test(client?.name ?? "");
  if (named && client?.address?.trim() && client?.city?.trim() && client?.postalCode?.trim()) return null;
  const total = sumTotals(lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice, unitCost: 0, vatRate: line.vatRate, discountPercent: line.discountPercent ?? 0 }))).total;
  if (total >= CONSUMIDOR_FINAL_LIMIT) {
    return `Acima de 1.000 € a fatura tem de ter o cliente identificado (NIF). Escolhe ou cria o cliente com NIF antes de faturar.`;
  }
  return null;
}
