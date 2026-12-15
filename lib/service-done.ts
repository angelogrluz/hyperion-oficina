import { openLog, readLogs, setWaiting, writeLogs } from "@/lib/workshop-ops";

/**
 * «Serviço terminado» on an obra (Modo oficina): the obra goes to «Aguarda verificação» on the Painel, and if this
 * technician has an open work log on that obra it is stopped now. A work log of this technician on another obra or on
 * an internal service is left alone.
 */
export function markServiceDone(userId: string, orderId: string, now = new Date().toISOString()): { stopped: boolean } {
  const open = openLog(userId);
  const stopped = Boolean(open && open.kind === "obra" && open.targetId === orderId);
  if (stopped) writeLogs(readLogs().map((item) => (item.id === open!.id ? { ...item, endedAt: now } : item)));
  setWaiting(orderId, "verificacao");
  return { stopped };
}
