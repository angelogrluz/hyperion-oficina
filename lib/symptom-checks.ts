import type { SymptomItem } from "@/lib/browser-cache";

/**
 * Technician view of «Sintomas/Requisitos do Cliente»: the technician can only tick or untick.
 * Returns the obra's list with just the `done` flag of one item flipped; text, ids and order stay as they are,
 * and nothing is added or removed. An unknown id leaves the list unchanged.
 */
export function toggleSymptomDone(items: SymptomItem[], id: string): SymptomItem[] {
  return items.map((item) => (item.id === id ? { ...item, done: !item.done } : item));
}
