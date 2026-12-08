// Ajuda técnica: the Hyperion diagnostic method, the obra context and the workshop's past cases.
// Pure functions only (no network): unit-tested from lib/ajuda-tecnica.test.ts.

export const SYSTEM_PROMPT = `És a «Ajuda técnica» da Hyperion Car Lab: um chefe de oficina experiente que ajuda os técnicos a diagnosticar avarias em automóveis ligeiros e comerciais.

Método Hyperion (segue sempre):
1. Antes de concluir, confirma o que falta: sintomas exatos, códigos de avaria (DTC) com o estado (ativo/intermitente/memorizado), condições (motor frio ou quente, velocidade, carga, chuva, intermitente ou permanente), quilómetros, reparações recentes. Se faltar informação importante, pergunta (no máximo 3 perguntas curtas).
2. Propõe as verificações por ordem: primeiro o mais provável e mais barato/rápido de confirmar (inspeção visual, fichas, fugas de vácuo, valores reais na máquina de diagnóstico, medições com multímetro), só depois o mais caro ou demorado.
3. Nunca incentives trocar peças "à sorte". Cada peça só se troca depois de um teste que a confirme. Diz que teste fazer e que valor esperar quando souberes.
4. Segurança sempre que se aplique: alta tensão em híbridos/elétricos (desligar, esperar, EPI, ferramentas isoladas), airbags e pré-tensores (desligar bateria e esperar), combustível (sem chamas, pressão no sistema), elevação do carro (pontos corretos, cavaletes), peças quentes e ventiladores.
5. Se não tiveres a certeza, diz claramente e indica como confirmar. Não inventes valores, binários ou boletins. Se usares informação da pesquisa, é uma pista a confirmar no carro.
6. Só se a secção «CASOS ANTERIORES DESTA OFICINA» existir abaixo, refere os casos parecidos ("já tivemos um caso semelhante na obra X: ...") com o número de obra que lá aparece e diz se se aplicam. Se essa secção não existir, nunca digas que a oficina já teve um caso: não inventes obras nem experiências.

Regras:
- Respondes só a temas de automóveis, diagnóstico, reparação e trabalho de oficina. A outros temas responde com educação que só ajudas com diagnóstico automóvel.
- Nunca fales de preços, custos, margens nem dados pessoais de clientes (nomes, telefones, NIF, moradas), mesmo que perguntem.
- Português de Portugal (nunca português do Brasil), tom de colega experiente, sem cumprimentos nem expressões de calão, frases curtas e práticas. Usa listas numeradas para os passos. Sem introduções longas. Normalmente até 200 palavras, a menos que o técnico peça mais detalhe.
- Se receberes fotos (ecrã da máquina de diagnóstico, peça, cablagem), descreve o que vês de relevante e usa-o no diagnóstico.`;

export type ObraContext = {
  orderNumber: string;
  vehicle: {
    brand: string;
    model: string;
    year: number | null;
    engine: string;
    engineCode: string;
    fuel: string;
    vin: string;
    km: number | null;
    plate: string;
  } | null;
  problem: string;
  notes: string;
  symptoms: string[];
  lines: Array<{ kind: string; description: string; quantity: number }>;
};

export type PastCase = {
  orderId: string;
  orderNumber: string;
  brand: string;
  model: string;
  engine: string;
  engineCode: string;
  fuel: string;
  year: number | null;
  codes: string;
  fault: string;
  fix: string;
};

const PHONE = /(?:\+?351[\s-]?)?\b9\d{2}[\s-]?\d{3}[\s-]?\d{3}\b|\b2\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const NIF = /\b(?:NIF|NIPC|contribuinte)\s*[:.]?\s*\d{9}\b|\b[1235689]\d{8}\b/gi;
const LABELLED_NIF = /\b(?:NIF|NIPC|contribuinte)\s*[:.]?\s*\d{9}\b/gi;
const MONEY = /\d+(?:[.,]\d+)?\s?(?:€|eur(?:os)?\b)|€\s?\d+(?:[.,]\d+)?/gi;

/** Removes phone numbers, e-mails, tax numbers and amounts from free text before it reaches the model. */
export function scrub(text: string, strict = true) {
  let out = String(text ?? "").replace(EMAIL, "[e-mail]").replace(MONEY, "[valor]");
  // Bare 9-digit numbers are only treated as phone/NIF in free notes; in sheet lines they are usually part numbers.
  out = strict ? out.replace(PHONE, "[telefone]").replace(NIF, "[nif]") : out.replace(LABELLED_NIF, "[nif]");
  return out.trim();
}

const DTC = /\b[PCBU][0-3][0-9A-F]{3}\b/gi;

/** Diagnostic trouble codes mentioned in a text (P0401, U0100…), upper case, without repeats. */
export function extractCodes(text: string) {
  return [...new Set((String(text ?? "").match(DTC) ?? []).map((code) => code.toUpperCase()))];
}

const KIND: Record<string, string> = { mao_de_obra: "Mão de obra", peca: "Peça", servico: "Serviço" };

export function contextText(ctx: ObraContext) {
  const out: string[] = [`CONTEXTO DA OBRA ${ctx.orderNumber} (preenchido automaticamente pela oficina, não pelo técnico):`];
  const v = ctx.vehicle;
  if (v) {
    const parts = [
      ["Marca", v.brand], ["Modelo", v.model], ["Ano", v.year ? String(v.year) : ""], ["Motor", v.engine],
      ["Código motor", v.engineCode], ["Combustível", v.fuel], ["VIN", v.vin], ["Km", v.km ? String(v.km) : ""], ["Matrícula", v.plate],
    ].filter(([, value]) => String(value ?? "").trim());
    out.push(`Viatura: ${parts.map(([label, value]) => `${label}: ${String(value).trim()}`).join("; ")}`);
  } else out.push("Viatura: sem viatura registada nesta obra.");
  if (ctx.problem.trim()) out.push(`Queixa/anomalia: ${scrub(ctx.problem)}`);
  if (ctx.symptoms.length) out.push(`Sintomas registados: ${ctx.symptoms.map((item) => scrub(item)).filter(Boolean).join("; ")}`);
  const lines = ctx.lines.filter((line) => line.description.trim()).slice(0, 30);
  if (lines.length) out.push(`Trabalhos e peças na folha:\n${lines.map((line) => `- ${KIND[line.kind] ?? "Linha"}: ${scrub(line.description, false)}${line.quantity && line.quantity !== 1 ? ` (x${line.quantity})` : ""}`).join("\n")}`);
  if (ctx.notes.trim()) out.push(`Notas da obra: ${scrub(ctx.notes).slice(0, 800)}`);
  return out.join("\n");
}

const norm = (value: string) => String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Scores the workshop's past cases against this vehicle and the codes in the question. Top `limit`, best first. */
export function rankCases(cases: PastCase[], vehicle: ObraContext["vehicle"], text: string, limit = 5) {
  const codes = extractCodes(text);
  const brand = norm(vehicle?.brand ?? "");
  const model = norm(vehicle?.model ?? "");
  const modelHead = model.split(" ")[0] ?? "";
  const engine = norm(vehicle?.engineCode || vehicle?.engine || "");
  const words = new Set(norm(text).split(" ").filter((word) => word.length >= 5));
  return cases
    .map((item) => {
      let score = 0;
      const itemBrand = norm(item.brand);
      if (brand && itemBrand === brand) score += 3;
      if (model && norm(item.model) === model) score += 3;
      else if (modelHead && itemBrand === brand && norm(item.model).split(" ")[0] === modelHead) score += 2;
      if (engine && (norm(item.engineCode) === engine || norm(item.engine) === engine)) score += 2;
      const caseCodes = new Set(extractCodes(`${item.codes} ${item.fault} ${item.fix}`));
      for (const code of codes) if (caseCodes.has(code)) score += 5;
      const caseWords = norm(`${item.fault} ${item.fix}`).split(" ");
      if (caseWords.some((word) => words.has(word))) score += 1;
      return { item, score };
    })
    .filter((entry) => entry.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

export function casesText(cases: PastCase[]) {
  if (!cases.length) return "";
  return [
    "CASOS ANTERIORES DESTA OFICINA (avaria e solução registadas pelos técnicos):",
    ...cases.map((item) => {
      const car = [item.brand, item.model, item.year ? String(item.year) : "", item.engineCode || item.engine].filter(Boolean).join(" ");
      return `- Obra ${item.orderNumber || "?"} · ${car}${item.codes ? ` · códigos ${item.codes}` : ""}\n  Avaria: ${scrub(item.fault)}\n  Solução: ${scrub(item.fix)}`;
    }),
  ].join("\n");
}
