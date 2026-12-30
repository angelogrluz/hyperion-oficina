import { creditNotesForInvoice, creditNotesFromLogs } from "@/lib/credit-notes";
import { lineAmounts, round2 } from "@/lib/domain";
import { receiptCanBePrinted } from "@/lib/moloni/service";
import { invoiceOwed } from "@/lib/settle-invoice";

export type FinanceiroClientLike = {
  id: string;
  name: string;
};

export type FinanceiroOrderLike = {
  id: string;
  clientId?: string | null;
  invoiceNumber?: string | null;
  paidAt?: string | null;
  paymentMethod?: string | null;
};

export type FinanceiroInvoiceLogLike = {
  id: string;
  orderId: string;
  providerId: string;
  documentNumber: string;
  responseJson: string;
  createdAt: string;
};

export type FinanceiroLineLike = {
  orderId?: string | null;
  quantity: number;
  unitPrice: number;
  discountPercent?: number | null;
  vatRate: number;
};

export type OpenClientBalance = {
  clientId: string;
  clientName: string;
  totalOwed: number;
};

export type OpenBalancesSummary = {
  clients: OpenClientBalance[];
  grandTotal: number;
};

/** Same paid rule used by ClientScreen / ClientAccount. */
export function isOrderPaid(order: { paidAt?: string | null; paymentMethod?: string | null }): boolean {
  if (order.paidAt) return true;
  const method = order.paymentMethod ?? "";
  return method !== "" && method !== "Crédito" && receiptCanBePrinted({ paidAt: null, paymentMethod: method, invoiceProvider: null });
}

export function orderInvoiceTotal(lines: Array<{ quantity: number; unitPrice: number; discountPercent?: number | null; vatRate: number }>): number {
  return round2(
    lines.reduce(
      (sum, line) =>
        sum +
        lineAmounts({
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          unitCost: 0,
          discountPercent: line.discountPercent ?? 0,
          vatRate: line.vatRate,
        }).total,
      0,
    ),
  );
}

/**
 * Aggregates open balances per client using the exact same rules as ClientScreen / ClientAccount:
 * unpaid invoiced orders (no paidAt, not immediately paid), minus credit notes on the active invoice.
 * Clients with 0 owed are excluded. Sorted by highest amount owed first.
 */
export function buildOpenClientBalances(input: {
  clients: FinanceiroClientLike[];
  orders: FinanceiroOrderLike[];
  lines: FinanceiroLineLike[];
  invoiceLogs: FinanceiroInvoiceLogLike[];
}): OpenBalancesSummary {
  const linesByOrder = new Map<string, FinanceiroLineLike[]>();
  for (const line of input.lines) {
    if (!line.orderId) continue;
    const bucket = linesByOrder.get(line.orderId);
    if (bucket) bucket.push(line);
    else linesByOrder.set(line.orderId, [line]);
  }

  const owedByClient = new Map<string, number>();

  for (const order of input.orders) {
    if (!order.invoiceNumber || !order.clientId) continue;
    const paid = isOrderPaid(order);
    if (paid) continue;
    const total = orderInvoiceTotal(linesByOrder.get(order.id) ?? []);
    const creditNotes = creditNotesForInvoice(creditNotesFromLogs(input.invoiceLogs, order.id), order.invoiceNumber);
    const owed = invoiceOwed({ total, paid: false, creditNotes });
    if (owed > 0) {
      owedByClient.set(order.clientId, round2((owedByClient.get(order.clientId) ?? 0) + owed));
    }
  }

  const clientNameMap = new Map(input.clients.map((c) => [c.id, c.name]));
  const clients: OpenClientBalance[] = [];

  for (const [clientId, totalOwed] of owedByClient.entries()) {
    if (totalOwed <= 0) continue;
    clients.push({
      clientId,
      clientName: clientNameMap.get(clientId) || "Cliente",
      totalOwed: round2(totalOwed),
    });
  }

  clients.sort((a, b) => {
    if (b.totalOwed !== a.totalOwed) return b.totalOwed - a.totalOwed;
    return a.clientName.localeCompare(b.clientName, "pt");
  });

  const grandTotal = round2(clients.reduce((sum, c) => sum + c.totalOwed, 0));
  return { clients, grandTotal };
}

export function filterOpenClientBalances(clients: OpenClientBalance[], query: string): OpenClientBalance[] {
  const normalized = query
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (!normalized) return clients;
  return clients.filter((c) =>
    c.clientName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .includes(normalized),
  );
}
