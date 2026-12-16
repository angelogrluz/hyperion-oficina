import { readRoadTester } from "@/lib/road-test";
import { openLog, readAssignments, readLogs, writeAssignments, writeLogs, type Assignment } from "@/lib/workshop-ops";

export type ServiceDoneResult = {
  stopped: boolean;
  /** Where the obra went: «Teste de estrada» after the repair, «Aguarda verificação» after the road test. */
  to: "estrada" | "verificacao";
  /** Who has the obra now ("" when nobody: «Aguarda verificação», or no road-test user chosen in Definições). */
  assignedTo: string;
};

/**
 * «Serviço terminado» on an obra (Modo oficina).
 *
 * - The obra is still with its technician (not in road test): it leaves that technician's name and goes to
 *   «Teste de estrada», assigned to the user authorized for road tests in Definições (at the end of that user's list).
 *   With no road-test user chosen it goes to «Teste de estrada» with nobody, and the manager assigns it.
 * - The obra is in «Teste de estrada»: the road test is finished, the obra goes to «Aguarda verificação» and leaves
 *   that person's name. If something must be done again, the manager assigns the technician again on the obra sheet.
 *
 * If this person has an open work log on that obra it is stopped now. A work log of this person on another obra or on
 * an internal service, or of another person, is left alone.
 */
export function markServiceDone(
  userId: string,
  orderId: string,
  now = new Date().toISOString(),
  roadTester = readRoadTester(),
): ServiceDoneResult {
  const open = openLog(userId);
  const stopped = Boolean(open && open.kind === "obra" && open.targetId === orderId);
  if (stopped) writeLogs(readLogs().map((item) => (item.id === open!.id ? { ...item, endedAt: now } : item)));

  const items = readAssignments();
  const current = items.find((item) => item.orderId === orderId);
  const rest = items.filter((item) => item.orderId !== orderId);
  if (current?.waiting === "estrada") {
    writeAssignments([...rest, { orderId, userId: "", position: 0, waiting: "verificacao" }]);
    return { stopped, to: "verificacao", assignedTo: "" };
  }
  const position = roadTester ? rest.filter((item) => item.userId === roadTester).length : 0;
  const row: Assignment = { orderId, userId: roadTester, position, waiting: "estrada" };
  writeAssignments([...rest, row]);
  return { stopped, to: "estrada", assignedTo: roadTester };
}
