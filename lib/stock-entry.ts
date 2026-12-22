import { isConsumableGroupEntry, type ConsumableGroupStockEntry } from "@/lib/consumable-groups";

export type StockLink = {
  purchaseId: string;
  purchaseLineId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  quantity: number;
  cost: number;
  vatRate: number;
  date: string;
};

export type StockArticle = {
  id: string;
  ref: string;
  description: string;
  costPrice: number;
  lastCost: number | null;
  marginPercent: number;
  vatRate: number;
  stockQty: number;
  family: string;
};

/** A confirmed entry stays on the line until its purchase is gone. A later save of the sheet must not drop it. */
export function stockEntryToKeep(
  incoming: StockLink | ConsumableGroupStockEntry | null | undefined,
  previous: StockLink | ConsumableGroupStockEntry | null | undefined,
  purchaseLines: Array<{ id: string }>,
  purchases: Array<{ id: string; voided?: boolean }>,
): StockLink | ConsumableGroupStockEntry | null {
  if (incoming) return incoming;
  if (isConsumableGroupEntry(previous)) return previous;
  if (!previous?.purchaseLineId || !previous.purchaseId) return null;
  const line = purchaseLines.some((item) => item.id === previous.purchaseLineId);
  const purchase = purchases.find((item) => item.id === previous.purchaseId);
  if (!line || !purchase || purchase.voided) return null;
  return previous;
}

export type StockEntryInput = {
  ref: string;
  description: string;
  quantity: number;
  supplierId: string;
  invoiceNumber: string;
  date: string;
  cost: number;
  vat: number;
  family: string;
  margin: number;
  purchaseLineId?: string | null;
  lineId?: string | null;
};
