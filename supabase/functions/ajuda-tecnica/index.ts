// Ajuda técnica: the workshop's diagnostic assistant. Deploy as Edge Function «ajuda-tecnica», verify JWT OFF
// (the function checks the caller's session and company membership itself). Secret GEMINI_API_KEY.
// Data lives in ai_messages / ai_cases / ai_usage (migration 0011), outside the whole-company save.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readConfig } from "./config.ts";
import { casesText, contextText, extractCodes, rankCases, SYSTEM_PROMPT, type ObraContext, type PastCase } from "./prompt.ts";
import { generate, ProviderError, type ChatTurn } from "./provider.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ADMIN = new Set(["owner", "admin", "gestor"]);
// deno-lint-ignore no-explicit-any
type Admin = any;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

function lisbonDay() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método inválido." });
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader) return json({ error: "Sessão em falta." });
    const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await caller.auth.getUser();
    if (userError || !userData.user) return json({ error: "Sessão inválida. Entra outra vez." });
    const body = await req.json().catch(() => ({}));
    const companyId = String(body.company_id ?? "");
    const admin = createClient(url, service);
    const [{ data: membership }, { data: company }] = await Promise.all([
      admin.from("memberships").select("role, active").eq("user_id", userData.user.id).eq("company_id", companyId).maybeSingle(),
      admin.from("companies").select("status").eq("id", companyId).maybeSingle(),
    ]);
    if (!membership || membership.active === false || company?.status !== "active") return json({ error: "Sem permissão nesta oficina." });
    const config = readConfig(Deno.env);
    const action = String(body.action ?? "");
    if (action === "usage") {
      const used = await usedToday(admin, companyId);
      return json({ today: used, limit: config.dailyLimit });
    }
    const orderId = String(body.order_id ?? "");
    if (!orderId) return json({ error: "Obra em falta." });
    const { data: order } = await admin.from("orders").select("id, number, vehicle_id, problem, notes").eq("company_id", companyId).eq("id", orderId).maybeSingle();
    if (!order) return json({ error: "Esta obra ainda não está guardada na nuvem." });
    if (action === "history") return json({ messages: await history(admin, companyId, orderId, 200), case: await readCase(admin, companyId, orderId) });
    if (action === "save_case") return json(await saveCase(admin, companyId, order, body));
    if (action === "chat") return json(await chat(admin, companyId, order, body, config));
    return json({ error: "Ação desconhecida." });
  } catch (error) {
    console.error("[ajuda] erro", error instanceof Error ? error.message : String(error));
    return json({ error: "A ajuda técnica teve um problema. Tenta outra vez daqui a pouco." });
  }
});

async function usedToday(admin: Admin, companyId: string) {
  const { data } = await admin.from("ai_usage").select("messages").eq("company_id", companyId).eq("day", lisbonDay()).maybeSingle();
  return Number(data?.messages ?? 0);
}

async function history(admin: Admin, companyId: string, orderId: string, limit: number) {
  const { data } = await admin
    .from("ai_messages")
    .select("id, role, content, technician, images, sources, model, created_at")
    .eq("company_id", companyId)
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).reverse();
}

async function readCase(admin: Admin, companyId: string, orderId: string) {
  const { data } = await admin.from("ai_cases").select("fault, fix, technician, updated_at").eq("company_id", companyId).eq("order_id", orderId).maybeSingle();
  return data ?? null;
}

async function vehicleOf(admin: Admin, companyId: string, vehicleId: string | null) {
  if (!vehicleId) return null;
  const { data } = await admin.from("vehicles").select("brand, model, year, engine, engine_code, fuel, vin, km, plate").eq("company_id", companyId).eq("id", vehicleId).maybeSingle();
  return data ?? null;
}

async function saveCase(admin: Admin, companyId: string, order: Record<string, any>, body: Record<string, unknown>) {
  const fault = String(body.fault ?? "").trim().slice(0, 2000);
  const fix = String(body.fix ?? "").trim().slice(0, 2000);
  if (!fault && !fix) {
    await admin.from("ai_cases").delete().eq("company_id", companyId).eq("order_id", order.id);
    return { ok: true, case: null };
  }
  const vehicle = await vehicleOf(admin, companyId, order.vehicle_id);
  const row = {
    company_id: companyId,
    order_id: order.id,
    order_number: String(order.number ?? ""),
    brand: String(vehicle?.brand ?? ""),
    model: String(vehicle?.model ?? ""),
    engine: String(vehicle?.engine ?? ""),
    engine_code: String(vehicle?.engine_code ?? ""),
    fuel: String(vehicle?.fuel ?? ""),
    year: vehicle?.year ? Number(vehicle.year) : null,
    codes: extractCodes(`${fault} ${fix}`).join(" "),
    fault,
    fix,
    technician: String(body.technician ?? "").slice(0, 80),
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("ai_cases").upsert(row, { onConflict: "company_id,order_id" });
  if (error) return { error: "Não foi possível guardar a avaria e a solução." };
  return { ok: true, case: { fault, fix, technician: row.technician, updated_at: row.updated_at } };
}

async function obraContext(admin: Admin, companyId: string, order: Record<string, any>): Promise<ObraContext> {
  const [vehicle, lines, settings] = await Promise.all([
    vehicleOf(admin, companyId, order.vehicle_id),
    admin.from("doc_lines").select("kind, description, quantity, position").eq("company_id", companyId).eq("order_id", order.id).order("position").then((result) => result.data ?? []),
    admin.from("company_settings").select("symptoms").eq("company_id", companyId).maybeSingle().then((result) => result.data),
  ]);
  const symptoms = ((settings?.symptoms ?? {}) as Record<string, Array<{ text?: string }>>)[order.id] ?? [];
  return {
    orderNumber: String(order.number ?? ""),
    vehicle: vehicle ? {
      brand: String(vehicle.brand ?? ""), model: String(vehicle.model ?? ""), year: vehicle.year ? Number(vehicle.year) : null,
      engine: String(vehicle.engine ?? ""), engineCode: String(vehicle.engine_code ?? ""), fuel: String(vehicle.fuel ?? ""),
      vin: String(vehicle.vin ?? ""), km: vehicle.km ? Number(vehicle.km) : null, plate: String(vehicle.plate ?? ""),
    } : null,
    problem: String(order.problem ?? ""),
    notes: String(order.notes ?? ""),
    symptoms: Array.isArray(symptoms) ? symptoms.map((item) => String(item?.text ?? "")).filter(Boolean) : [],
    lines: (lines as Array<Record<string, unknown>>).map((line) => ({ kind: String(line.kind ?? ""), description: String(line.description ?? ""), quantity: Number(line.quantity ?? 0) })),
  };
}

async function pastCases(admin: Admin, companyId: string, orderId: string) {
  const { data } = await admin
    .from("ai_cases")
    .select("order_id, order_number, brand, model, engine, engine_code, fuel, year, codes, fault, fix")
    .eq("company_id", companyId)
    .neq("order_id", orderId)
    .order("updated_at", { ascending: false })
    .limit(500);
  return (data ?? []).map((row: Record<string, any>): PastCase => ({
    orderId: row.order_id, orderNumber: row.order_number, brand: row.brand, model: row.model, engine: row.engine,
    engineCode: row.engine_code, fuel: row.fuel, year: row.year, codes: row.codes, fault: row.fault, fix: row.fix,
  }));
}

function cleanImages(raw: unknown, max: number, maxBytes: number) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, max)
    .map((item) => ({ mimeType: String((item as any)?.mimeType ?? "image/jpeg"), data: String((item as any)?.data ?? "") }))
    .filter((item) => /^image\/(jpeg|png|webp)$/.test(item.mimeType) && /^[A-Za-z0-9+/=]+$/.test(item.data) && item.data.length * 0.75 <= maxBytes);
}

async function chat(admin: Admin, companyId: string, order: Record<string, any>, body: Record<string, unknown>, config: ReturnType<typeof readConfig>) {
  const message = String(body.message ?? "").trim().slice(0, 4000);
  const images = cleanImages(body.images, config.maxImages, config.maxImageBytes);
  if (!message && !images.length) return { error: "Escreve a pergunta ou junta uma foto." };
  const used = await usedToday(admin, companyId);
  if (used >= config.dailyLimit) {
    return { error: `Hoje já se usaram as ${config.dailyLimit} mensagens da ajuda técnica desta oficina. Amanhã volta a estar disponível.`, quota: true, today: used, limit: config.dailyLimit };
  }
  const [ctx, previous, cases] = await Promise.all([
    obraContext(admin, companyId, order),
    history(admin, companyId, order.id, config.historyMessages),
    pastCases(admin, companyId, order.id),
  ]);
  const relevant = rankCases(cases, ctx.vehicle, `${message} ${ctx.problem} ${ctx.symptoms.join(" ")}`, config.maxCases);
  const system = [SYSTEM_PROMPT, contextText(ctx), casesText(relevant)].filter(Boolean).join("\n\n");
  const turns: ChatTurn[] = [
    ...previous.map((item: Record<string, any>) => ({ role: item.role === "assistant" ? "assistant" as const : "user" as const, text: String(item.content ?? "") || "(foto)" })),
    { role: "user", text: message || "Analisa esta foto para o diagnóstico.", images },
  ];
  try {
    const answer = await generate({ system, turns }, {
      apiKey: Deno.env.get("GEMINI_API_KEY") ?? "",
      models: config.models,
      grounding: config.grounding,
      temperature: config.temperature,
      maxOutputTokens: config.maxOutputTokens,
      thinkingLevel: config.thinkingLevel,
      timeoutMs: config.timeoutMs,
    });
    const today = await admin.rpc("ai_bump_usage", { p_company: companyId }).then((result) => Number(result.data ?? used + 1));
    const technician = String(body.technician ?? "").slice(0, 80);
    // Every row carries every column: a multi-row insert fills missing keys with NULL, not the column default.
    const askedAt = Date.now();
    const { data: saved, error: saveError } = await admin.from("ai_messages").insert([
      { company_id: companyId, order_id: order.id, role: "user", content: message, technician, images: images.length, sources: [], model: "", created_at: new Date(askedAt - 1).toISOString() },
      { company_id: companyId, order_id: order.id, role: "assistant", content: answer.text, technician: "", images: 0, sources: answer.sources, model: answer.model, created_at: new Date(askedAt).toISOString() },
    ]).select("id, role, content, technician, images, sources, model, created_at");
    if (saveError) console.error("[ajuda] guardar", saveError.message);
    console.log("[ajuda] ok", JSON.stringify({ attempts: answer.attempts, cases: relevant.length, images: images.length }));
    return { reply: answer.text, sources: answer.sources, model: answer.model, grounded: answer.grounded, cases: relevant.map((item) => item.orderNumber), today, limit: config.dailyLimit, messages: saved ?? [] };
  } catch (error) {
    const attempts = error instanceof ProviderError ? error.attempts : [];
    console.error("[ajuda] falhou", JSON.stringify(attempts));
    if (error instanceof ProviderError && error.kind === "quota") {
      return { error: "A ajuda técnica atingiu o limite gratuito por agora. Tenta daqui a uns minutos; se continuar, amanhã volta a estar disponível.", quota: true };
    }
    if (error instanceof ProviderError && error.kind === "blocked") return { error: "Não consigo responder a isso. Reformula a pergunta sobre o diagnóstico." };
    return { error: "A ajuda técnica não está a responder agora. Tenta outra vez daqui a pouco." };
  }
}
