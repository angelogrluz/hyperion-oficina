import { readPriceSettings } from "@/lib/price-settings";

export const ECOLUB_REF = "ECOLUB";
export const ECOLUB_UNIT_COST = 0.09;
export const DEFAULT_MARGIN = 40;
export const OIL_MARGIN = 30;
export const DEFAULT_VAT = 23;

export function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function stripDiacritics(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

export function normalizeSearch(value: string) {
  return stripDiacritics(value).toLowerCase().trim();
}

export function includesSearch(haystack: string, query: string) {
  const q = normalizeSearch(query);
  if (!q) return true;
  if (normalizeSearch(haystack).includes(q)) return true;
  const looseQuery = q.replace(/[\s-]/g, "");
  const looseHaystack = normalizeSearch(haystack).replace(/[\s-]/g, "");
  return looseQuery.length > 0 && looseHaystack.includes(looseQuery);
}

export function normalizePlate(input: string) {
  return input.trim().toUpperCase();
}

export function plateKey(input: string) {
  return normalizePlate(input).replace(/[\s-]/g, "");
}

export function platesMatch(a: string, b: string) {
  const key = plateKey(a);
  return key.length > 0 && key === plateKey(b);
}

export function isValidPlate(plate: string) {
  return normalizePlate(plate).length > 0;
}

export function normalizeNif(input: string) {
  return input.replace(/\D/g, "");
}

export function nifCheckDigit(eight: string) {
  if (!/^\d{8}$/.test(eight)) {
    throw new Error("O NIF base tem de ter 8 dígitos.");
  }
  const digits = eight.split("").map(Number);
  const sum = digits.reduce((acc, digit, index) => acc + digit * (9 - index), 0);
  const mod = sum % 11;
  const check = mod < 2 ? 0 : 11 - mod;
  return `${eight}${check}`;
}

export function isValidNif(nif: string) {
  if (!/^[1235689]\d{8}$/.test(nif)) return false;
  return nifCheckDigit(nif.slice(0, 8)) === nif;
}

export function normalizeRef(input: string) {
  return stripDiacritics(input).toUpperCase().replace(/\s+/g, "").trim();
}

export function isValidRef(ref: string) {
  return /^[A-Z0-9][A-Z0-9._/-]{1,23}$/.test(ref);
}

export function normalizeArticleDescription(input: string) {
  return input.replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-PT");
}

export function isValidVin(vin: string) {
  return vin === "" || /^[A-HJ-NPR-Z0-9]{17}$/.test(vin);
}

function articleText(input: { ref?: string | null; description?: string | null }) {
  return stripDiacritics(`${input.ref ?? ""} ${input.description ?? ""}`).toUpperCase();
}

const OIL_FAMILIES = new Set(["oleo", "oleos", "lubrificante", "lubrificantes"]);
/** Parts, services and non-lubricant fluids that may mention «óleo» or a wattage, but are never oil. */
const NOT_OIL = /\b(BUJAO|BUJUAO|BUJOES|BOMBAS?|FILTROS?|FILTERS?|JUNTAS?|SENSORES?|SENSOR|INTERRUPTORES?|INTERRUPTOR|CARTERS?|TAMPAS?|TUBOS?|MANGUEIRAS?|ANEIS|ANEL|ANILHAS?|RADIADORES?|RADIADOR|PERMUTADORES?|PERMUTADOR|VARETAS?|CORREIAS?|CORPOS?|SUPORTES?|VALVULAS?|VEDANTES?|RETENTORES?|RETENTOR|MUDANCAS?|MUDANCA|SUBST\.?|TROCAS?|LAMPADAS?|COLAS?|MASSAS?|SPRAYS?|LIMPEZA|DESENGORDURANTES?|ADITIVOS?|ANTI[\s-]?CONGELANTES?|LAVA[\s-]?VIDROS|PASTILHAS?|DISCOS?|AMORTECEDORES?|VELAS?|MAXILAS?|ROLAMENTOS?|EMBRAIAGEM|EMBRAIAGENS|LIQUIDO\s+(?:DE\s+)?TRAVOES)\b/;
/** SAE oil viscosity grades such as 0W20, 5W-30, 10W40, 75W80, 75W90, 80W90. */
const SAE_VISCOSITY = /\b(?:0|5|10|15|20|25|75|80|85|90)\s*W\s*-?\s*(?:16|20|30|40|50|60|80|85|90|140)\b/;
const EXPLICIT_OIL_TERM = /\b(LUBRIFICANTES?|ATF|DEXRON|MERCON)\b/;

/**
 * Oils that trigger ECOLUB, including imported cans stored under family «Produto» with isOil false
 * (e.g. SAE viscosity grades, descriptions starting with «Óleo…», or explicit ATF/lubricant terms).
 * Never matches ECOLUB itself, services, eco-tax families, or non-oil parts that mention «óleo»
 * (e.g. «BUJÃO DE ÓLEO», «FILTRO DE ÓLEO», «BOMBA DE ÓLEO», «SENSOR NÍVEL ÓLEO», «CARTER DE ÓLEO»).
 */
export function isOilArticle(input: {
  family?: string | null;
  ref?: string | null;
  description?: string | null;
  isOil?: boolean;
}) {
  const ref = (input.ref ?? "").trim().toUpperCase();
  if (ref === ECOLUB_REF) return false;
  const family = stripDiacritics(input.family ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (isServiceArticle({ family: input.family }) || family === "eco taxa" || family === "ecotaxa") {
    return false;
  }
  const text = articleText(input);
  if (NOT_OIL.test(text)) return false;
  if (OIL_FAMILIES.has(family)) return true;
  if (input.isOil) return true;
  if (ref.startsWith("OLEO-") || ref.startsWith("OLEO_")) return true;
  if (SAE_VISCOSITY.test(text)) return true;
  const desc = stripDiacritics(input.description ?? "").toUpperCase().trim();
  if (/^OLEOS?\b/.test(desc)) return true;
  return EXPLICIT_OIL_TERM.test(text);
}

/** Labour and workshop services are not stock, whatever line kind the sheet stored. */
export function isServiceArticle(input: { family?: string | null }) {
  const family = stripDiacritics(input.family ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    family === "servico"
    || family === "servicos"
    || family === "mao de obra"
    || family === "servico externo"
    || family === "servicos externos"
  );
}

/**
 * Litres for the ECOLUB line (0,09 €/L). A can marked «5L» with quantity 1 is 5 litres.
 * A line already sold by the litre (no pack size) uses its quantity.
 */
export function ecolubLitres(input: { description?: string | null; ref?: string | null; quantity: number }) {
  const qty = Number.isFinite(input.quantity) ? input.quantity : 0;
  if (!(qty > 0)) return 0;
  const text = articleText(input);
  const packs = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*L(?:TS?|ITROS?)?\b/g)];
  const raw = packs.at(-1)?.[1];
  if (!raw) return round2(qty);
  const pack = Number(raw.replace(",", "."));
  if (!(pack > 0) || pack > 1000) return round2(qty);
  return round2(qty * pack);
}

/** Empty contribuinte is allowed. A filled NIF still has to be valid. */
export function optionalNifError(nif: string) {
  if (!nif) return null;
  return isValidNif(nif) ? null : "NIF inválido.";
}

export function defaultMargin(input: {
  family?: string | null;
  ref?: string | null;
  description?: string | null;
  isOil?: boolean;
}) {
  const ref = (input.ref ?? "").toUpperCase();
  const family = input.family ?? "";
  const prices = readPriceSettings();
  if (ref === ECOLUB_REF || family === "Eco Taxa") return 0;
  if (isOilArticle(input)) return prices.oilMargin;
  return prices.productMargin;
}

export function defaultMinStock(input: {
  family?: string | null;
  ref?: string | null;
  description?: string | null;
  isOil?: boolean;
}) {
  const ref = (input.ref ?? "").toUpperCase();
  const family = input.family ?? "";
  if (ref === ECOLUB_REF || family === "Eco Taxa") return 0;
  if (isOilArticle(input)) return 8;
  return 2;
}

export function salePrice(cost: number, marginPercent: number) {
  return round2(cost * (1 + marginPercent / 100));
}

/**
 * Unit price (without IVA) for a margin typed on an obra line. Not rounded to cents: it keeps up to 6 decimals
 * (like any unit price on the sheet), so the margin shown for the line is exactly the one typed (11 % → 11,00).
 * Line totals, obra totals and IVA still round like the invoicing program (see lineAmounts / sumTotals).
 * Stock articles and purchases keep using salePrice (cents).
 */
export function priceFromMargin(cost: number, marginPercent: number) {
  return roundPrice(cost * (1 + marginPercent / 100));
}

export function marginFromCost(cost: number, price: number) {
  if (!(cost > 0)) return 0;
  return round2((price / cost - 1) * 100);
}

export function latestEntryCost(entries: Array<{ date: string; createdAt?: string; cost: number }>) {
  if (!entries.length) return null;
  const latest = [...entries].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
  }).at(-1);
  return latest ? latest.cost : null;
}

export function prefillUnitCost(article: { costPrice: number; lastCost?: number | null }) {
  return article.lastCost ?? article.costPrice;
}

export function priceWithVat(net: number, vatRate = DEFAULT_VAT) {
  return round2(net * (1 + vatRate / 100));
}

export function ecolubAmount(litres: number, rate = ECOLUB_UNIT_COST) {
  return round2(litres * rate);
}

export type MoneyLine = {
  quantity: number;
  unitPrice: number;
  unitCost: number;
  vatRate: number;
  discountPercent?: number;
};

export type LineTotals = {
  base: number;
  vat: number;
  total: number;
  margin: number;
};

/** Unit prices keep up to 6 decimals (like Keymaster: 12,265 · 40,077465). */
export function roundPrice(value: number) {
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
}

/** Half-up to the cent on the exact value (27,675 → 27,68), immune to binary float noise. */
export function roundCents(value: number) {
  const sign = value < 0 ? -1 : 1;
  const micro = Math.round(Math.abs(value) * 1e6);
  return (sign * Math.floor((micro + 5000) / 10000)) / 100;
}

/**
 * Same rounding as the invoicing program (checked on 2026/376 and 2026/377):
 * line base = qty × price × (1 − disc) (unit price precision kept), line total = round(base × (1 + rate), 2),
 * line IVA = line total − round(base, 2). Document base = Σ round(line base, 2), total = Σ line totals,
 * IVA = total − base.
 */
export function lineAmounts(line: MoneyLine): LineTotals {
  const discount = Math.min(100, Math.max(0, line.discountPercent ?? 0));
  const netUnit = line.unitPrice * (1 - discount / 100);
  const base = roundPrice(line.quantity * netUnit);
  const total = roundCents(roundPrice((base * (100 + line.vatRate)) / 100));
  return {
    base,
    vat: roundCents(total - roundCents(base)),
    total,
    margin: round2((netUnit - line.unitCost) * line.quantity),
  };
}

export function sumTotals(lines: MoneyLine[]): LineTotals {
  let base = 0;
  let total = 0;
  let margin = 0;
  for (const line of lines) {
    const totals = lineAmounts(line);
    base += roundCents(totals.base);
    total += totals.total;
    margin += totals.margin;
  }
  const roundedBase = round2(base);
  const roundedTotal = round2(total);
  return { base: roundedBase, vat: round2(roundedTotal - roundedBase), total: roundedTotal, margin: round2(margin) };
}

/** Previous document sum, kept for purchases: bases are not rounded per line. */
export function sumTotalsUnroundedLines(lines: MoneyLine[]): LineTotals {
  let base = 0;
  let vat = 0;
  let margin = 0;
  for (const line of lines) {
    const totals = lineAmounts(line);
    base += totals.base;
    vat += round2(totals.base * (line.vatRate / 100));
    margin += totals.margin;
  }
  const roundedBase = round2(base);
  const roundedVat = round2(vat);
  return { base: roundedBase, vat: roundedVat, total: round2(roundedBase + roundedVat), margin: round2(margin) };
}

export function nextCost(oldQty: number, oldCost: number, addQty: number, addCost: number) {
  if (addQty <= 0) return round2(oldCost);
  if (oldQty <= 0) return round2(addCost);
  return round2((oldQty * oldCost + addQty * addCost) / (oldQty + addQty));
}

export function stockDelta(documentType: string, quantity: number) {
  const qty = Math.abs(quantity);
  if (documentType === "Nota de crédito") return -qty;
  return qty;
}

export type PurchaseHeader = {
  date: string;
  supplierId: string;
  documentType: string;
  invoiceNumber: string;
  paymentMethod: string;
};

export function inheritedPurchaseHeader(today: string, previous?: PurchaseHeader): PurchaseHeader {
  return {
    date: previous?.date || today,
    supplierId: previous?.supplierId ?? "",
    documentType: previous?.documentType || "Fatura",
    invoiceNumber: previous?.invoiceNumber ?? "",
    paymentMethod: previous?.paymentMethod || "Transferência",
  };
}

export function parseDecimal(input: string) {
  const trimmed = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function isRedirectError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    String((error as { digest?: string }).digest).startsWith("NEXT_REDIRECT")
  );
}
