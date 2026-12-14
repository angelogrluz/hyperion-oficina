import { paceClass } from "@/lib/pace";

/**
 * Colour of a live running time (Painel «Técnicos agora», Modo oficina table «Tempo decorrido»).
 * With an estimated time the pace colours stay (green, amber from 90 %, red from 100 %).
 * Without an estimate (no labour hours on the obra, or an internal service) the running time is green:
 * it is a clock that is running, not a comparison.
 */
export function runningTimeClass(elapsed: number, hours: number | null | undefined) {
  const pace = paceClass(elapsed, hours ?? null);
  return pace || "text-[#1f9d55]";
}
