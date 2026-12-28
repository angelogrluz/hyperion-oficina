import test from "node:test";
import assert from "node:assert/strict";
import { ecolubLitres, isOilArticle } from "./domain";
import { APPROVAL_COLOR, APPROVAL_LABEL, normalizeApproval } from "./approval";
import {
  CLOSE_REASONS,
  CLOSE_REASON_LABEL,
  canCancelOrder,
  hidesFromHomeBoard,
  readOrderCloseIn,
  setOrderCloseIn,
} from "./order-close";
import {
  collaboratorBalance,
  countWorkingDays,
  deleteVacationIn,
  easterSunday,
  findVacationOverlaps,
  getTechnicianVacationOnDate,
  portugueseHolidays,
  readVacationsIn,
  setVacationAllowanceIn,
  upsertVacationIn,
} from "./vacations";

test("Item 1: isOilArticle triggers ONLY on Óleo/Lubrificante family and ecolubLitres extracts pack litres", () => {
  assert.equal(isOilArticle({ family: "Óleo", ref: "TOTALINEOLL", description: "TOTAL QUARTZ INEO LONG LIFE 5W30 5L" }), true);
  assert.equal(isOilArticle({ family: "Óleos", ref: "X", description: "QUALQUER" }), true);
  assert.equal(isOilArticle({ family: "Lubrificante", ref: "X" }), true);
  assert.equal(isOilArticle({ family: "Lubrificantes", ref: "X" }), true);
  assert.equal(isOilArticle({ family: "Óleo", ref: "ECOLUB", description: "ECOLUB" }), false);
  assert.equal(isOilArticle({ family: "Produto", ref: "5W30", description: "ÓLEO MOTOR 5W30 5L", isOil: true }), false);
  assert.equal(isOilArticle({ family: "Serviço", ref: "MUD", description: "Mudança de óleo" }), false);
  assert.equal(isOilArticle({ family: "Eco Taxa", ref: "ECOLUB", description: "ECOLUB" }), false);

  assert.equal(ecolubLitres({ description: "SYNPOWER XL-III C3 5W30 5LT.", ref: "SYNXL-III", quantity: 1 }), 5);
  assert.equal(ecolubLitres({ description: "MOTUL 7100 20W50 4T 4L", ref: "MT.104104", quantity: 2 }), 8);
  assert.equal(ecolubLitres({ description: "ÓLEO 0.5L", ref: "O05", quantity: 3 }), 1.5);
  assert.equal(ecolubLitres({ description: "ÓLEO 20L BIDÃO", ref: "O20", quantity: 1 }), 20);
  assert.equal(ecolubLitres({ description: "ÓLEO DE TRANSMISSÃO 75W80", ref: "TRANS75W80", quantity: 2.5 }), 2.5);
});

test("Item 2: approval colors map aguarda->amarelo, aprovado->verde, recusado->vermelho", () => {
  assert.equal(APPROVAL_COLOR.aguarda.name, "amarelo");
  assert.equal(APPROVAL_COLOR.aprovado.name, "verde");
  assert.equal(APPROVAL_COLOR.recusado.name, "vermelho");
  assert.ok(APPROVAL_COLOR.aguarda.activeButton.includes("border-b-[5px]"));
  assert.ok(APPROVAL_COLOR.aprovado.activeButton.includes("border-b-[5px]"));
  assert.ok(APPROVAL_COLOR.recusado.activeButton.includes("border-b-[5px]"));
  assert.equal(APPROVAL_COLOR.aprovado.cardClass, "oq-approval-aprovado");
  assert.equal(APPROVAL_COLOR.aguarda.cardClass, "oq-approval-aguarda");
  assert.equal(APPROVAL_COLOR.recusado.cardClass, "oq-approval-recusado");
  assert.equal(APPROVAL_LABEL.aguarda, "Por aprovar");
  assert.equal(normalizeApproval(undefined, "aberta"), "aguarda");
  assert.equal(normalizeApproval("recusado", "em_curso"), "recusado");
});

test("Item 3: Fechar processo persists reason, guards invoiced cancel, and hides cancelled/warranty from Painel", () => {
  assert.deepEqual(CLOSE_REASONS.map((r) => r.value), ["finalizada", "cancelada", "garantia"]);
  assert.equal(CLOSE_REASON_LABEL.garantia, "Garantia");
  assert.equal(canCancelOrder({ invoiced: false }), true);
  assert.equal(canCancelOrder({ invoiced: true }), false);

  let store: Record<string, unknown> = {};
  store = setOrderCloseIn(store, "ord-1", {
    reason: "garantia",
    note: "Peça com defeito",
    closedAt: "2026-12-28T13:00:00.000Z",
  });
  store = setOrderCloseIn(store, "ord-2", {
    reason: "cancelada",
    closedAt: "2026-12-28T13:05:00.000Z",
    stockRestored: true,
  });
  store = setOrderCloseIn(store, "ord-3", {
    reason: "finalizada",
    closedAt: "2026-12-28T13:10:00.000Z",
  });

  const r1 = readOrderCloseIn(store, "ord-1");
  const r2 = readOrderCloseIn(store, "ord-2");
  const r3 = readOrderCloseIn(store, "ord-3");
  assert.equal(r1?.reason, "garantia");
  assert.equal(r1?.note, "Peça com defeito");
  assert.equal(r2?.stockRestored, true);
  assert.equal(hidesFromHomeBoard(r1), true);
  assert.equal(hidesFromHomeBoard(r2), true);
  assert.equal(hidesFromHomeBoard(r3), false);
});

test("Item 4: Mapa de Férias calculates PT holidays, working days, balances, overlaps, and active vacation", () => {
  // Easter 2026 is April 5, 2026 -> Good Friday Apr 3, Corpus Christi Jun 4
  const e2026 = easterSunday(2026);
  assert.equal(e2026.toISOString().slice(0, 10), "2026-04-05");
  const h2026 = portugueseHolidays(2026);
  assert.equal(h2026.get("2026-04-03"), "Sexta-Feira Santa");
  assert.equal(h2026.get("2026-06-04"), "Corpo de Deus");
  assert.equal(h2026.get("2026-04-25"), "Dia da Liberdade");
  assert.equal(h2026.get("2026-12-25"), "Natal");

  // Easter week 2026: Mon Mar 30 to Fri Apr 3 -> 4 working days (Apr 3 is Good Friday!)
  assert.equal(countWorkingDays("2026-03-30", "2026-04-03"), 4);
  // Weekend only -> 0 working days
  assert.equal(countWorkingDays("2026-08-01", "2026-08-02"), 0);
  // Aug 10 (Mon) to Aug 14 (Fri) 2026 -> 5 working days
  assert.equal(countWorkingDays("2026-08-10", "2026-08-14"), 5);

  let raw: Record<string, unknown> = {};
  raw = setVacationAllowanceIn(raw, "tech-1", 2026, { baseDays: 22, carriedOver: 3 });
  raw = upsertVacationIn(raw, { id: "v1", userId: "tech-1", startDate: "2026-08-10", endDate: "2026-08-14", status: "aprovadas" });
  raw = upsertVacationIn(raw, { id: "v2", userId: "tech-1", startDate: "2026-03-30", endDate: "2026-04-03", status: "gozadas" });
  raw = upsertVacationIn(raw, { id: "v3", userId: "tech-2", startDate: "2026-08-12", endDate: "2026-08-18", status: "marcadas" });

  const vs = readVacationsIn(raw);
  const bal = collaboratorBalance(vs, "tech-1", 2026);
  assert.equal(bal.total, 25);
  assert.equal(bal.aprovadas, 5);
  assert.equal(bal.gozadas, 4);
  assert.equal(bal.restantes, 16);

  const overlaps = findVacationOverlaps(vs.entries, ["tech-1", "tech-2"], 2026);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].startDate, "2026-08-12");
  assert.equal(overlaps[0].endDate, "2026-08-14");
  assert.equal(overlaps[0].workingDays, 3);
  assert.deepEqual(overlaps[0].userIds, ["tech-1", "tech-2"]);

  assert.equal(getTechnicianVacationOnDate(vs, "tech-1", "2026-08-12")?.id, "v1");
  assert.equal(getTechnicianVacationOnDate(vs, "tech-1", "2026-08-20"), null);

  raw = deleteVacationIn(raw, "v3");
  assert.equal(findVacationOverlaps(readVacationsIn(raw).entries, ["tech-1", "tech-2"], 2026).length, 0);
});

test("browser/src/main.tsx imports all order-close helpers it calls", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../browser/src/main.tsx", import.meta.url), "utf8");
  for (const sym of ["CLOSE_REASON_LABEL", "hidesFromHomeBoard", "orderClosesSnapshot", "readOrderCloses", "subscribeOrderCloses"]) {
    assert.match(src, new RegExp(`import [^;]*\\b${sym}\\b`), `Missing import for ${sym} in browser/src/main.tsx`);
  }
});
