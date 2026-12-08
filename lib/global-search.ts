import { matchClients, type SearchableClient, type SearchableVehicle } from "@/lib/client-search";
import { normalizeSearch, plateKey } from "@/lib/domain";

export type SearchGroup = "clientes" | "faturas" | "obras" | "viaturas";

export type SearchHit = {
  group: SearchGroup;
  id: string;
  href: string;
  title: string;
  detail: string;
  score: number;
};

export type SearchableOrder = {
  id: string;
  number: string;
  invoiceNumber: string | null;
  quoteNumber?: string | null;
  quoteId?: string | null;
  problem?: string;
  clientId: string | null;
  vehicleId: string | null;
};

export type SearchableQuote = {
  id: string;
  number: string;
  problem?: string;
  clientId: string;
  vehicleId: string;
};

export type SearchableCreditNote = {
  id: string;
  orderId: string;
  number: string;
  invoiceNumber: string;
  total?: number;
};

export type SearchCatalog = {
  clients: SearchableClient[];
  vehicles: Array<SearchableVehicle & { id: string; brand?: string; model?: string }>;
  orders: SearchableOrder[];
  quotes?: SearchableQuote[];
  creditNotes?: SearchableCreditNote[];
};

export const SEARCH_GROUP_LABELS: Record<SearchGroup, string> = {
  clientes: "Clientes",
  faturas: "Faturas",
  obras: "Obras",
  viaturas: "Viaturas",
};

const GROUP_ORDER: SearchGroup[] = ["faturas", "obras", "clientes", "viaturas"];

function compact(value: string) {
  return normalizeSearch(value).replace(/[\s._-]+/g, "");
}

/** Document/obra number keys: full compact form, without a leading label (FT, OR, …), and the trailing number. */
export function documentKeys(value: string): string[] {
  const raw = compact(value).replace(/^teste/, "");
  if (!raw) return [];
  const keys = new Set<string>([raw]);
  const withoutLabel = raw.replace(/^[a-z]+/, "");
  if (withoutLabel) keys.add(withoutLabel);
  const tail = raw.match(/(\d+)$/);
  if (tail) keys.add(tail[1]);
  return [...keys];
}

export function scoreDocumentNumber(number: string, query: string): number {
  const q = compact(query).replace(/^teste/, "");
  if (!q) return 0;
  const n = compact(number).replace(/^teste/, "");
  if (!n) return 0;
  if (n === q) return 100;
  // «NCM2026/25» is not «FT2026/25»: two different labels are two different documents. A number without any label
  // (an obra «2026/25») can still match, but never ranks as an exact hit.
  const qLabel = q.match(/^[a-z]+/)?.[0] ?? "";
  const nLabel = n.match(/^[a-z]+/)?.[0] ?? "";
  if (qLabel && nLabel && qLabel !== nLabel) return 0;
  const cap = qLabel && !nLabel ? 80 : 100;
  return Math.min(cap, scoreByKeys(number, n, q, query));
}

function scoreByKeys(number: string, n: string, q: string, query: string): number {
  const nKeys = documentKeys(number);
  const qKeys = documentKeys(query);
  if (nKeys.some((key) => key === q)) return 95;
  if (qKeys.some((key) => key.length >= 2 && n === key)) return 90;
  if (n.endsWith(q) && q.length >= 2) return 85;
  if (n.includes(q) && q.length >= 2) return 70;
  if (q.length >= 2 && qKeys.some((key) => nKeys.includes(key) && key.length >= 2)) return 80;
  return 0;
}

function clientName(clients: SearchableClient[], id: string | null) {
  if (!id) return "";
  return clients.find((client) => client.id === id)?.name ?? "";
}

function vehiclePlate(vehicles: SearchCatalog["vehicles"], id: string | null) {
  if (!id) return "";
  return vehicles.find((vehicle) => vehicle.id === id)?.plate ?? "";
}

function limitHits(hits: SearchHit[], limit: number) {
  return hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "pt", { numeric: true })).slice(0, limit);
}

/**
 * Grouped results for the global search bar: invoices (and other numbered documents),
 * obras, clients, and vehicles (matrículas). A query such as «FT2026/12», «2026/12»
 * or just «12» finds the matching documents; a plate finds the vehicle.
 */
export function searchWorkshop(catalog: SearchCatalog, query: string, limitPerGroup = 8): SearchHit[] {
  const typed = query.trim();
  if (!typed) return [];

  const clients = limitHits(
    matchClients(catalog.clients, typed, catalog.vehicles, limitPerGroup).map((client, index) => ({
      group: "clientes" as const,
      id: client.id,
      href: `/clientes/${client.id}`,
      title: client.name,
      detail: [client.nif, client.phone].filter(Boolean).join(" · "),
      score: 100 - index,
    })),
    limitPerGroup,
  );

  const invoices: SearchHit[] = [];
  for (const order of catalog.orders) {
    if (!order.invoiceNumber) continue;
    const score = scoreDocumentNumber(order.invoiceNumber, typed);
    if (!score) continue;
    const plate = vehiclePlate(catalog.vehicles, order.vehicleId);
    invoices.push({
      group: "faturas",
      id: `fat:${order.id}`,
      href: `/ordens/${order.id}/fatura`,
      title: order.invoiceNumber,
      detail: [order.number, clientName(catalog.clients, order.clientId), plate].filter(Boolean).join(" · "),
      score,
    });
  }
  for (const quote of catalog.quotes ?? []) {
    const score = scoreDocumentNumber(quote.number, typed);
    if (!score) continue;
    const order = catalog.orders.find((item) => item.quoteId === quote.id);
    invoices.push({
      group: "faturas",
      id: `orc:${quote.id}`,
      href: order ? `/ordens/${order.id}/orcamento` : "/orcamentos",
      title: quote.number,
      detail: ["Orçamento", clientName(catalog.clients, quote.clientId)].filter(Boolean).join(" · "),
      score: Math.max(1, score - 5),
    });
  }

  for (const note of catalog.creditNotes ?? []) {
    const score = scoreDocumentNumber(note.number, typed);
    if (!score) continue;
    const order = catalog.orders.find((item) => item.id === note.orderId);
    invoices.push({
      group: "faturas",
      id: `nc:${note.id}`,
      href: `/ordens/${note.orderId}/nota-credito/${note.id}`,
      title: note.number,
      detail: ["Nota de crédito", note.invoiceNumber ? `fatura ${note.invoiceNumber}` : "", order?.number, order ? clientName(catalog.clients, order.clientId) : ""].filter(Boolean).join(" · "),
      score: Math.max(1, score - 2),
    });
  }

  const obras: SearchHit[] = [];
  for (const order of catalog.orders) {
    const score = scoreDocumentNumber(order.number, typed);
    if (!score) continue;
    const plate = vehiclePlate(catalog.vehicles, order.vehicleId);
    obras.push({
      group: "obras",
      id: `obra:${order.id}`,
      href: `/ordens/${order.id}`,
      title: order.number,
      detail: [order.invoiceNumber, clientName(catalog.clients, order.clientId), plate, order.problem].filter(Boolean).join(" · "),
      score,
    });
  }

  const plateQuery = plateKey(typed);
  const viaturas: SearchHit[] = [];
  if (plateQuery.length >= 2) {
    for (const vehicle of catalog.vehicles) {
      const plate = plateKey(vehicle.plate);
      let score = 0;
      if (plate === plateQuery) score = 100;
      else if (plate.startsWith(plateQuery) && plateQuery.length >= 3) score = 90;
      else if (plate.includes(plateQuery) && plateQuery.length >= 3) score = 70;
      if (!score) continue;
      const owner = clientName(catalog.clients, vehicle.clientId);
      viaturas.push({
        group: "viaturas",
        id: vehicle.id,
        href: vehicle.clientId ? `/clientes/${vehicle.clientId}` : "/viaturas",
        title: vehicle.plate,
        detail: [vehicle.brand, vehicle.model, owner].filter(Boolean).join(" · "),
        score,
      });
    }
  }

  const groups: Record<SearchGroup, SearchHit[]> = {
    faturas: limitHits(invoices, limitPerGroup),
    obras: limitHits(obras, limitPerGroup),
    clientes: clients,
    viaturas: limitHits(viaturas, limitPerGroup),
  };

  const ordered = GROUP_ORDER.flatMap((group) => groups[group]);
  // With an exact document number among the hits, the look-alikes (same digits, other label) are noise.
  const exact = ordered.some((hit) => hit.group !== "clientes" && hit.group !== "viaturas" && hit.score >= 95);
  return exact ? ordered.filter((hit) => hit.group === "clientes" || hit.group === "viaturas" || hit.score >= 85) : ordered;
}

export function groupSearchHits(hits: SearchHit[]): Array<{ group: SearchGroup; label: string; hits: SearchHit[] }> {
  return GROUP_ORDER.flatMap((group) => {
    const list = hits.filter((hit) => hit.group === group);
    return list.length ? [{ group, label: SEARCH_GROUP_LABELS[group], hits: list }] : [];
  });
}
