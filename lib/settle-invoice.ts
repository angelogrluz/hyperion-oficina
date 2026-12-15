import { netInvoiceTotal } from "./credit-notes";

/**
 * Settling («Liquidar») an invoice only records, inside OficinaPlan, that the customer paid it. It does not issue any
 * document and never calls the invoicing program. The same rule backs «Registar pagamento» on the obra sheet.
 */
export function settleInvoice(order: { invoiceNumber?: string | null; paidAt?: string | null }, nowIso: string) {
  if (!order.invoiceNumber) throw new Error("Só podes registar o pagamento de uma obra faturada.");
  // Already settled: keep the original payment date.
  if (order.paidAt) return false;
  order.paidAt = nowIso;
  return true;
}

/** What a conta corrente row still owes: nothing once settled, otherwise the total net of credit notes. */
export function invoiceOwed(invoice: { total: number; paid: boolean; creditNotes?: Array<{ total: number }> }) {
  return invoice.paid ? 0 : netInvoiceTotal(invoice.total, invoice.creditNotes ?? []);
}

/**
 * Settling several invoices at once is the very same mark-as-paid as one «Liquidar», applied to each order. All the
 * orders are checked first, so either every invoice is settled or none is. Nothing is issued and the invoicing
 * program is never called. Invoices that were already paid keep their original payment date.
 */
export function settleInvoices<T extends { id: string; invoiceNumber?: string | null; paidAt?: string | null }>(orders: T[], ids: string[], nowIso: string) {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) throw new Error("Escolhe pelo menos uma fatura para liquidar.");
  const picked = unique.map((id) => {
    const order = orders.find((item) => item.id === id);
    if (!order?.invoiceNumber) throw new Error("Só podes registar o pagamento de uma obra faturada.");
    return order;
  });
  const settled: string[] = [];
  for (const order of picked) if (settleInvoice(order, nowIso)) settled.push(order.id);
  return settled;
}

/** Ids of the invoices that can still be selected for settling (the unpaid ones). */
export function unpaidInvoiceIds(invoices: Array<{ id: string; paid: boolean }>) {
  return invoices.filter((invoice) => !invoice.paid).map((invoice) => invoice.id);
}

/** Selected invoices that are still unpaid, in the order they are listed, with how many they are and what they sum to. */
export function settleSelection<T extends { id: string; total: number; paid: boolean; creditNotes?: Array<{ total: number }> }>(invoices: T[], selectedIds: Iterable<string>) {
  const wanted = new Set(selectedIds);
  const items = invoices.filter((invoice) => !invoice.paid && wanted.has(invoice.id));
  const total = Math.round(items.reduce((sum, invoice) => sum + invoiceOwed(invoice), 0) * 100) / 100;
  return { items, count: items.length, total };
}
