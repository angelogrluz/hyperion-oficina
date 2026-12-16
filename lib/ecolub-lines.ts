import { ECOLUB_REF } from "@/lib/domain";

type EcolubLine = {
  key: string;
  ref: string;
  description: string;
  quantity: string;
  unitPrice: string;
  unitCost: string;
  discount: string;
  vatRate: string;
  note: string;
  kind: string;
  articleId: string | null;
  stockEntry?: unknown;
};

/**
 * One automatic ECOLUB line (note «eco:<oil line>») per oil, at the given rate and 0% margin.
 * A manual ECOLUB line is left alone and replaces the automatic ones.
 * Deleting the oil removes its automatic line.
 */
export function reconcileEcolubLines<T extends EcolubLine>(
  lines: T[],
  options: {
    rate: number;
    description: string;
    articleId: string | null;
    isOil: (line: T) => boolean;
    quantityFor: (line: T) => string;
  },
): T[] {
  const isAuto = (line: T) => line.ref.toUpperCase() === ECOLUB_REF && line.note.startsWith("eco:");
  const manual = lines.some((line) => line.ref.toUpperCase() === ECOLUB_REF && !line.note.startsWith("eco:"));
  if (manual) {
    const kept = lines.filter((line) => !isAuto(line));
    return kept.length === lines.length ? lines : (kept as T[]);
  }
  const pool = lines.filter(isAuto);
  const used = new Set<string>();
  const price = String(options.rate).replace(".", ",");
  const next: T[] = [];
  for (const line of lines) {
    if (isAuto(line)) continue;
    next.push(line);
    if (!options.isOil(line)) continue;
    const claimed = pool.find((item) => item.note === `eco:${line.key}` && !used.has(item.key))
      ?? pool.find((item) => !used.has(item.key));
    const eco = {
      ...(claimed ?? {}),
      key: claimed?.key ?? crypto.randomUUID(),
      kind: "peca",
      description: options.description,
      quantity: options.quantityFor(line),
      unitPrice: price,
      unitCost: price,
      discount: "0",
      vatRate: "23",
      note: `eco:${line.key}`,
      articleId: options.articleId ?? claimed?.articleId ?? null,
      ref: ECOLUB_REF,
      stockEntry: null,
    } as T;
    if (claimed) used.add(claimed.key);
    next.push(eco);
  }
  const same = next.length === lines.length && next.every((line, index) => {
    const previous = lines[index];
    return Boolean(previous)
      && previous.key === line.key
      && previous.quantity === line.quantity
      && previous.unitPrice === line.unitPrice
      && previous.unitCost === line.unitCost
      && previous.note === line.note
      && previous.ref === line.ref;
  });
  return same ? lines : next;
}
