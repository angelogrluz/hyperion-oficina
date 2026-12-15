import type { Punch } from "@/lib/workshop-ops";

/**
 * Technician names shown on the workshop page (Modo oficina). Only that page is affected: the Painel keeps its technician sections and obra placement.
 * A technician who uses the attendance clock («Picar o ponto», clocksIn) is listed only while clocked in: after the
 * saída they leave the lists instead of showing «Livre», and come back at the next entrada.
 * A technician who does not use the attendance clock is always listed.
 */
export function isClockedIn(userId: string, punches: Punch[]): boolean {
  return punches.some((punch) => punch.userId === userId && !punch.outAt);
}

export function visibleTechnicians<T extends { id: string; clocksIn?: boolean }>(users: T[], punches: Punch[]): T[] {
  return users.filter((user) => !user.clocksIn || isClockedIn(user.id, punches));
}
