import assert from "node:assert/strict";
import test from "node:test";
import { addWorkLog, closeWorkLog, deleteWorkLog, editWorkLog, logDurationMs, recomputeCarried, totalMs } from "./work-log-edit";
import { personMs, workedMs, type WorkLog } from "./workshop-ops";

const NOW = new Date("2026-12-14T15:00:00.000Z").getTime();
const H = 3_600_000;
const iso = (hour: number, minute = 0, day = 14) => new Date(Date.UTC(2026, 11, day, hour, minute)).toISOString();

function row(id: string, userId: string, start: string, end: string | null, carriedMs?: number, targetId = "o1", kind: WorkLog["kind"] = "obra"): WorkLog {
  return { id, userId, kind, targetId, startedAt: start, endedAt: end, ...(carriedMs === undefined ? {} : { carriedMs }) };
}

test("fechar uma picagem esquecida com a hora escolhida", () => {
  const logs = [row("a", "u1", iso(9, 0, 11), null)]; // aberta desde sexta
  const done = closeWorkLog(logs, "a", iso(17, 30, 11), NOW);
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.equal(done.logs[0].endedAt, iso(17, 30, 11));
  assert.equal(totalMs(done.logs, "obra", "o1", NOW), 8.5 * H);
});

test("editar início e fim muda o total da obra", () => {
  const logs = [row("a", "u1", iso(9), iso(10)), row("b", "u2", iso(9), iso(12))];
  const done = editWorkLog(logs, "a", { startedAt: iso(8), endedAt: iso(11, 30) }, NOW);
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.equal(totalMs(done.logs, "obra", "o1", NOW), 3.5 * H + 3 * H);
});

test("apagar uma picagem errada tira-a do total", () => {
  const logs = [row("a", "u1", iso(9), iso(10)), row("b", "u1", iso(11), iso(13))];
  const done = deleteWorkLog(logs, "b");
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.equal(done.logs.length, 1);
  assert.equal(totalMs(done.logs, "obra", "o1", NOW), H);
});

test("o relógio da pessoa (carriedMs) acompanha as correções e bate com o total da obra", () => {
  // Mesma pessoa retoma a obra: 1.ª picagem 1 h, 2.ª picagem 2 h (carregou 1 h), 3.ª 0,5 h (carregou 3 h)
  const logs = [
    row("a", "u1", iso(8), iso(9), 0),
    row("b", "u1", iso(10), iso(12), H),
    row("c", "u1", iso(13), iso(13, 30), 3 * H),
  ];
  // corrigir a 1.ª para 2 h: as seguintes passam a carregar 2 h e 4 h
  const done = editWorkLog(logs, "a", { startedAt: iso(7), endedAt: iso(9) }, NOW);
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.deepEqual(done.logs.map((item) => item.carriedMs), [0, 2 * H, 4 * H]);
  // apagar a do meio: a última passa a carregar só a 1.ª
  const gone = deleteWorkLog(done.logs, "b");
  assert.ok(gone.ok);
  if (!gone.ok) return;
  assert.deepEqual(gone.logs.map((item) => item.carriedMs), [0, 2 * H]);
});

test("workedMs e personMs leem as mesmas linhas depois de corrigir", () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const logs = [row("a", "u1", iso(8), iso(9), 0), row("b", "u1", iso(10), iso(12), H)];
  const done = editWorkLog(logs, "a", { startedAt: iso(7), endedAt: iso(9) }, NOW);
  assert.ok(done.ok);
  if (!done.ok) return;
  store.set("hyperion-oficina-tempos", JSON.stringify(done.logs));
  assert.equal(workedMs("o1", NOW), 4 * H);
  assert.equal(personMs("u1", "obra", "o1", NOW), 4 * H);
});

test("validações: fim antes do início, futuro, sobreposição, dois trabalhos abertos", () => {
  const logs = [row("a", "u1", iso(9), iso(10)), row("b", "u1", iso(11), iso(12)), row("c", "u2", iso(9), null)];
  assert.equal(editWorkLog(logs, "a", { startedAt: iso(10), endedAt: iso(9) }, NOW).ok, false);
  assert.equal(editWorkLog(logs, "a", { startedAt: iso(9), endedAt: iso(16) }, NOW).ok, false); // fim no futuro (agora = 15:00)
  const cross = editWorkLog(logs, "a", { startedAt: iso(9), endedAt: iso(11, 30) }, NOW); // cruza com «b»
  assert.equal(cross.ok, false);
  const reopen = editWorkLog(logs, "a", { startedAt: iso(9), endedAt: null }, NOW);
  assert.equal(reopen.ok, false); // reabrir «a» até agora cruzaria «b»
});

test("reabrir só se a pessoa não tiver outra picagem aberta", () => {
  const logs = [row("a", "u1", iso(9), iso(10)), row("c", "u1", iso(13), null)];
  const res = editWorkLog(logs, "a", { startedAt: iso(9), endedAt: null }, NOW);
  assert.equal(res.ok, false);
});

test("acrescentar uma picagem em falta", () => {
  const logs: WorkLog[] = [];
  const done = addWorkLog(logs, { id: "n", userId: "u1", kind: "obra", targetId: "o1", startedAt: iso(9), endedAt: iso(11) }, NOW);
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.equal(totalMs(done.logs, "obra", "o1", NOW), 2 * H);
  assert.equal(addWorkLog(done.logs, { id: "m", userId: "u1", kind: "obra", targetId: "o2", startedAt: iso(10), endedAt: iso(12) }, NOW).ok, false);
  assert.equal(addWorkLog(done.logs, { id: "m", userId: "", kind: "obra", targetId: "o2", startedAt: iso(12), endedAt: iso(13) }, NOW).ok, false);
});

test("duração de uma picagem aberta conta até agora", () => {
  assert.equal(logDurationMs(row("a", "u1", iso(13), null), NOW), 2 * H);
  assert.deepEqual(recomputeCarried([row("a", "u1", iso(13), null, 5)], "u1", "obra", "o1").map((item) => item.carriedMs), [0]);
});
