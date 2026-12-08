import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, sectionFor, visibleSections } from "@/lib/home-board";
import type { Assignment } from "@/lib/workshop-ops";

const techs = [{ id: "u-joao", name: "João" }, { id: "u-bernardo", name: "Bernardo" }];
const ids = new Set(techs.map((item) => item.id));
const order = (id: string, status = "em_curso") => ({ id, status });

test("sections follow the technician list, then Aguarda técnico / material / Teste de estrada / verificação", () => {
  const board = buildBoard([], [], techs);
  assert.deepEqual(board.map((section) => section.title), ["João", "Bernardo", "Aguarda técnico", "Aguarda material", "Teste de estrada", "Aguarda verificação"]);
  const other = buildBoard([], [], [{ id: "x", name: "Rui" }]);
  assert.deepEqual(other.map((section) => section.title), ["Rui", "Aguarda técnico", "Aguarda material", "Teste de estrada", "Aguarda verificação"]);
});

test("precedence: waiting overrides the technician; no technician means Aguarda técnico", () => {
  assert.equal(sectionFor("", "u-joao", ids), "tecnico:u-joao");
  assert.equal(sectionFor("", "", ids), "aguarda_tecnico");
  assert.equal(sectionFor("", "u-gone", ids), "aguarda_tecnico");
  assert.equal(sectionFor("material", "u-joao", ids), "aguarda_material");
  assert.equal(sectionFor("verificacao", "u-joao", ids), "aguarda_verificacao");
  assert.equal(sectionFor("verificacao", "", ids), "aguarda_verificacao");
  assert.equal(sectionFor("tecnico", "u-joao", ids), "aguarda_tecnico");
  assert.equal(sectionFor("estrada", "u-joao", ids), "teste_estrada");
  assert.equal(sectionFor("estrada", "", ids), "teste_estrada");
});

test("obras land in the right sections, old rows without waiting still work", () => {
  const assignments: Assignment[] = [
    { orderId: "a", userId: "u-joao", position: 0 },
    { orderId: "b", userId: "u-bernardo", position: 0 },
    { orderId: "c", userId: "u-joao", position: 1, waiting: "verificacao" },
    { orderId: "d", userId: "", position: 0, waiting: "material" },
  ];
  const board = buildBoard([order("a"), order("b"), order("c"), order("d"), order("e"), order("f", "aberta")], assignments, techs);
  const ids = (key: string) => board.find((section) => section.key === key)!.rows.map((row) => row.id);
  assert.deepEqual(ids("tecnico:u-joao"), ["a"]);
  assert.deepEqual(ids("tecnico:u-bernardo"), ["b"]);
  assert.deepEqual(ids("aguarda_verificacao"), ["c"]);
  assert.deepEqual(ids("aguarda_material"), ["d"]);
  assert.deepEqual(ids("aguarda_tecnico"), ["e", "f"]);
});

test("closed processes are kept visible in their own last section", () => {
  const board = buildBoard([order("g", "concluida")], [], techs);
  assert.equal(board.at(-1)!.key, "fechadas");
  assert.deepEqual(board.at(-1)!.rows.map((row) => row.id), ["g"]);
});

test("Teste de estrada sits between Aguarda material and Aguarda verificação", () => {
  const assignments: Assignment[] = [
    { orderId: "m", userId: "u-joao", position: 0, waiting: "material" },
    { orderId: "r", userId: "u-bernardo", position: 0, waiting: "estrada" },
    { orderId: "v", userId: "", position: 0, waiting: "verificacao" },
  ];
  const board = buildBoard([order("m"), order("r"), order("v")], assignments, techs);
  const keys = board.map((section) => section.key);
  assert.ok(keys.indexOf("aguarda_material") < keys.indexOf("teste_estrada"));
  assert.ok(keys.indexOf("teste_estrada") < keys.indexOf("aguarda_verificacao"));
  assert.deepEqual(board.find((section) => section.key === "teste_estrada")!.rows.map((row) => row.id), ["r"]);
});

test("sections with no obras are not shown (technicians, states and the closed list)", () => {
  const assignments: Assignment[] = [{ orderId: "a", userId: "u-joao", position: 0 }];
  const board = buildBoard([order("a")], assignments, techs);
  assert.deepEqual(visibleSections(board).map((section) => section.key), ["tecnico:u-joao"]);
  assert.deepEqual(visibleSections(buildBoard([], [], techs)), []);
  const withClosed = buildBoard([order("a"), order("g", "concluida")], assignments, techs);
  assert.deepEqual(visibleSections(withClosed).map((section) => section.key), ["tecnico:u-joao", "fechadas"]);
});
