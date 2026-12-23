import { round2 } from "@/lib/domain";
import { buildInvoiceLines } from "@/lib/invoice-payload";
import { lineMovesStock } from "@/lib/stock-policy";

/**
 * Credit notes (notas de crédito) issued from an invoice. They are stored with the obra's document log
 * (provider «nota_credito»), so no extra table is needed: one record per credit note, with the credited
 * lines (copied from the invoice) and the totals the invoicing program confirmed.
 */
export const CREDIT_NOTE_PROVIDER = "nota_credito";
export const CREDIT_NOTE_LABEL = "Nota de crédito";
export const MIN_REASON_LENGTH = 5;

export const CREDIT_REASONS = [
  "Devolução de peças",
  "Erro no preço ou na quantidade faturada",
  "Desconto concedido após a fatura",
  "Serviço não realizado",
  "Anulação da fatura",
] as const;

export type CreditSourceLine = {
  id: string;
  position: number;
  kind: string;
  ref?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  discountPercent?: number;
  vatRate: number;
  articleId: string | null;
};

export type CreditNoteLine = {
  lineId: string;
  /** Index of the line in the invoice that was sent (lines ordered by position). */
  index: number;
  kind: string;
  ref: string;
  description: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  discountPercent: number;
  vatRate: number;
  articleId: string | null;
};

export type CreditNote = {
  id: string;
  orderId: string;
  number: string;
  externalId: string;
  invoiceNumber: string;
  invoiceExternalId: string;
  reason: string;
  issuedAt: string;
  lines: CreditNoteLine[];
  base: number;
  vat: number;
  total: number;
  draft: boolean;
};

type LogLike = { id: string; orderId: string; providerId: string; documentNumber: string; responseJson: string; createdAt: string };

export const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;

export function isCreditNoteLog(log: { providerId?: string | null }) {
  return log.providerId === CREDIT_NOTE_PROVIDER;
}

/** Credit notes stored in the document log, oldest first (optionally only those of one obra). */
export function creditNotesFromLogs(logs: LogLike[], orderId?: string): CreditNote[] {
  const out: CreditNote[] = [];
  for (const log of logs) {
    if (!isCreditNoteLog(log) || (orderId && log.orderId !== orderId)) continue;
    let data: Partial<CreditNote> = {};
    try {
      data = JSON.parse(log.responseJson || "{}") as Partial<CreditNote>;
    } catch {
      data = {};
    }
    const lines = Array.isArray(data.lines) ? data.lines : [];
    out.push({
      id: log.id,
      orderId: log.orderId,
      number: log.documentNumber || String(data.number ?? ""),
      externalId: String(data.externalId ?? ""),
      invoiceNumber: String(data.invoiceNumber ?? ""),
      invoiceExternalId: String(data.invoiceExternalId ?? ""),
      reason: String(data.reason ?? ""),
      issuedAt: String(data.issuedAt ?? log.createdAt),
      lines: lines.map((line) => ({
        lineId: String(line.lineId ?? ""),
        index: Number(line.index ?? 0),
        kind: String(line.kind ?? ""),
        ref: String(line.ref ?? ""),
        description: String(line.description ?? ""),
        quantity: Number(line.quantity ?? 0),
        unitPrice: Number(line.unitPrice ?? 0),
        unitCost: Number(line.unitCost ?? 0),
        discountPercent: Number(line.discountPercent ?? 0),
        vatRate: Number(line.vatRate ?? 23),
        articleId: line.articleId ?? null,
      })),
      base: Number(data.base ?? 0),
      vat: Number(data.vat ?? 0),
      total: Number(data.total ?? 0),
      draft: Boolean(data.draft),
    });
  }
  return out.sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
}

/** Quantity already credited per invoice line, across every credit note of the obra. */
export function creditedQuantities(notes: CreditNote[]) {
  const credited = new Map<string, number>();
  for (const note of notes) {
    for (const line of note.lines) credited.set(line.lineId, round3((credited.get(line.lineId) ?? 0) + line.quantity));
  }
  return credited;
}

export type CreditableLine = CreditSourceLine & { index: number; invoiced: number; credited: number; remaining: number };

/** Invoice lines in invoice order with what was invoiced, already credited and still creditable. */
export function creditableLines(lines: CreditSourceLine[], notes: CreditNote[]): CreditableLine[] {
  const credited = creditedQuantities(notes);
  return [...lines]
    .sort((a, b) => a.position - b.position)
    .map((line, index) => {
      const already = credited.get(line.id) ?? 0;
      return { ...line, index, invoiced: line.quantity, credited: already, remaining: Math.max(0, round3(line.quantity - already)) };
    });
}

/** Everything still creditable (the «creditar a fatura toda» shortcut). */
export function fullSelection(lines: CreditableLine[]) {
  const selection: Record<string, number> = {};
  for (const line of lines) if (line.remaining > 0) selection[line.id] = line.remaining;
  return selection;
}

export function parseQuantity(value: string | number) {
  if (typeof value === "number") return value;
  const text = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!text) return 0;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export type CreditPlan =
  | { ok: true; lines: CreditNoteLine[]; base: number; vat: number; total: number; stockReturns: Array<{ articleId: string; quantity: number }> }
  | { ok: false; error: string };

/**
 * Validates a selection (quantity per line id) and builds the credit note lines and totals with the same
 * rounding as the invoice. Never more than what is still creditable on each line.
 */
export function planCreditNote(lines: CreditableLine[], selection: Record<string, number | string>, reason: string): CreditPlan {
  const picked: CreditNoteLine[] = [];
  for (const line of lines) {
    const raw = selection[line.id];
    if (raw === undefined || raw === "") continue;
    const quantity = round3(parseQuantity(raw));
    if (!Number.isFinite(quantity) || quantity < 0) return { ok: false, error: `Quantidade inválida na linha «${line.description}».` };
    if (quantity === 0) continue;
    if (quantity > line.remaining + 1e-9) {
      return {
        ok: false,
        error: line.remaining > 0
          ? `Na linha «${line.description}» só podes creditar até ${String(line.remaining).replace(".", ",")} (faturado ${String(line.invoiced).replace(".", ",")}, já creditado ${String(line.credited).replace(".", ",")}).`
          : `A linha «${line.description}» já foi toda creditada.`,
      };
    }
    picked.push({
      lineId: line.id,
      index: line.index,
      kind: line.kind,
      ref: line.ref ?? "",
      description: line.description,
      quantity,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost ?? 0,
      discountPercent: line.discountPercent ?? 0,
      vatRate: line.vatRate,
      articleId: line.articleId,
    });
  }
  if (!picked.length) return { ok: false, error: "Escolhe pelo menos uma linha e a quantidade a creditar." };
  if (reason.trim().length < MIN_REASON_LENGTH) return { ok: false, error: "Escreve o motivo da nota de crédito (é obrigatório por lei)." };
  const built = buildInvoiceLines(picked.map((line) => ({ ...line, ref: line.ref })));
  if (!(built.total > 0)) return { ok: false, error: "A nota de crédito tem de ter um valor maior que zero." };
  return { ok: true, lines: picked, base: built.base, vat: built.vat, total: built.total, stockReturns: stockReturns(picked) };
}

/** Returned parts go back into stock; labour and services never move stock, even when the line was stored as a part. */
export function stockReturns(lines: Array<{ kind: string; articleId: string | null; quantity: number; family?: string | null; ref?: string | null }>) {
  const back = new Map<string, number>();
  for (const line of lines) {
    if (!lineMovesStock(line) || !(line.quantity > 0)) continue;
    back.set(line.articleId!, round3((back.get(line.articleId!) ?? 0) + line.quantity));
  }
  return [...back.entries()].map(([articleId, quantity]) => ({ articleId, quantity }));
}

/** Credit notes issued against a specific invoice number (used to check whether the active invoice was credited). */
export function creditNotesForInvoice(notes: CreditNote[], invoiceNumber: string | null | undefined): CreditNote[] {
  const target = (invoiceNumber ?? "").trim().toLowerCase();
  if (!target) return [];
  return notes.filter((note) => {
    const num = (note.invoiceNumber ?? "").trim().toLowerCase();
    return num ? num === target : true;
  });
}

/**
 * «Emitir nova fatura» is only available on an invoiced obra whose active invoice already has a credit note.
 * Once a replacement invoice is issued, its new number has no credit note yet so the button disappears again.
 */
export function canIssueReplacementInvoice(
  order: { status?: string | null; invoiceNumber?: string | null } | null | undefined,
  notes: CreditNote[],
): boolean {
  if (!order || order.status !== "faturada" || !order.invoiceNumber?.trim()) return false;
  return creditNotesForInvoice(notes, order.invoiceNumber).length > 0;
}

/**
 * Distinct internal reference for each invoice issued on the same obra (e.g. «2026/386» -> «2026/386-2»).
 * Prevents the invoicing backend's idempotency lookup from reusing the earlier credited invoice while keeping
 * retries of the replacement attempt itself idempotent.
 */
export function replacementOrderReference(
  orderNumber: string,
  logs: Array<{ orderId: string; providerId?: string | null; documentNumber?: string | null }>,
  orderId: string,
  currentInvoiceNumber?: string | null,
): string {
  const prior = new Set<string>();
  for (const log of logs) {
    if (log.orderId !== orderId || isCreditNoteLog(log)) continue;
    const num = (log.documentNumber ?? "").trim();
    if (num) prior.add(num);
  }
  const current = (currentInvoiceNumber ?? "").trim();
  if (current) prior.add(current);
  if (prior.size === 0) return orderNumber;
  return `${orderNumber}-${prior.size + 1}`;
}

/**
 * Stock quantities that were returned when the replaced invoice's credit notes were issued.
 * Deducting them once when the replacement invoice is saved keeps final stock equal to (initial - new lines).
 */
export function stockToReapplyOnReplacement(notesForReplacedInvoice: CreditNote[]) {
  return stockReturns(notesForReplacedInvoice.flatMap((note) => note.lines));
}

/** Total still owed on an invoice once its credit notes are taken off (never below zero). */
export function netInvoiceTotal(invoiceTotal: number, notes: Array<{ total: number }>) {
  return Math.max(0, round2(invoiceTotal - notes.reduce((sum, note) => sum + note.total, 0)));
}

/** Credit notes as negative sales documents for Análise financeira (dated on the day they were issued). */
export function creditNotesForAnalysis(notes: CreditNote[]) {
  return notes.map((note) => ({
    status: "nota_credito",
    sign: -1 as const,
    invoiceNumber: note.number,
    invoiceIssuedAt: note.issuedAt,
    dateOut: null,
    updatedAt: note.issuedAt,
    lines: note.lines.map((line) => ({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      discountPercent: line.discountPercent,
      vatRate: line.vatRate,
    })),
  }));
}
