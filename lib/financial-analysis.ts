import { lineAmounts, round2 } from "@/lib/domain";
import { lisbonISODate, lisbonParts } from "@/lib/format";

export type AnalysisOrder = {
  invoiceNumber: string | null;
  invoiceIssuedAt: string | null;
  dateOut: string | null;
  updatedAt: string;
  /** -1 for a credit note (nota de crédito) issued on a sales invoice: it subtracts from sales and IVA. */
  sign?: 1 | -1;
  lines: Array<{ quantity: number; unitPrice: number; unitCost?: number; discountPercent?: number; vatRate: number }>;
};

export type AnalysisPurchase = {
  id: string;
  date: string;
  voided: boolean;
  /** Supplier credit notes reduce deductible IVA and purchase totals. */
  documentType?: string;
  /**
   * When false, the document is ignored in the analysis. Missing/undefined means
   * the purchase counts — including imported documents that do not move stock.
   */
  countsForVat?: boolean;
};

export type AnalysisPurchaseLine = {
  purchaseId: string;
  quantity: number;
  cost: number;
  vatRate: number;
};

export type QuarterTotals = {
  year: number;
  quarter: number;
  startDay: string;
  endDay: string;
  /** IVA liquidado: sum of line IVA on posted (numbered) sales invoices in the quarter. */
  salesVat: number;
  /** Net sales base (without IVA) of those invoices. */
  salesBase: number;
  /** Sales total with IVA. */
  salesTotal: number;
  /** IVA dedutível: sum of line IVA on posted, non-voided purchases in the quarter (credit notes subtract). */
  purchaseVat: number;
  /** Net purchase base (without IVA); credit notes subtract. */
  purchaseBase: number;
  /** Purchases total with IVA. */
  purchaseTotal: number;
  /**
   * Estimativa de IVA a pagar.
   * IVA a pagar = IVA das vendas − IVA das compras
   * (salesVat − purchaseVat). Official figure is the accountant's declaration.
   */
  due: number;
};

function isCreditNote(documentType: string | undefined) {
  const text = (documentType ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return text === "nota de credito" || text === "nc" || text.startsWith("nota de credito");
}

/** Calendar day in Europe/Lisbon. Date-only strings (YYYY-MM-DD) are used as-is so midnight UTC cannot shift the day. */
export function analysisDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dateOnly = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?![T\d])/);
  if (dateOnly && !trimmed.includes("T") && !trimmed.includes(" ")) return dateOnly[1];
  const time = Date.parse(trimmed);
  if (!Number.isFinite(time)) return null;
  return lisbonISODate(new Date(time));
}

export function quarterRange(year: number, quarter: number) {
  const startMonth = (quarter - 1) * 3 + 1;
  const startDay = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  const endYear = startMonth + 3 > 12 ? year + 1 : year;
  const endMonth = startMonth + 3 > 12 ? 1 : startMonth + 3;
  const endDay = `${endYear}-${String(endMonth).padStart(2, "0")}-01`;
  return { startDay, endDay };
}

export function inQuarter(value: string | null | undefined, startDay: string, endDay: string) {
  const day = analysisDay(value);
  return Boolean(day && day >= startDay && day < endDay);
}

export function currentQuarter(date = new Date()) {
  const parts = lisbonParts(date);
  return { year: parts.year, quarter: Math.floor((parts.month - 1) / 3) + 1 };
}

function salesAmounts(order: AnalysisOrder) {
  let base = 0;
  let vat = 0;
  let total = 0;
  for (const line of order.lines) {
    const amounts = lineAmounts({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost ?? 0,
      discountPercent: line.discountPercent ?? 0,
      vatRate: line.vatRate,
    });
    base += amounts.base;
    vat += amounts.vat;
    total += amounts.total;
  }
  const sign = order.sign === -1 ? -1 : 1;
  return { base: sign * round2(base), vat: sign * round2(vat), total: sign * round2(total) };
}

function purchaseSign(purchase: AnalysisPurchase, quantity: number) {
  if (isCreditNote(purchase.documentType) && quantity > 0) return -quantity;
  return quantity;
}

export function purchaseLineAmounts(purchase: AnalysisPurchase, line: AnalysisPurchaseLine) {
  return lineAmounts({
    quantity: purchaseSign(purchase, line.quantity),
    unitPrice: line.cost,
    unitCost: line.cost,
    discountPercent: 0,
    vatRate: line.vatRate,
  });
}

export function postedPurchase(purchase: AnalysisPurchase) {
  return !purchase.voided && purchase.countsForVat !== false;
}

/** A delivery note (guia de remessa) is not a tax document: its goods are counted when the invoice is posted. */
export function purchaseCountsForVat(documentType: string | undefined) {
  const text = (documentType ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  return !text.startsWith("guia");
}

/**
 * Quarterly financial totals for Análise financeira.
 *
 * Formula (estimativa; the accountant's declaration is official):
 *   IVA liquidado  = Σ IVA of lines on sales invoices posted in the quarter
 *                    (obra with an invoice number; date = invoiceIssuedAt, else dateOut, else updatedAt)
 *                    − Σ IVA of credit notes issued in the quarter (sign −1)
 *   IVA dedutível  = Σ IVA of lines on posted, non-voided purchases in the quarter
 *                    (credit notes subtract; documents that do not move stock still count)
 *   IVA a pagar    = IVA liquidado − IVA dedutível
 */
export function quarterTotals(
  orders: AnalysisOrder[],
  purchases: AnalysisPurchase[],
  purchaseLines: AnalysisPurchaseLine[],
  year: number,
  quarter: number,
): QuarterTotals {
  const { startDay, endDay } = quarterRange(year, quarter);
  let salesVat = 0;
  let salesBase = 0;
  let salesTotal = 0;
  for (const order of orders) {
    if (!order.invoiceNumber) continue;
    const when = order.invoiceIssuedAt || order.dateOut || order.updatedAt;
    if (!inQuarter(when, startDay, endDay)) continue;
    const amounts = salesAmounts(order);
    salesVat += amounts.vat;
    salesBase += amounts.base;
    salesTotal += amounts.total;
  }

  const open = new Map(
    purchases.filter((item) => postedPurchase(item) && inQuarter(item.date, startDay, endDay)).map((item) => [item.id, item]),
  );
  let purchaseVat = 0;
  let purchaseBase = 0;
  let purchaseTotal = 0;
  for (const line of purchaseLines) {
    const purchase = open.get(line.purchaseId);
    if (!purchase) continue;
    const amounts = purchaseLineAmounts(purchase, line);
    purchaseVat += amounts.vat;
    purchaseBase += amounts.base;
    purchaseTotal += amounts.total;
  }

  salesVat = round2(salesVat);
  salesBase = round2(salesBase);
  salesTotal = round2(salesTotal);
  purchaseVat = round2(purchaseVat);
  purchaseBase = round2(purchaseBase);
  purchaseTotal = round2(purchaseTotal);
  return {
    year,
    quarter,
    startDay,
    endDay,
    salesVat,
    salesBase,
    salesTotal,
    purchaseVat,
    purchaseBase,
    purchaseTotal,
    due: round2(salesVat - purchaseVat),
  };
}

export type MonthTotals = {
  revenue: number;
  base: number;
  margin: number;
  marginPct: number;
  purchaseBase: number;
};

export function yearMonthTotals(
  orders: AnalysisOrder[],
  purchases: AnalysisPurchase[],
  purchaseLines: AnalysisPurchaseLine[],
  year: number,
): MonthTotals[] {
  return Array.from({ length: 12 }, (_, index) => {
    const startDay = `${year}-${String(index + 1).padStart(2, "0")}-01`;
    const endYear = index === 11 ? year + 1 : year;
    const endMonth = index === 11 ? 1 : index + 2;
    const endDay = `${endYear}-${String(endMonth).padStart(2, "0")}-01`;
    let revenue = 0;
    let base = 0;
    let margin = 0;
    for (const order of orders) {
      if (!order.invoiceNumber) continue;
      const when = order.invoiceIssuedAt || order.dateOut || order.updatedAt;
      if (!inQuarter(when, startDay, endDay)) continue;
      const sign = order.sign === -1 ? -1 : 1;
      for (const line of order.lines) {
        const amounts = lineAmounts({
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          unitCost: line.unitCost ?? 0,
          discountPercent: line.discountPercent ?? 0,
          vatRate: line.vatRate,
        });
        revenue += sign * amounts.total;
        base += sign * amounts.base;
        margin += sign * amounts.margin;
      }
    }
    const open = new Set(
      purchases.filter((item) => postedPurchase(item) && inQuarter(item.date, startDay, endDay)).map((item) => item.id),
    );
    let purchaseBase = 0;
    for (const line of purchaseLines) {
      const purchase = purchases.find((item) => item.id === line.purchaseId);
      if (!purchase || !open.has(line.purchaseId)) continue;
      purchaseBase += purchaseLineAmounts(purchase, line).base;
    }
    const roundedBase = round2(base);
    return {
      revenue: round2(revenue),
      base: roundedBase,
      margin: round2(margin),
      marginPct: roundedBase > 0 ? round2((round2(margin) / roundedBase) * 100) : 0,
      purchaseBase: round2(purchaseBase),
    };
  });
}
