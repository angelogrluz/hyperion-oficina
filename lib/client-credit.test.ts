import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { canAuthorizeCredit, CREDIT_CLIENTS_KEY, creditOfferedFor, isCreditAuthorizedIn, readCreditClientsIn, setCreditAuthorizedIn } from "./client-credit";
import { paymentsForClient } from "./moloni/service";
import { mergeSettings } from "./settings-merge";
import { readPromisesIn, setPromiseIn } from "./delivery-promises";

// Fictional data only.
const ana = { id: "cli-teste-ana", nif: "123456789" };
const consumidor = { id: "cli-teste-cf", nif: "999999990" };

test("por omissão nenhum cliente tem crédito autorizado", () => {
  assert.equal(CREDIT_CLIENTS_KEY, "__creditoAutorizado");
  assert.equal(isCreditAuthorizedIn({}, ana.id), false);
  assert.equal(isCreditAuthorizedIn(null, ana.id), false);
  assert.equal(isCreditAuthorizedIn({ "obra-1": [{ text: "Ruído" }] }, ana.id), false);
  assert.equal(creditOfferedFor({}, ana), false);
  // only an explicit true counts
  assert.equal(isCreditAuthorizedIn({ [CREDIT_CLIENTS_KEY]: { [ana.id]: "true" } }, ana.id), false);
  assert.equal(isCreditAuthorizedIn({ [CREDIT_CLIENTS_KEY]: [ana.id] }, ana.id), false);
  assert.equal(isCreditAuthorizedIn({ [CREDIT_CLIENTS_KEY]: { [ana.id]: true } }, ""), false);
});

test("ligar e desligar o crédito de um cliente não mexe no resto das definições", () => {
  const store = setPromiseIn({ "obra-1": [{ text: "Ruído" }] }, "obra-1", "18/12/2026 17:30");
  const on = setCreditAuthorizedIn(store, ana.id, true);
  assert.equal(isCreditAuthorizedIn(on, ana.id), true);
  assert.equal(isCreditAuthorizedIn(on, "cli-teste-outro"), false);
  assert.deepEqual(on["obra-1"], [{ text: "Ruído" }]);
  assert.deepEqual(readPromisesIn(on), { "obra-1": "18/12/2026 17:30" });
  assert.equal(setCreditAuthorizedIn(on, ana.id, true), on, "sem mudança devolve o mesmo objeto");
  const off = setCreditAuthorizedIn(on, ana.id, false);
  assert.equal(isCreditAuthorizedIn(off, ana.id), false);
  assert.ok(!(CREDIT_CLIENTS_KEY in off), "mapa vazio sai das definições");
  assert.deepEqual(readPromisesIn(off), { "obra-1": "18/12/2026 17:30" });
  const two = setCreditAuthorizedIn(setCreditAuthorizedIn({}, ana.id, true), "cli-teste-bruno", true);
  assert.deepEqual(readCreditClientsIn(setCreditAuthorizedIn(two, ana.id, false)), { "cli-teste-bruno": true });
});

test("«Crédito» só aparece no Faturar para cliente autorizado e identificado", () => {
  assert.deepEqual([...paymentsForClient(false)], ["Numerário", "Multibanco", "MB Way", "Transferência", "Cartão"]);
  assert.deepEqual([...paymentsForClient(true)], ["Numerário", "Multibanco", "MB Way", "Transferência", "Cartão", "Crédito"]);
  const store = setCreditAuthorizedIn(setCreditAuthorizedIn({}, ana.id, true), consumidor.id, true);
  assert.equal(creditOfferedFor(store, ana), true);
  assert.equal(creditOfferedFor(store, { id: "cli-teste-outro", nif: "987654321" }), false);
  // consumidor final / sem NIF nunca tem crédito, mesmo que o mapa diga que sim
  assert.equal(canAuthorizeCredit(consumidor), false);
  assert.equal(canAuthorizeCredit({ nif: "" }), false);
  assert.equal(canAuthorizeCredit(null), false);
  assert.equal(creditOfferedFor(store, consumidor), false);
  assert.equal(creditOfferedFor(store, null), false);
});

test("a autorização sincroniza entre dispositivos (merge das definições) e desligar noutro dispositivo prevalece", () => {
  const base = { symptoms: {} };
  const local = { symptoms: setCreditAuthorizedIn({}, ana.id, true) };
  const remote = { symptoms: { "obra-2": [{ text: "Travões" }] } };
  const merged = mergeSettings(base, local, remote) as { symptoms: Record<string, unknown> };
  assert.equal(isCreditAuthorizedIn(merged.symptoms, ana.id), true);
  assert.deepEqual(merged.symptoms["obra-2"], [{ text: "Travões" }]);
  // desligado noutro dispositivo: este não o volta a ligar
  const after = mergeSettings(local, local, { symptoms: {} }) as { symptoms: Record<string, unknown> };
  assert.equal(isCreditAuthorizedIn(after.symptoms, ana.id), false);
});

test("a janela Faturar só mostra os modos do cliente e recusa «Crédito» sem autorização", () => {
  const editor = readFileSync("components/document-editor.tsx", "utf8");
  assert.match(editor, /const invoicePayments = paymentsForClient\(creditAllowed\)/);
  assert.match(editor, /\{invoicePayments\.map\(\(method\) =>/);
  assert.ok(!/SHEET_PAYMENTS\.map/.test(editor), "a lista completa já não é mostrada a todos");
  assert.match(editor, /if \(isCreditPayment\(method\) && !creditAllowed\) \{/);
  const store = readFileSync("browser/src/store.ts", "utf8");
  assert.match(store, /if \(isCreditPayment\(paymentMethod\) && !creditOfferedFor\(readCreditStore\(\), bundle\.client\)\)/);
  assert.match(store, /clientId: bundle\.client\.id,/);
  // the server reads the synced settings: they are pushed before an invoice a crédito
  assert.match(store, /if \(cloudUser\?\.companyId && isCreditPayment\(paymentMethod\)\) await reconcileSettings\(\);/);
  const cloud = readFileSync("browser/src/moloni.ts", "utf8");
  assert.match(cloud, /client_id: input\.clientId,/);
});

test("a função de faturação recusa «Crédito» para cliente não autorizado antes de criar qualquer documento", () => {
  const source = readFileSync("supabase/functions/moloni/index.ts", "utf8");
  const issue = source.slice(source.indexOf("async function issue("), source.indexOf("async function creditNote("));
  const check = issue.indexOf("const refusal = await creditRefusal(admin, companyId, body, nif);");
  assert.ok(check > 0);
  assert.match(issue, /if \(creditSale\) \{\s*const refusal = await creditRefusal\(admin, companyId, body, nif\);\s*if \(refusal\) return \{ error: refusal \};/);
  // before anything is sent to the invoicing program
  assert.ok(check < issue.indexOf("moloniPost("), "a verificação vem antes de qualquer pedido de criação");
  const fn = source.slice(source.indexOf("async function creditRefusal("), source.indexOf("function consumerNif("));
  assert.match(source, /const CREDIT_CLIENTS_KEY = "__creditoAutorizado";/);
  assert.match(fn, /from\("company_settings"\)\.select\("symptoms"\)\.eq\("company_id", companyId\)/);
  assert.match(fn, /\[clientId\] !== true\) return CREDIT_REFUSED/);
  assert.match(fn, /if \(!clientId \|\| nif === "999999990"\) return CREDIT_REFUSED;/);
  assert.match(fn, /from\("clients"\)\.select\("nif"\)/);
  assert.match(fn, /consumerNif\(String\(client\.nif \?\? ""\)\) !== nif/);
  assert.match(fn, /from\("orders"\)\.select\("client_id"\)/);
  // no SQL migration for this feature
  assert.ok(!/creditoAutorizado|credito_autorizado/.test(readFileSync("supabase/migrations/0011_ajuda_tecnica.sql", "utf8")));
});

test("ficha do cliente: botão «Crédito autorizado» só para quem pode faturar; nunca mostra o nome do programa", () => {
  const account = readFileSync("components/client-account.tsx", "utf8");
  assert.match(account, /data-testid="credito-autorizado"/);
  assert.match(account, /Crédito autorizado: \{on \? "Sim" : "Não"\}/);
  assert.match(account, /role="switch"/);
  const main = readFileSync("browser/src/main.tsx", "utf8");
  assert.match(main, /onChange: can\("faturacao\.faturar"\) \?/);
  for (const file of ["components/client-account.tsx", "lib/client-credit.ts"]) {
    const text = readFileSync(file, "utf8").replace(/^import .*$/gm, "").replace(/@\/lib\/moloni\/service/g, "");
    assert.ok(!/["«>][^"»<\n]*\b(Moloni|Keymaster)\b/i.test(text), file + " não mostra o nome do programa");
  }
});
