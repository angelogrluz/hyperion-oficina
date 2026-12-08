import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../supabase/functions/ajuda-tecnica/config.ts";
import { casesText, contextText, extractCodes, rankCases, scrub, SYSTEM_PROMPT, type PastCase } from "../supabase/functions/ajuda-tecnica/prompt.ts";
import { generate, parseAnswer, ProviderError, resetGroundingPause, toContents } from "../supabase/functions/ajuda-tecnica/provider.ts";

const bmw = { brand: "BMW", model: "320d (F30)", year: 2015, engine: "1995 cm3 · 120 kW", engineCode: "N47D20C", fuel: "Gasóleo", vin: "WBA0000000000000", km: 180000, plate: "AA-00-AA" };

test("config: best Flash first, Flash-Lite fallback, overridable by env", () => {
  const plain = readConfig();
  assert.deepEqual(plain.models, ["gemini-3.5-flash", "gemini-3.5-flash-lite"]);
  assert.equal(plain.grounding, true);
  const env = new Map([["AJUDA_MODEL_PRIMARY", "modelo-errado"], ["AJUDA_DAILY_LIMIT", "20"], ["AJUDA_GROUNDING", "off"]]);
  const custom = readConfig({ get: (name) => env.get(name) });
  assert.deepEqual(custom.models, ["modelo-errado", "gemini-3.5-flash-lite"]);
  assert.equal(custom.dailyLimit, 20);
  assert.equal(custom.grounding, false);
});

test("the method prompt covers the Hyperion rules", () => {
  for (const words of ["mais provável", "à sorte", "alta tensão", "airbags", "só a temas de automóveis", "preços", "Português de Portugal"]) {
    assert.ok(SYSTEM_PROMPT.includes(words), words);
  }
});

test("context carries the car and the sheet, never prices or personal data", () => {
  const text = contextText({
    orderNumber: "2026/12",
    vehicle: bmw,
    problem: "Luz do motor acesa, perde potência. Cliente liga do 912 345 678",
    notes: "NIF 123456789, email joao@example.com, orçamento 250 €",
    symptoms: ["Fumo preto em aceleração"],
    lines: [{ kind: "mao_de_obra", description: "Diagnóstico eletrónico", quantity: 1 }, { kind: "peca", description: "Válvula EGR 11717810871", quantity: 1 }],
  });
  assert.match(text, /BMW/);
  assert.match(text, /N47D20C/);
  assert.match(text, /180000/);
  assert.match(text, /Fumo preto/);
  assert.match(text, /Válvula EGR 11717810871/);
  assert.doesNotMatch(text, /912 345 678|123456789|joao@example|250 €/);
});

test("scrub keeps part numbers in sheet lines but hides phones and NIF in notes", () => {
  assert.equal(scrub("ligar 912345678"), "ligar [telefone]");
  assert.equal(scrub("ref 123456789", false), "ref 123456789");
  assert.equal(scrub("NIF: 123456789", false), "[nif]");
});

test("codes are found in free text", () => {
  assert.deepEqual(extractCodes("Tem p0401 e U0100, outra vez P0401"), ["P0401", "U0100"]);
});

test("past cases: same car and same code rank first; unrelated cars are left out", () => {
  const cases: PastCase[] = [
    { orderId: "a", orderNumber: "2026/1", brand: "BMW", model: "320d (F30)", engine: "", engineCode: "N47D20C", fuel: "Gasóleo", year: 2014, codes: "P0401", fault: "EGR presa", fix: "Limpeza EGR e coletor" },
    { orderId: "b", orderNumber: "2026/2", brand: "Renault", model: "Clio IV", engine: "", engineCode: "K9K", fuel: "Gasóleo", year: 2016, codes: "P0401", fault: "EGR", fix: "Troca EGR" },
    { orderId: "c", orderNumber: "2026/3", brand: "BMW", model: "320d (F30)", engine: "", engineCode: "N47D20C", fuel: "Gasóleo", year: 2013, codes: "", fault: "Corrente distribuição", fix: "Kit corrente" },
    { orderId: "d", orderNumber: "2026/4", brand: "Peugeot", model: "208", engine: "", engineCode: "", fuel: "Gasolina", year: 2018, codes: "", fault: "Bobine", fix: "Bobine nova" },
  ];
  const ranked = rankCases(cases, bmw, "Dá P0401 com o motor quente", 5);
  assert.deepEqual(ranked.map((item) => item.orderNumber), ["2026/1", "2026/3", "2026/2"]);
  assert.match(casesText(ranked), /Obra 2026\/1 · BMW 320d \(F30\) 2014 N47D20C · códigos P0401/);
});

test("turns alternate and start with the user", () => {
  const contents = toContents([
    { role: "assistant", text: "olá" },
    { role: "user", text: "a" },
    { role: "user", text: "b", images: [{ mimeType: "image/jpeg", data: "AAAA" }] },
    { role: "assistant", text: "c" },
  ]);
  assert.deepEqual(contents.map((item) => item.role), ["user", "model"]);
  assert.equal(contents[0].parts.length, 3);
});

test("answer parsing keeps text and compact web sources", () => {
  const parsed = parseAnswer({ candidates: [{ content: { parts: [{ text: "Verifica a EGR." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://x/1", title: "bmw.pt" } }, { web: { uri: "https://x/2", title: "bmw.pt" } }, { web: { uri: "https://x/3", title: "forum.pt" } }] } }] });
  assert.equal(parsed.text, "Verifica a EGR.");
  assert.deepEqual(parsed.sources.map((item) => item.title), ["bmw.pt", "forum.pt"]);
});

function fakeFetch(plan: Array<{ match: RegExp; grounded?: boolean; status: number; body?: unknown }>, log: string[]) {
  return (async (url: string, init: RequestInit) => {
    const sent = JSON.parse(String(init.body));
    const grounded = Boolean(sent.tools);
    log.push(`${url.split("/models/")[1].split(":")[0]}${grounded ? "+s" : ""}`);
    const step = plan.find((item) => item.match.test(url) && (item.grounded === undefined || item.grounded === grounded));
    const status = step?.status ?? 500;
    return new Response(JSON.stringify(step?.body ?? { error: { code: status } }), { status });
  }) as unknown as typeof fetch;
}
const ok = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const base = { apiKey: "k", temperature: 0.4, maxOutputTokens: 100 };

test("falls back to the Lite model when the primary fails (bad name, quota or server error)", async () => {
  for (const status of [404, 429, 503]) {
    resetGroundingPause();
    const log: string[] = [];
    const result = await generate({ system: "s", turns: [{ role: "user", text: "P0401" }] }, {
      ...base, models: ["primeiro", "lite"], grounding: false,
      fetchImpl: fakeFetch([{ match: /primeiro/, status }, { match: /lite/, status: 200, body: ok("resposta lite") }], log),
    });
    assert.equal(result.model, "lite");
    assert.equal(result.text, "resposta lite");
  }
});

test("search quota exhausted: same model answers without search, and search pauses", async () => {
  resetGroundingPause();
  const log: string[] = [];
  const opts = { ...base, models: ["flash", "lite"], grounding: true, fetchImpl: fakeFetch([{ match: /flash/, grounded: true, status: 429 }, { match: /flash/, grounded: false, status: 200, body: ok("sem pesquisa") }], log) };
  const first = await generate({ system: "s", turns: [{ role: "user", text: "x" }] }, opts);
  assert.equal(first.grounded, false);
  assert.deepEqual(log, ["flash+s", "flash"]);
  await generate({ system: "s", turns: [{ role: "user", text: "x" }] }, opts);
  assert.deepEqual(log.slice(2), ["flash"]);
});

test("every model out of quota: a quota error the app turns into a friendly message", async () => {
  resetGroundingPause();
  await assert.rejects(
    generate({ system: "s", turns: [{ role: "user", text: "x" }] }, { ...base, models: ["a", "b"], grounding: false, fetchImpl: fakeFetch([{ match: /./, status: 429 }], []) }),
    (error: unknown) => error instanceof ProviderError && error.kind === "quota",
  );
});
