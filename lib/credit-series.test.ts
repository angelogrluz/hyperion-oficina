import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

// The series choice lives inside the edge function (a single Deno file): load that block and test it as it is.
const source = readFileSync("supabase/functions/moloni/index.ts", "utf8");
const block = source.slice(source.indexOf("// BEGIN credit-series"), source.indexOf("// END credit-series"));
const dir = mkdtempSync(join(tmpdir(), "series-"));
const file = join(dir, "series.ts");
writeFileSync(file, `${block}\nexport { pickCreditSeries };\n`);
type Pick = (sets: Array<Record<string, unknown>>, chosen: string, accepted: string[], year: string) => { id?: string; error?: string };
let loaded: Pick | null = null;
async function pick(...args: Parameters<Pick>) {
  loaded ??= ((await import(pathToFileURL(file).href)) as { pickCreditSeries: Pick }).pickCreditSeries;
  return loaded(...args);
}

const sets = [
  { document_set_id: 985805, name: "FT2026" },
  { document_set_id: 985757, name: "FR2026" },
  { document_set_id: 987147, name: "NC2026" },
  { document_set_id: 987148, name: "NC2025" },
];

test("the workshop's choice wins when the series still exists", async () => {
  assert.deepEqual(await pick(sets, "987148", [], "2026"), { id: "987148" });
});

test("never falls back to the invoice series", async () => {
  const result = await pick([{ document_set_id: 985805, name: "FT2026" }], "", [], "2026");
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /Série de notas de crédito/);
});

test("the accepted series learned from a refusal are used, the current year preferred", async () => {
  assert.deepEqual(await pick(sets, "", ["987147", "987148"], "2026"), { id: "987147" });
});

test("a single series named for credit notes is picked by itself", async () => {
  assert.deepEqual(await pick([...sets.slice(0, 2), { document_set_id: 5, name: "Notas de crédito" }], "", [], "2026"), { id: "5" });
});

test("two candidates of the same year ask the workshop to choose and list them", async () => {
  const result = await pick([...sets, { document_set_id: 9, name: "NC2026B" }], "", [], "2026");
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /NC2026/);
});

test("a removed chosen series is reported", async () => {
  const result = await pick(sets, "123", [], "2026");
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /já não existe/);
});
