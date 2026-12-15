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
