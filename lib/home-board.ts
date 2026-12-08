import { isWaiting, WAITING_LABEL, type Assignment, type Waiting } from "@/lib/workshop-ops";

export type BoardOrder = { id: string; status: string };
export type BoardTechnician = { id: string; name: string };

export type BoardSectionKey = `tecnico:${string}` | "aguarda_tecnico" | "aguarda_material" | "teste_estrada" | "aguarda_verificacao" | "fechadas";

export type BoardSection<T> = { key: BoardSectionKey; title: string; kind: "tecnico" | "espera" | "fechadas"; rows: T[] };

/**
 * Where an obra sits on the home page.
 * - A waiting state always wins over the technician grouping («Aguarda verificação» counts even with a technician).
 * - No waiting state: the obra is under its technician, or in «Aguarda técnico» when it has none (or the technician is
 *   no longer an active technician).
 */
export function sectionFor(waiting: Waiting | "" | undefined, technicianId: string, technicianIds: Set<string>): BoardSectionKey {
  if (waiting === "verificacao") return "aguarda_verificacao";
  if (waiting === "material") return "aguarda_material";
  if (waiting === "estrada") return "teste_estrada";
  if (waiting === "tecnico") return "aguarda_tecnico";
  if (technicianId && technicianIds.has(technicianId)) return `tecnico:${technicianId}`;
  return "aguarda_tecnico";
}

/** Groups rows in the order: one section per technician, Aguarda técnico, Aguarda material, Teste de estrada, Aguarda verificação. */
export function buildBoard<T extends BoardOrder>(
  rows: T[],
  assignments: Assignment[],
  technicians: BoardTechnician[],
): Array<BoardSection<T>> {
  const technicianIds = new Set(technicians.map((item) => item.id));
  const byOrder = new Map(assignments.map((item) => [item.orderId, item]));
  const sections: Array<BoardSection<T>> = [
    ...technicians.map((item): BoardSection<T> => ({ key: `tecnico:${item.id}`, title: item.name, kind: "tecnico", rows: [] })),
    { key: "aguarda_tecnico", title: WAITING_LABEL.tecnico, kind: "espera", rows: [] },
    { key: "aguarda_material", title: WAITING_LABEL.material, kind: "espera", rows: [] },
    { key: "teste_estrada", title: WAITING_LABEL.estrada, kind: "espera", rows: [] },
    { key: "aguarda_verificacao", title: WAITING_LABEL.verificacao, kind: "espera", rows: [] },
  ];
  const fechadas: BoardSection<T> = { key: "fechadas", title: "Processo fechado, por faturar", kind: "fechadas", rows: [] };
  const index = new Map(sections.map((section) => [section.key, section]));
  for (const row of rows) {
    if (row.status === "concluida") {
      fechadas.rows.push(row);
      continue;
    }
    const assignment = byOrder.get(row.id);
    const waiting = isWaiting(assignment?.waiting) ? assignment.waiting : "";
    const key = sectionFor(waiting, assignment?.userId ?? "", technicianIds);
    index.get(key)!.rows.push(row);
  }
  return fechadas.rows.length ? [...sections, fechadas] : sections;
}

/** Sections that have at least one obra: a section with no obras (technician or state) is not shown on the home page. */
export function visibleSections<T>(sections: Array<BoardSection<T>>): Array<BoardSection<T>> {
  return sections.filter((section) => section.rows.length > 0);
}
