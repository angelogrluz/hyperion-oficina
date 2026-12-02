import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { clearSheetDraft, discardNewSheetDraft, readSheetDraft, writeSheetDraft, type SheetDraft } from "./sheet-draft";

const memory = new Map<string, string>();
const storage = {
  getItem(key: string) {
    return memory.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    memory.set(key, value);
  },
  removeItem(key: string) {
    memory.delete(key);
  },
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });

function sample(id: string, extras: Partial<SheetDraft> = {}): SheetDraft {
  return {
    id,
    clientId: "c1",
    vehicleId: "v1",
    plate: "AA-00-AA",
    brand: "FORD",
    model: "FOCUS",
    version: "",
    year: "2018",
    vin: "",
    engine: "",
    engineCode: "",
    oil: "",
    fuel: "Gasóleo",
    km: "120000",
    kmOut: "",
    nextInspection: "",
    nextService: "",
    dateIn: "2026-12-02",
    problem: "Revisão",
    notes: "",
    status: "aberta",
    lines: [{ key: "l1", description: "FILTRO DE OLEO", quantity: "1" }],
    ...extras,
  };
}

afterEach(() => memory.clear());

test("a saved obra's leftover nova draft is dropped when opening Nova ordem", () => {
  writeSheetDraft(sample("nova"));
  assert.equal(readSheetDraft("nova")?.lines.length, 1);
  assert.equal(readSheetDraft("nova")?.clientId, "c1");
  discardNewSheetDraft();
  assert.equal(readSheetDraft("nova"), null);
});

test("an unsaved draft of an existing obra is kept until that obra is opened unchanged or cleared", () => {
  writeSheetDraft(sample("obra-1", { problem: "Ainda não gravado" }));
  assert.equal(readSheetDraft("obra-1")?.problem, "Ainda não gravado");
  assert.equal(readSheetDraft("nova"), null);
  clearSheetDraft("obra-1");
  assert.equal(readSheetDraft("obra-1"), null);
});
