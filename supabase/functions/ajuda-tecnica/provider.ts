// Ajuda técnica: the AI provider adapter. Only this file knows the provider's API (today: Google Gemini,
// generateContent). Swapping providers means writing another `generate` with the same input and output.

export type ChatTurn = { role: "user" | "assistant"; text: string; images?: Array<{ mimeType: string; data: string }> };
export type Source = { title: string; url: string };
export type GenerateInput = { system: string; turns: ChatTurn[] };
export type GenerateOptions = {
  apiKey: string;
  models: string[];
  grounding: boolean;
  temperature: number;
  maxOutputTokens: number;
  thinkingLevel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};
export type GenerateResult = { text: string; sources: Source[]; model: string; grounded: boolean; attempts: string[] };

export class ProviderError extends Error {
  constructor(public kind: "quota" | "unavailable" | "blocked" | "config", message: string, public attempts: string[] = []) {
    super(message);
  }
}

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

// Web search can have its own (smaller) quota: when it runs out, answer without it for a while.
let groundingOffUntil = 0;
export function resetGroundingPause() {
  groundingOffUntil = 0;
}

/** Provider turns: roles alternate (consecutive turns of the same side are merged) and the first one is the user's. */
export function toContents(turns: ChatTurn[]) {
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  for (const turn of turns) {
    const role = turn.role === "assistant" ? "model" : "user";
    const parts = [
      ...(turn.text ? [{ text: turn.text }] : []),
      ...(turn.images ?? []).map((image) => ({ inline_data: { mime_type: image.mimeType, data: image.data } })),
    ];
    if (!parts.length) continue;
    if (!contents.length && role === "model") continue;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  }
  return contents;
}

function body(input: GenerateInput, opts: GenerateOptions, grounded: boolean) {
  return {
    systemInstruction: { parts: [{ text: input.system }] },
    contents: toContents(input.turns),
    ...(grounded ? { tools: [{ google_search: {} }] } : {}),
    generationConfig: {
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens,
      ...(opts.thinkingLevel ? { thinkingConfig: { thinkingLevel: opts.thinkingLevel } } : {}),
    },
  };
}

/** Text and web sources out of a generateContent answer. */
export function parseAnswer(data: any): { text: string; sources: Source[]; finish: string } {
  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts ?? []).map((part: any) => (typeof part?.text === "string" && !part.thought ? part.text : "")).join("").trim();
  const seen = new Set<string>();
  const sources: Source[] = [];
  for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
    const url = String(chunk?.web?.uri ?? "");
    const title = String(chunk?.web?.title ?? "").trim() || url.replace(/^https?:\/\//, "").split("/")[0];
    if (!url || seen.has(title)) continue;
    seen.add(title);
    sources.push({ title, url });
  }
  return { text, sources: sources.slice(0, 6), finish: String(candidate?.finishReason ?? data?.promptFeedback?.blockReason ?? "") };
}

function retryable(status: number) {
  return status === 429 || status === 404 || status >= 500 || status === 0;
}

export async function generate(input: GenerateInput, opts: GenerateOptions): Promise<GenerateResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  if (!opts.apiKey) throw new ProviderError("config", "Sem chave do assistente.");
  const attempts: string[] = [];
  let sawQuota = false;
  for (const model of opts.models) {
    const tries = opts.grounding && Date.now() >= groundingOffUntil ? [true, false] : [false];
    for (const grounded of tries) {
      let status = 0;
      let data: any = null;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 45_000);
        const response = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": opts.apiKey },
          body: JSON.stringify(body(input, opts, grounded)),
          signal: controller.signal,
        }).finally(() => clearTimeout(timer));
        status = response.status;
        data = await response.json().catch(() => null);
      } catch {
        status = 0;
      }
      attempts.push(`${model}${grounded ? "+pesquisa" : ""}:${status}`);
      if (status === 200) {
        const answer = parseAnswer(data);
        if (answer.text) return { text: answer.text, sources: answer.sources, model, grounded, attempts };
        if (/SAFETY|PROHIBITED|BLOCK/i.test(answer.finish)) throw new ProviderError("blocked", "Resposta bloqueada.", attempts);
        continue;
      }
      if (status === 429) sawQuota = true;
      if (grounded && status === 429) {
        // Probably the search quota: keep this model and answer without searching for the next 30 minutes.
        groundingOffUntil = Date.now() + 30 * 60_000;
        continue;
      }
      if (grounded && status === 400) continue; // this model does not take the search tool
      if (!retryable(status)) break; // e.g. 400 bad request: the next model may still work
      break;
    }
  }
  throw new ProviderError(sawQuota ? "quota" : "unavailable", "O assistente não respondeu.", attempts);
}
