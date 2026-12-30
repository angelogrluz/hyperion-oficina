import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Runs the real browser store offline (demo IndexedDB via fake-indexeddb) and checks the
// sequences of «Dar entrada de stock» on a folha de obra line.
const root = path.resolve(import.meta.dirname, "..");

const harness = String.raw`
import "fake-indexeddb/auto";
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); }, clear: () => mem.clear(), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
globalThis.window = globalThis;
import assert from "node:assert/strict";
const store = await import(${JSON.stringify(path.join(root, "browser/src/store.ts"))});
const results = [];
const check = (name, fn) => Promise.resolve().then(fn).then(() => results.push({ name, ok: true }), (e) => results.push({ name, ok: false, error: String(e && e.stack || e) }));

const supplier = await store.saveSupplierRecord(null, { name: "FORNECEDOR TESTE", nif: "", phone: "", email: "", address: "", notes: "" });
let seq = 0;
async function article(stockQty) {
  seq += 1;
  const ref = "TSTPECA" + seq;
  const r = await store.saveArticleRecord(null, { ref, description: "PECA TESTE " + seq, family: "Produto", costPrice: 10, lastCost: null, marginPercent: 30, vatRate: 23, stockQty, minStock: 0, isOil: false });
  if (!r.ok) throw new Error("article: " + r.error);
  return { id: r.id, ref };
}
async function stock(id) {
  const snap = await store.readSnapshot();
  return snap.articles.find((a) => a.id === id).stockQty;
}
async function lineOf(orderId, lineId) {
  const snap = await store.readSnapshot();
  return snap.lines.find((l) => l.orderId === orderId && l.id === lineId);
}
const partLine = (id, art, extra = {}) => ({ id, kind: "peca", description: art ? "PECA " + art.ref : "PECA SEM ARTIGO", quantity: 1, unitPrice: 20, unitCost: 10, vatRate: 23, articleId: art ? art.id : null, ref: art ? art.ref : "SEMREF", ...extra });
async function saveObra(id, lines) {
  const r = await store.saveOrderRecord(id, { clientId: "", vehicleId: "", dateIn: "2026-12-30", dateOut: "", km: 0, problem: "Teste", notes: "", status: "aberta", lines });
  if (!r.ok) throw new Error("save: " + r.error);
  return r.id;
}
async function entry(lineId, art, invoice, extra = {}) {
  seq += 1;
  const r = await store.commitStockEntryRecord({ ref: art.ref, description: "PECA " + art.ref, quantity: 1, supplierId: supplier.id, invoiceNumber: invoice || "FT-TESTE-" + seq, date: "2026-12-30", cost: 10, vat: 23, family: "Produto", margin: 30, lineId, ...extra });
  if (!r.ok) throw new Error("entry: " + r.error);
  return r;
}

await check("1. linha guardada sem artigo, depois entrada de stock: desconta a linha", async () => {
  const a = await article(0);
  const obra = await saveObra(null, [partLine("s1", null)]);
  assert.equal(await stock(a.id), 0);
  const e = await entry("s1", a);
  assert.equal((await lineOf(obra, "s1")).articleId, a.id, "linha fica associada ao artigo");
  assert.equal(await stock(a.id), 0, "compra +1 e linha -1");
  await saveObra(obra, [partLine("s1", a, { stockEntry: e.link })]);
  assert.equal(await stock(a.id), 0, "guardar outra vez não desconta de novo");
  await entry("s1", a, e.link.invoiceNumber, { purchaseLineId: e.link.purchaseLineId });
  assert.equal(await stock(a.id), 0, "editar a mesma entrada não desconta de novo");
});

await check("2. entrada de stock antes da primeira gravação: só a gravação desconta", async () => {
  const a = await article(0);
  const e = await entry("s2", a);
  assert.equal(await stock(a.id), 1, "a compra entra no stock");
  const obra = await saveObra(null, [partLine("s2", a, { stockEntry: e.link })]);
  assert.equal(await stock(a.id), 0, "a primeira gravação desconta uma vez");
  await saveObra(obra, [partLine("s2", a, { stockEntry: e.link })]);
  assert.equal(await stock(a.id), 0);
});

await check("3. linha já associada e descontada, depois entrada de stock: não mexe", async () => {
  const a = await article(2);
  const obra = await saveObra(null, [partLine("s3", a)]);
  assert.equal(await stock(a.id), 1, "a gravação desconta");
  await entry("s3", a);
  assert.equal(await stock(a.id), 2, "a compra soma 1, sem novo desconto");
  assert.equal((await lineOf(obra, "s3")).articleId, a.id);
});

await check("4. entrada de stock que muda o artigo da linha: passa o stock de um artigo para o outro", async () => {
  const a = await article(3);
  const b = await article(0);
  const obra = await saveObra(null, [partLine("s4", a)]);
  assert.equal(await stock(a.id), 2);
  await entry("s4", b);
  assert.equal((await lineOf(obra, "s4")).articleId, b.id);
  assert.equal(await stock(a.id), 3, "o artigo antigo é reposto");
  assert.equal(await stock(b.id), 0, "o artigo novo entra +1 e sai -1");
});

await check("orçamento: a entrada de stock não desconta linhas de orçamento", async () => {
  const a = await article(0);
  const snap0 = await store.readSnapshot();
  const v0 = snap0.vehicles[0];
  const q = await store.saveQuoteRecord(null, { clientId: v0.clientId || "", vehicleId: v0.id, date: "2026-12-30", validUntil: "", km: 0, problem: "Orçamento teste", notes: "", status: "aberto", lines: [partLine("q1", null)] });
  if (!q.ok) throw new Error("quote: " + q.error);
  await entry("q1", a);
  assert.equal(await stock(a.id), 1);
});

await check("obra cancelada com stock reposto: a entrada de stock não volta a descontar", async () => {
  const a = await article(0);
  const obra = await saveObra(null, [partLine("c1", null)]);
  localStorage.setItem("hyperion-oficina-sintomas", JSON.stringify({ __fechoObras: { [obra]: { reason: "cancelada", closedAt: "2026-12-30T10:00:00.000Z", stockRestored: true } } }));
  await entry("c1", a);
  localStorage.removeItem("hyperion-oficina-sintomas");
  assert.equal(await stock(a.id), 1);
});

console.log("RESULTS " + JSON.stringify(results));
`;

test("entrada de stock na folha de obra: as quatro sequências de stock", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "stock-entry-link-"));
  const entryFile = path.join(dir, "harness.mts");
  const outFile = path.join(dir, "harness.mjs");
  writeFileSync(entryFile, harness);
  const esbuild = await import("esbuild");
  await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: outFile,
    alias: { "@": root },
    define: { "import.meta.env": JSON.stringify({ VITE_OFFLINE: "1" }) },
    nodePaths: [path.join(root, "node_modules")],
    logLevel: "error",
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  });
  const output = execFileSync(process.execPath, [outFile], { encoding: "utf8", cwd: root });
  const line = output.split("\n").find((l) => l.startsWith("RESULTS "));
  assert.ok(line, output);
  const results = JSON.parse(line!.slice("RESULTS ".length)) as Array<{ name: string; ok: boolean; error?: string }>;
  assert.equal(results.length, 6);
  const failed = results.filter((r) => !r.ok);
  assert.equal(failed.length, 0, failed.map((r) => r.name + "\n" + r.error).join("\n"));
});
