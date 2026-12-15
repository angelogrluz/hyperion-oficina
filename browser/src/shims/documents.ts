import { restoreOrderAfterFailedInvoice, issueInvoiceRecord, issueQuoteRecord, saveOrderRecord, saveQuoteRecord, convertQuoteRecord, markOrderPaidRecord, markOrdersPaidRecord, markOrderInvoicedExternalRecord } from "../store";

export async function saveOrder(id: string | null, payload: unknown) {
  return saveOrderRecord(id, payload as Parameters<typeof saveOrderRecord>[1]);
}

export async function saveQuote(id: string | null, payload: unknown) {
  return saveQuoteRecord(id, payload as Parameters<typeof saveQuoteRecord>[1]);
}

export async function convertQuote(id: string) {
  return convertQuoteRecord(id);
}

export async function issueQuote(orderId: string) {
  return issueQuoteRecord(orderId);
}

export async function issueInvoice(orderId: string, paymentMethod: string) {
  return issueInvoiceRecord(orderId, paymentMethod);
}

export async function markOrderPaid(orderId: string) {
  return markOrderPaidRecord(orderId);
}

export async function markOrdersPaid(orderIds: string[]) {
  return markOrdersPaidRecord(orderIds);
}

export async function restoreAfterFailedInvoice(orderId: string, previous: { status: string; dateOut: string | null }) {
  return restoreOrderAfterFailedInvoice(orderId, previous);
}

export async function markOrderInvoicedExternal(orderId: string, input: { invoiceNumber: string; issuedOn: string }) {
  return markOrderInvoicedExternalRecord(orderId, input);
}
