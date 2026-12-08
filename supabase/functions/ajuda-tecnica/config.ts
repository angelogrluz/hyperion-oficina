// Ajuda técnica: every tunable in one place. Env vars (function secrets) override the defaults.
type Env = { get(name: string): string | undefined };

export type AjudaConfig = {
  /** Tried in order. The first is the best stable Flash model, the next ones are the cheaper fallbacks. */
  models: string[];
  /** Ask the provider to search the web (known faults, TSBs, codes). Dropped automatically when its quota runs out. */
  grounding: boolean;
  dailyLimit: number;
  maxImages: number;
  maxImageBytes: number;
  historyMessages: number;
  maxCases: number;
  temperature: number;
  maxOutputTokens: number;
  /** Short reasoning keeps answers within the tablet's patience (and the function's time limit). */
  thinkingLevel: "low" | "medium" | "high";
  timeoutMs: number;
};

// gemini-3.8-flash answered in 23–52 s in tests (tablet timeouts); gemini-3.5-flash is the stable Flash that answers in ~8 s.
export const DEFAULT_MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite"];

export function readConfig(env?: Env): AjudaConfig {
  const get = (name: string) => env?.get(name)?.trim() || "";
  const primary = get("AJUDA_MODEL_PRIMARY") || DEFAULT_MODELS[0];
  const fallback = get("AJUDA_MODEL_FALLBACK") || DEFAULT_MODELS[1];
  const limit = Number(get("AJUDA_DAILY_LIMIT"));
  return {
    models: [...new Set([primary, fallback].filter(Boolean))],
    grounding: get("AJUDA_GROUNDING") !== "off",
    dailyLimit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 150,
    maxImages: 3,
    maxImageBytes: 1_500_000,
    historyMessages: 12,
    maxCases: 5,
    temperature: 0.4,
    maxOutputTokens: 2048,
    thinkingLevel: "low",
    timeoutMs: 45_000,
  };
}
