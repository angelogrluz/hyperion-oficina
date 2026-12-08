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
// moloniList is only used by creditTypeId; a stub keeps the block self-contained.
writeFileSync(file, `const moloniList = async (_t: string, _p: string, _f: Record<string, string>) => [] as Array<Record<string, any>>;\n${block}\nexport { pickCreditSeries, creditTypeIn };\n`);

type Set = Record<string, unknown>;
type Pick = (sets: Set[], chosen: string, learned: string[], year: string, typeId?: number | null) => { id?: string; error?: string };
let loaded: { pickCreditSeries: Pick; creditTypeIn: (set: Set, typeId: number | null) => boolean | null } | null = null;
async function lib() {
  loaded ??= (await import(pathToFileURL(file).href)) as NonNullable<typeof loaded>;
  return loaded;
}

const NC = 4;
const withNc = (id: number, name: string, ncRegistered: boolean | null): Set => ({
  document_set_id: id,
  name,
  ...(ncRegistered === null ? {} : { document_set_at_codes: ncRegistered ? [{ document_type_id: 1 }, { document_type_id: NC }] : [{ document_type_id: 1 }] }),
});

// Hyperion «Empresa Demonstração»: the program only accepts M2026 and FR2026 for credit notes; NC2026 has no AT registration for them.
const demo = [withNc(985805, "FT2026", false), withNc(987147, "M2026", true), withNc(987148, "FR2026", true), withNc(987234, "NC2026", false)];

test("reads the AT registrations in the shapes the program may use", async () => {
  const { creditTypeIn } = await lib();
  assert.equal(creditTypeIn({ document_set_at_codes: [{ document_type_id: 4 }] }, 4), true);
  assert.equal(creditTypeIn({ document_set_at_codes: [4, 1] }, 4), true);
  assert.equal(creditTypeIn({ document_set_at_codes: { "4": "ABC123", "1": "XYZ" } }, 4), true);
  assert.equal(creditTypeIn({ document_set_at_codes: [{ document_type: { saft_code: "NC" } }] }, null), true);
  assert.equal(creditTypeIn({ document_set_at_codes: [{ document_type_id: 1 }] }, 4), false);
  assert.equal(creditTypeIn({ document_set_at_codes: [] }, 4), false);
  assert.equal(creditTypeIn({ name: "x" }, 4), null);
});

test("the workshop's choice wins when the series still exists", async () => {
  const { pickCreditSeries } = await lib();
  assert.deepEqual(pickCreditSeries(demo, "987147", [], "2026", NC), { id: "987147" });
});

test("a series named NC that is not registered is not picked: the error shows names and ids", async () => {
  const { pickCreditSeries } = await lib();
  const result = pickCreditSeries(demo, "", [], "2026", NC);
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /NC2026 \(987234\)/);
  assert.match(result.error ?? "", /M2026 \(987147\)/);
  assert.match(result.error ?? "", /FR2026 \(987148\)/);
});

test("once NC2026 is registered it is picked by itself", async () => {
  const { pickCreditSeries } = await lib();
  const sets = [...demo.slice(0, 3), withNc(987234, "NC2026", true), withNc(987200, "NC2025", true)];
  assert.deepEqual(pickCreditSeries(sets, "", [], "2026", NC), { id: "987234" });
});

test("never falls back to the invoice series", async () => {
  const { pickCreditSeries } = await lib();
  const result = pickCreditSeries([withNc(985805, "FT2026", false)], "", [], "2026", NC);
  assert.equal(result.id, undefined);
  assert.ok(result.error);
});

test("without AT information the series the program named before, then the NC name, are used", async () => {
  const { pickCreditSeries } = await lib();
  const bare = [withNc(1, "FT2026", null), withNc(2, "NC2026", null), withNc(3, "M2026", null)];
  assert.deepEqual(pickCreditSeries(bare, "", ["3"], "2026"), { id: "3" });
  assert.deepEqual(pickCreditSeries(bare, "", [], "2026"), { id: "2" });
});

test("if the AT list disagrees with what the program accepted, what the program named wins", async () => {
  const { pickCreditSeries } = await lib();
  const odd = [withNc(1, "FT2026", true), withNc(2, "M2026", false)];
  assert.deepEqual(pickCreditSeries(odd, "", ["2"], "2026", NC), { id: "2" });
});

test("two registered NC series of the same year ask the workshop to choose", async () => {
  const { pickCreditSeries } = await lib();
  const sets = [withNc(1, "NC2026", true), withNc(2, "NC2026B", true)];
  const result = pickCreditSeries(sets, "", [], "2026", NC);
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /NC2026B/);
});

test("a removed chosen series is reported", async () => {
  const { pickCreditSeries } = await lib();
  const result = pickCreditSeries(demo, "123", [], "2026", NC);
  assert.equal(result.id, undefined);
  assert.match(result.error ?? "", /já não existe/);
});
