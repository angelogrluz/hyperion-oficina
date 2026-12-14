// Migration of in-progress obras from the previous system, and «Marcar como faturada (externa)».
// Pure functions over the company state: they never call the invoicing program and never touch the network.
// The caller saves the result through the normal company-state save (revision checked on the server).
import { normalizeNif, platesMatch } from "./domain";
import { dateOnly } from "./format";

type Row = { id: string };
export type MigClient = Row & { name: string; nif: string; phone: string; email: string; address: string; postalCode: string; city: string; notes: string; createdAt: string; updatedAt: string };
export type MigVehicle = Row & { clientId: string | null; plate: string; brand: string; model: string; version: string; year: number | null; vin: string; engine: string; km: number; fuel: string; createdAt: string; updatedAt: string; engineCode?: string; oil?: string; nextInspection?: string; nextService?: string };
export type MigOrder = Row & {
  number: string; clientId: string | null; vehicleId: string | null; dateIn: string; dateOut: string | null; km: number; kmOut?: number | null;
  problem: string; status: string; approval?: string; approvalAt?: string | null; notes: string;
  invoiceNumber: string | null; invoiceProvider: string | null; invoiceIssuedAt: string | null; invoiceSimulated: boolean;
  quoteId: string | null; createdAt: string; updatedAt: string;
  [extra: string]: unknown;
};
export type MigLine = Row & { orderId: string | null; quoteId: string | null; kind: string; description: string; quantity: number; unitPrice: number; unitCost: number; discountPercent?: number; vatRate: number; internalNote?: string; articleId: string | null; ref?: string; position: number; stockEntry?: unknown };
export type MigSnapshot = { clients: MigClient[]; vehicles: MigVehicle[]; orders: MigOrder[]; lines: MigLine[] };

export type OrderFieldChange = Partial<Pick<MigOrder, "number" | "approval" | "approvalAt" | "status" | "km" | "problem" | "notes" | "clientId" | "vehicleId">>;

export type ObraMigrationPlan = {
  kind: "oficinaplan-obras-em-curso";
  version: 1;
  preparedAt: string;
  /** Revision of the company state the plan was prepared on (informative: the save itself is revision-checked). */
  baseRevision: number;
  clients: MigClient[];
  vehicles: MigVehicle[];
  create: Array<{ order: MigOrder; lines: MigLine[] }>;
  addLines: Array<{ orderId: string; expectNumber: string; lines: MigLine[] }>;
  setFields: Array<{ orderId: string; expectNumber: string; fields: OrderFieldChange }>;
  markInvoiced: Array<{ orderId: string; expectNumber: string; invoiceNumber: string; issuedOn: string; note?: string }>;
  /** Fills only fields that are empty on an existing vehicle (never overwrites). */
  fillVehicles?: Array<{ vehicleId: string; expectPlate: string; fields: Partial<Omit<MigVehicle, "id" | "plate" | "clientId" | "createdAt" | "updatedAt">> }>;
};

export type MigrationReport = {
  clientsAdded: number;
  vehiclesAdded: number;
  ordersCreated: number;
  linesAdded: number;
  ordersChanged: number;
  ordersInvoiced: number;
  vehiclesFilled: number;
  alreadyDone: string[];
};

export type ExternalInvoiceInput = { invoiceNumber: string; issuedOn: string };

const today = (now: Date) => now.toISOString().slice(0, 10);

/** Checks for «Marcar como faturada (externa)». Returns an error message, or null when the order can be marked. */
export function externalInvoiceProblem(orders: MigOrder[], orderId: string, input: ExternalInvoiceInput, now = new Date(), options: { allowOpen?: boolean } = {}): string | null {
  const order = orders.find((item) => item.id === orderId);
  if (!order) return "Obra não encontrada.";
  if (order.status === "faturada" || order.invoiceNumber) return "Esta obra já tem fatura.";
  if (!options.allowOpen && order.status !== "concluida") return "Só uma obra com o processo fechado pode ser marcada como faturada.";
  const number = input.invoiceNumber.trim();
  if (!number) return "Escreve o número da fatura.";
  if (number.length > 40) return "O número da fatura é demasiado comprido.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issuedOn) || Number.isNaN(dateOnly(input.issuedOn).getTime())) return "Escolhe a data da fatura.";
  if (input.issuedOn > today(now)) return "A data da fatura não pode ser no futuro.";
  if (order.dateIn && input.issuedOn < order.dateIn.slice(0, 10)) return "A data da fatura não pode ser anterior à entrada da obra.";
  const clash = orders.find((item) => item.id !== orderId && (item.invoiceNumber ?? "").trim().toUpperCase() === number.toUpperCase());
  if (clash) return `O número ${number} já está na obra ${clash.number}.`;
  return null;
}

/** Marks the order as invoiced outside the app (no document is issued). Mutates `order`. */
export function applyExternalInvoice(order: MigOrder, input: ExternalInvoiceInput, now = new Date()) {
  const issuedAt = dateOnly(input.issuedOn).toISOString();
  order.status = "faturada";
  order.invoiceNumber = input.invoiceNumber.trim();
  order.invoiceProvider = "importado";
  order.invoiceIssuedAt = issuedAt;
  order.invoiceSimulated = false;
  if (!order.dateOut) order.dateOut = issuedAt;
  order.updatedAt = now.toISOString();
  return order;
}

const usefulNif = (nif: string) => {
  const value = normalizeNif(nif ?? "");
  return value && value !== "999999990" ? value : "";
};

/**
 * Applies the plan to a copy of the state. All or nothing: with any error the original state is returned unchanged.
 * Running it again on a state that already has it changes nothing (every step is matched by id).
 */
export function applyObraMigration<S extends MigSnapshot>(state: S, plan: ObraMigrationPlan, now = new Date()): { state: S; report: MigrationReport; errors: string[] } {
  const errors: string[] = [];
  const report: MigrationReport = { clientsAdded: 0, vehiclesAdded: 0, ordersCreated: 0, linesAdded: 0, ordersChanged: 0, ordersInvoiced: 0, vehiclesFilled: 0, alreadyDone: [] };
  if (plan?.kind !== "oficinaplan-obras-em-curso" || plan.version !== 1) return { state, report, errors: ["Ficheiro de migração desconhecido."] };
  const next = structuredClone(state);
  const stamp = now.toISOString();

  for (const client of plan.clients) {
    if (next.clients.some((item) => item.id === client.id)) { report.alreadyDone.push(`cliente ${client.name}`); continue; }
    const nif = usefulNif(client.nif);
    const clash = nif ? next.clients.find((item) => usefulNif(item.nif) === nif) : undefined;
    if (clash) { errors.push(`O cliente ${client.name} (NIF ${nif}) já existe como ${clash.name}.`); continue; }
    next.clients.push({ ...client });
    report.clientsAdded += 1;
  }
  for (const vehicle of plan.vehicles) {
    if (next.vehicles.some((item) => item.id === vehicle.id)) { report.alreadyDone.push(`viatura ${vehicle.plate}`); continue; }
    const clash = next.vehicles.find((item) => platesMatch(item.plate, vehicle.plate));
    if (clash) { errors.push(`A viatura ${vehicle.plate} já existe.`); continue; }
    if (vehicle.clientId && !next.clients.some((item) => item.id === vehicle.clientId)) { errors.push(`A viatura ${vehicle.plate} aponta para um cliente que não existe.`); continue; }
    next.vehicles.push({ ...vehicle });
    report.vehiclesAdded += 1;
  }

  for (const fill of plan.fillVehicles ?? []) {
    const vehicle = next.vehicles.find((item) => item.id === fill.vehicleId);
    if (!vehicle || !platesMatch(vehicle.plate, fill.expectPlate)) { errors.push(`A viatura ${fill.expectPlate} já não existe.`); continue; }
    const record = vehicle as unknown as Record<string, unknown>;
    const empty = Object.entries(fill.fields).filter(([key, value]) => value != null && value !== "" && (record[key] == null || record[key] === "" || record[key] === 0));
    if (!empty.length) { report.alreadyDone.push(`dados da viatura ${vehicle.plate}`); continue; }
    for (const [key, value] of empty) record[key] = value;
    vehicle.updatedAt = stamp;
    report.vehiclesFilled += 1;
  }

  const orderById = (id: string) => next.orders.find((item) => item.id === id);
  const expect = (id: string, number: string, what: string) => {
    const order = orderById(id);
    if (!order) { errors.push(`${what}: a obra ${number} já não existe.`); return null; }
    return order;
  };
  // Number changes are checked against the final set of numbers, so two obras can swap numbers.
  const finalNumber = new Map<string, string>(next.orders.map((order) => [order.id, order.number]));
  for (const change of plan.setFields) if (change.fields.number) finalNumber.set(change.orderId, change.fields.number);
  for (const item of plan.create) if (!orderById(item.order.id)) finalNumber.set(item.order.id, item.order.number);
  const touched = new Set([...plan.setFields.filter((change) => change.fields.number).map((change) => change.orderId), ...plan.create.map((item) => item.order.id)]);
  const byNumber = new Map<string, string[]>();
  for (const [id, number] of finalNumber) byNumber.set(number, [...(byNumber.get(number) ?? []), id]);
  for (const [number, ids] of byNumber) {
    if (ids.length > 1 && ids.some((id) => touched.has(id))) errors.push(`O número de obra ${number} ficaria repetido.`);
  }

  for (const change of plan.setFields) {
    const order = expect(change.orderId, change.expectNumber, "Alteração");
    if (!order) continue;
    const target = change.fields.number ?? change.expectNumber;
    if (order.number !== change.expectNumber && order.number !== target) { errors.push(`A obra ${change.expectNumber} mudou de número (${order.number}).`); continue; }
    const changed = Object.entries(change.fields).some(([key, value]) => (order as Record<string, unknown>)[key] !== value);
    if (!changed) { report.alreadyDone.push(`campos da obra ${target}`); continue; }
    if (order.status === "faturada") { errors.push(`A obra ${order.number} já está faturada.`); continue; }
    Object.assign(order, change.fields, { updatedAt: stamp });
    report.ordersChanged += 1;
  }

  for (const item of plan.create) {
    if (orderById(item.order.id)) { report.alreadyDone.push(`obra ${item.order.number}`); continue; }
    const { order, lines } = item;
    if (order.clientId && !next.clients.some((client) => client.id === order.clientId)) { errors.push(`Obra ${order.number}: cliente em falta.`); continue; }
    if (order.vehicleId && !next.vehicles.some((vehicle) => vehicle.id === order.vehicleId)) { errors.push(`Obra ${order.number}: viatura em falta.`); continue; }
    if (order.status === "faturada" || order.invoiceNumber) { errors.push(`Obra ${order.number}: uma obra em curso não pode vir faturada.`); continue; }
    if (lines.some((line) => line.orderId !== order.id)) { errors.push(`Obra ${order.number}: há linhas de outra obra.`); continue; }
    if (lines.some((line) => next.lines.some((existing) => existing.id === line.id))) { errors.push(`Obra ${order.number}: linhas repetidas.`); continue; }
    next.orders.push({ ...order });
    next.lines.push(...lines.map((line) => ({ ...line })));
    report.ordersCreated += 1;
    report.linesAdded += lines.length;
  }

  for (const item of plan.addLines) {
    const order = expect(item.orderId, item.expectNumber, "Linhas novas");
    if (!order) continue;
    if (order.status === "faturada") { errors.push(`A obra ${order.number} já está faturada: não se acrescentam linhas.`); continue; }
    const fresh = item.lines.filter((line) => !next.lines.some((existing) => existing.id === line.id));
    if (!fresh.length) { report.alreadyDone.push(`linhas da obra ${order.number}`); continue; }
    if (fresh.some((line) => line.orderId !== order.id)) { errors.push(`Obra ${order.number}: há linhas de outra obra.`); continue; }
    let position = Math.max(-1, ...next.lines.filter((line) => line.orderId === order.id).map((line) => line.position));
    for (const line of fresh) next.lines.push({ ...line, position: (position += 1) });
    order.updatedAt = stamp;
    report.linesAdded += fresh.length;
    report.ordersChanged += 1;
  }

  for (const item of plan.markInvoiced) {
    const order = expect(item.orderId, item.expectNumber, "Fatura externa");
    if (!order) continue;
    if (order.status === "faturada" && order.invoiceNumber === item.invoiceNumber) { report.alreadyDone.push(`fatura ${item.invoiceNumber}`); continue; }
    const problem = externalInvoiceProblem(next.orders, order.id, { invoiceNumber: item.invoiceNumber, issuedOn: item.issuedOn }, now, { allowOpen: true });
    if (problem) { errors.push(`Obra ${order.number}: ${problem}`); continue; }
    applyExternalInvoice(order, { invoiceNumber: item.invoiceNumber, issuedOn: item.issuedOn }, now);
    if (item.note) order.notes = [order.notes.trim(), item.note].filter(Boolean).join("\n");
    report.ordersInvoiced += 1;
  }

  if (errors.length) return { state, report: { ...report, clientsAdded: 0, vehiclesAdded: 0, ordersCreated: 0, linesAdded: 0, ordersChanged: 0, ordersInvoiced: 0, vehiclesFilled: 0 }, errors };
  return { state: next, report, errors };
}
