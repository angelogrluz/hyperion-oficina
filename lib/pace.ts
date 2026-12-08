/**
 * Colour of a worked time against the estimated time («tempo estipulado»).
 * Moved here unchanged from `paceClass` in components/oficina-mode.tsx (Modo oficina table), so the home
 * «Técnicos agora» panel uses exactly the same rule:
 * - no estimate (or <= 0): no colour class (neutral);
 * - elapsed >= estimate: red #d64545;
 * - elapsed >= 90 % of the estimate: amber #b8860b;
 * - otherwise: green #1f9d55.
 */
export function paceClass(elapsed: number, hours: number | null) {
  if (hours == null || hours <= 0) return "";
  const estimate = hours * 3_600_000;
  if (elapsed >= estimate) return "text-[#d64545]";
  if (elapsed >= estimate * 0.9) return "text-[#b8860b]";
  return "text-[#1f9d55]";
}
