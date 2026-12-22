import { round2 } from "@/lib/domain";
import type { StockLink } from "@/lib/stock-entry";

export const CONSUMABLE_GROUPS_KEY = "__gruposConsumiveis";
const STORE = "hyperion-oficina-sintomas";

export type ConsumableGroupItem = {
  articleId: string;
  ref: string;
  description: string;
  quantity: number;
};

export type ConsumableGroup = {
  id: string;
  name: string;
  ref: string;
  fixedPrice: number;
  vatRate: number;
  items: ConsumableGroupItem[];
};

export type ConsumableGroupStockEntry = {
  kind: "consumable_group";
  groupId: string;
  groupName: string;
  items: ConsumableGroupItem[];
};

export type LineStockMeta = StockLink | ConsumableGroupStockEntry | null;

type Store = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isConsumableGroupEntry(value: unknown): value is ConsumableGroupStockEntry {
  return isObject(value) && value.kind === "consumable_group" && Array.isArray(value.items);
}

export function isPurchaseStockLink(value: unknown): value is StockLink {
  return isObject(value) && value.kind !== "consumable_group" && typeof value.purchaseId === "string" && typeof value.purchaseLineId === "string";
}

export function toConsumableGroupEntry(group: ConsumableGroup): ConsumableGroupStockEntry {
  return {
    kind: "consumable_group",
    groupId: group.id,
    groupName: group.name,
    items: group.items.map((item) => ({
      articleId: item.articleId,
      ref: item.ref,
      description: item.description,
      quantity: item.quantity,
    })),
  };
}

function cleanItem(raw: unknown): ConsumableGroupItem | null {
  if (!isObject(raw)) return null;
  const articleId = typeof raw.articleId === "string" ? raw.articleId.trim() : "";
  const quantity = Number(raw.quantity);
  if (!articleId || !Number.isFinite(quantity) || quantity <= 0) return null;
  return {
    articleId,
    ref: typeof raw.ref === "string" ? raw.ref.trim() : "",
    description: typeof raw.description === "string" ? raw.description.trim() : "",
    quantity,
  };
}

function cleanGroup(raw: unknown): ConsumableGroup | null {
  if (!isObject(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!id || !name) return null;
  const fixedPrice = Number(raw.fixedPrice);
  const vatRate = Number(raw.vatRate);
  const items = Array.isArray(raw.items) ? raw.items.map(cleanItem).filter((item): item is ConsumableGroupItem => item !== null) : [];
  return {
    id,
    name,
    ref: typeof raw.ref === "string" && raw.ref.trim() ? raw.ref.trim().toUpperCase() : "CONS",
    fixedPrice: Number.isFinite(fixedPrice) && fixedPrice >= 0 ? fixedPrice : 0,
    vatRate: Number.isFinite(vatRate) && vatRate >= 0 && vatRate <= 100 ? vatRate : 23,
    items,
  };
}

export function readConsumableGroupsIn(store: unknown): ConsumableGroup[] {
  if (!isObject(store)) return [];
  const raw = store[CONSUMABLE_GROUPS_KEY];
  if (!Array.isArray(raw)) return [];
  return raw.map(cleanGroup).filter((item): item is ConsumableGroup => item !== null);
}

export function setConsumableGroupsIn(store: Store, groups: ConsumableGroup[]): Store {
  const next = { ...store };
  if (groups.length) next[CONSUMABLE_GROUPS_KEY] = groups;
  else delete next[CONSUMABLE_GROUPS_KEY];
  return next;
}

export function upsertConsumableGroupIn(store: Store, group: ConsumableGroup): Store {
  const clean = cleanGroup(group);
  if (!clean) return store;
  const list = readConsumableGroupsIn(store);
  const index = list.findIndex((item) => item.id === clean.id);
  const next = index >= 0 ? list.map((item, i) => (i === index ? clean : item)) : [...list, clean];
  return setConsumableGroupsIn(store, next);
}

export function deleteConsumableGroupIn(store: Store, groupId: string): Store {
  const list = readConsumableGroupsIn(store);
  const next = list.filter((item) => item.id !== groupId);
  if (next.length === list.length) return store;
  return setConsumableGroupsIn(store, next);
}

export function consumableGroupUnitCost(
  group: Pick<ConsumableGroup, "items">,
  articles: ReadonlyArray<{ id: string; costPrice: number }>,
): number {
  const byId = new Map(articles.map((article) => [article.id, article.costPrice]));
  const total = group.items.reduce((sum, item) => sum + (byId.get(item.articleId) ?? 0) * item.quantity, 0);
  return round2(total);
}

/** Expands a line's stock requirements: either its direct articleId or all articles in its consumable group. */
export function lineStockItems(line: { articleId?: string | null; quantity: number; stockEntry?: unknown }): Array<{ articleId: string; quantity: number }> {
  if (!Number.isFinite(line.quantity) || line.quantity <= 0) return [];
  if (isConsumableGroupEntry(line.stockEntry)) {
    return line.stockEntry.items
      .filter((item) => item.articleId && item.quantity > 0)
      .map((item) => ({ articleId: item.articleId, quantity: round2(item.quantity * line.quantity) }));
  }
  if (line.articleId) return [{ articleId: line.articleId, quantity: line.quantity }];
  return [];
}

function readStore(): Store {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(next: Store) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORE, JSON.stringify(next));
  window.dispatchEvent(new Event("oficinaplan-settings"));
  if (typeof window !== "undefined") void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite()).catch(() => {});
}

let cachedRaw: string | null = null;
let cachedGroups: ConsumableGroup[] = [];

export function readConsumableGroups(): ConsumableGroup[] {
  if (typeof localStorage === "undefined") return cachedGroups;
  const raw = localStorage.getItem(STORE) ?? "";
  if (raw === cachedRaw) return cachedGroups;
  cachedRaw = raw;
  cachedGroups = readConsumableGroupsIn(readStore());
  return cachedGroups;
}

export function saveConsumableGroup(group: ConsumableGroup) {
  const next = upsertConsumableGroupIn(readStore(), group);
  writeStore(next);
}

export function deleteConsumableGroup(groupId: string) {
  const next = deleteConsumableGroupIn(readStore(), groupId);
  writeStore(next);
}

export function subscribeConsumableGroups(listener: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => listener();
  window.addEventListener("oficinaplan-settings", handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener("oficinaplan-settings", handler);
    window.removeEventListener("storage", handler);
  };
}
