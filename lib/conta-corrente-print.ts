import { invoiceOwed } from "./settle-invoice";

/** One invoice as the conta corrente screen lists it. */
export type ContaCorrenteInvoice = {
  id: string;
  number: string;
  issuedAt: string;
  total: number;
  paid: boolean;
  onCredit?: boolean;
  plate: string;
  /** Obra number, shown next to the plate. */
  orderNumber?: string;
  creditNotes?: Array<{ id: string; number: string; total: number }>;
};

export type ContaCorrentePrintRow = {
  id: string;
  date: string;
  number: string;
  description: string;
  creditNotes: Array<{ number: string; total: number }>;
  total: number;
  /** Amount settled (paid invoices) — same as the «Pago» column on screen. */
  paid: number;
  /** Sum of credit notes on this invoice. */
  credited: number;
  owed: number;
  state: "Paga" | "A crédito" | "Por pagar";
};

export type ContaCorrentePrint = {
  rows: ContaCorrentePrintRow[];
  totalInvoiced: number;
  totalPaid: number;
  totalCredited: number;
  totalOwed: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function contaCorrenteDescription(invoice: { orderNumber?: string; plate: string }) {
  const parts = [invoice.orderNumber ? `Obra ${invoice.orderNumber}` : "", invoice.plate || ""].filter(Boolean);
  return parts.join(" · ") || "—";
}

/**
 * Rows and totals for the printed conta corrente. Uses the same «em dívida» rule as the conta corrente screen
 * and the Financeiro list (invoiceOwed: nothing once paid, otherwise total minus credit notes).
 */
export function buildContaCorrentePrint(invoices: ContaCorrenteInvoice[], formatDate: (iso: string) => string): ContaCorrentePrint {
  const rows = invoices.map((invoice) => {
    const credited = r2((invoice.creditNotes ?? []).reduce((sum, note) => sum + note.total, 0));
    const owed = invoiceOwed(invoice);
    return {
      id: invoice.id,
      date: formatDate(invoice.issuedAt),
      number: invoice.number,
      description: contaCorrenteDescription(invoice),
      creditNotes: (invoice.creditNotes ?? []).map((note) => ({ number: note.number, total: note.total })),
      total: r2(invoice.total),
      paid: invoice.paid ? r2(invoice.total) : 0,
      credited,
      owed,
      state: invoice.paid ? "Paga" as const : invoice.onCredit ? "A crédito" as const : "Por pagar" as const,
    };
  });
  return {
    rows,
    totalInvoiced: r2(rows.reduce((sum, row) => sum + row.total, 0)),
    totalPaid: r2(rows.reduce((sum, row) => sum + row.paid, 0)),
    totalCredited: r2(rows.reduce((sum, row) => sum + row.credited, 0)),
    totalOwed: r2(invoices.reduce((sum, invoice) => sum + invoiceOwed(invoice), 0)),
  };
}
