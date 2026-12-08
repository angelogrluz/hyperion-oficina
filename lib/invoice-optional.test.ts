import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSUMIDOR_FINAL, consumerLimitError } from "@/lib/consumidor";
import { nextObraNumber } from "@/lib/obra-number";
import { pointerLockIsStuck } from "@/lib/pointer-guard";

const line = (unitPrice: number, quantity = 1) => ({ quantity, unitPrice, vatRate: 23 });

test("a final consumer without a vehicle can be invoiced up to the legal limit", () => {
  assert.equal(consumerLimitError(null, [line(1)]), null);
  assert.equal(consumerLimitError({ nif: CONSUMIDOR_FINAL.nif, name: "Consumidor final" }, [line(500)]), null);
  assert.equal(consumerLimitError({ nif: "", name: "" }, [line(800, 1)]), null); // 984,00 € with IVA
});

test("above the limit a final consumer must be identified", () => {
  assert.match(consumerLimitError(null, [line(813.01)]) ?? "", /Acima de 1\.000/);
  assert.match(consumerLimitError({ nif: "999999990", name: "Consumidor final" }, [line(1000)]) ?? "", /identificado/);
  // A client with a NIF, or a named client with a full address, is identified.
  assert.equal(consumerLimitError({ nif: "271777907", name: "Marian Pop" }, [line(2000)]), null);
  assert.equal(consumerLimitError({ nif: "", name: "Vitorino", address: "Rua A", city: "Faro", postalCode: "8000-001" }, [line(2000)]), null);
  assert.ok(consumerLimitError({ nif: "", name: "Vitorino", address: "", city: "", postalCode: "" }, [line(2000)]));
});

test("new obra numbers continue the loaded ones, in the same format", () => {
  const loaded = Array.from({ length: 357 }, (_, index) => `2026/${index + 1}`);
  assert.equal(nextObraNumber([...loaded, "OR-2026-0002"], 2026), "2026/358");
  assert.equal(nextObraNumber([...loaded, "2026/358"], 2026), "2026/359");
  assert.equal(nextObraNumber(["2026/357", "2026/357_1", "HIST-2026/360"], 2026), "2026/361");
  // The test workshop keeps counting above its own test obras (OR-2026-9008 → 9009), and a new year restarts.
  assert.equal(nextObraNumber(["OR-2026-9001", "OR-2026-9008"], 2026), "2026/9009");
  assert.equal(nextObraNumber(loaded, 2027), "2027/1");
});

test("the page is only considered blocked when no dialog is open", () => {
  assert.equal(pointerLockIsStuck("none", 0), true);
  assert.equal(pointerLockIsStuck("none", 1), false);
  assert.equal(pointerLockIsStuck("", 0), false);
});
