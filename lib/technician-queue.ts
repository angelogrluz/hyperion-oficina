import type { Assignment } from "@/lib/workshop-ops";

/**
 * Obras a technician sees in Modo oficina, in the order they were put in.
 *
 * The list is built from the technician assignments, and an assignment is never removed when an obra is closed or
 * invoiced (in the app, with «Marcar como faturada (externa)», or by the history import). So the obra status decides:
 * only obras that are still open (aberta, em_curso…) are listed. «concluida» (processo fechado, por faturar) is left
 * out, the same way the home page takes it out of the technician's section and puts it in «Processo fechado, por
 * faturar». An assignment whose obra no longer exists is left out too.
 */
export function isOpenForTechnician(order: { status: string; invoiceNumber?: string | null } | undefined): boolean {
  if (!order) return false;
  if (order.status === "faturada" || order.status === "concluida") return false;
  if (order.invoiceNumber) return false;
  return true;
}

export function technicianQueue<T extends { id: string; status: string; invoiceNumber?: string | null }>(
  assignments: Assignment[],
  userId: string,
  orders: T[],
  /** Obra this technician has an open work log on: it stays listed even if its status would hide it, so the running obra can be opened and stopped. */
  runningOrderId = "",
): Assignment[] {
  if (!userId) return [];
  const byId = new Map(orders.map((order) => [order.id, order]));
  const listed = assignments
    .filter((item) => item.userId === userId && isOpenForTechnician(byId.get(item.orderId)))
    .sort((a, b) => a.position - b.position);
  if (runningOrderId && byId.has(runningOrderId) && !listed.some((item) => item.orderId === runningOrderId)) {
    const own = assignments.find((item) => item.userId === userId && item.orderId === runningOrderId);
    listed.unshift(own ?? { orderId: runningOrderId, userId, position: -1 });
  }
  return listed;
}

