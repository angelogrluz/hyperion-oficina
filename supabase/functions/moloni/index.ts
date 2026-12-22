// Moloni for one workshop. Deploy as Edge Function name: moloni.
// Dashboard: verify JWT OFF (the function checks the caller's session and membership itself). Secrets SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected.
// The password is used once for the grant and is not stored. If the refresh token dies, the workshop types it again.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const OFFICE = new Set(["owner", "admin", "gestor", "rececionista"]);
const ADMIN = new Set(["owner", "admin"]);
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
    if (userError || !userData.user) return json({ error: "Sessão inválida." });
    const body = await req.json();
    const admin = createClient(url, service);
    const companyId = String(body.company_id ?? "");
    const { data: membership } = await admin
      .from("memberships")
      .select("role, active, company_id")
      .eq("user_id", userData.user.id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (!membership || membership.active === false || !OFFICE.has(membership.role)) {
      return json({ error: "Sem permissão nesta oficina." });
    }
    const action = String(body.action ?? "status");
    console.error("[prod] action", action, companyId.slice(0, 8));
    if (["connect", "save", "disconnect"].includes(action) && !ADMIN.has(membership.role)) {
      return json({ error: "Só o administrador pode ligar a faturação." });
    }
    if (action === "status") return json(await publicStatus(admin, companyId));
    if (action === "connect") return json(await connect(admin, companyId, body));
    if (action === "catalog") return json(await catalog(admin, companyId));
    if (action === "save") return json(await save(admin, companyId, body));
    if (action === "disconnect") {
      await admin.from("moloni_connections").delete().eq("company_id", companyId);
      return json({ connected: false, status: "desligado" });
    }
    if (action === "issue") return json(await issue(admin, companyId, body));
    if (action === "credit_note") return json(await creditNote(admin, companyId, body));
    if (action === "diagnose") {
      if (!ADMIN.has(membership.role)) return json({ error: "Só o administrador pode ver estas definições." });
      return json(await diagnose(admin, companyId, body));
    }
    if (action === "pdf") {
      const found = await lookupPdf(admin, companyId, body);
      // as=pdf: return the official PDF itself (bytes), never the program's public download page.
      return json(body.as === "pdf" ? await deliverPdf(admin, companyId, found as Record<string, unknown>, String(body.number ?? "")) : found);
    }
    return json({ error: "Ação desconhecida." });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[prod] request failed", message);
    return json({ error: publicError(message || "Falha na ligação ao programa de faturação.") });
  }
});

function publicError(message: string) {
  return message
    .replace(/\bna Moloni\b/gi, "no programa de faturação")
    .replace(/\bda Moloni\b/gi, "do programa de faturação")
    .replace(/\bà Moloni\b/gi, "ao programa de faturação")
    .replace(/\bpela Moloni\b/gi, "pelo programa de faturação")
    .replace(/\bA Moloni\b/g, "O programa de faturação")
    .replace(/\ba Moloni\b/g, "o programa de faturação")
    .replace(/Moloni/gi, "programa de faturação");
}

// Validation errors come back with HTTP 200 as an array of "<code> <field> [params]"
// strings (or {code, description} objects when human_errors=true is sent).
const FIELD_LABELS: Record<string, string> = {
  company_id: "empresa", category_id: "categoria do artigo", type: "tipo de artigo", name: "nome",
  reference: "referência", price: "preço", unit_id: "unidade de medida", has_stock: "controlo de stock",
  stock: "stock", exemption_reason: "motivo de isenção de IVA", taxes: "impostos", tax_id: "taxa de IVA",
  value: "valor", order: "ordem", cumulative: "imposto cumulativo", vat: "NIF", number: "número de cliente",
  language_id: "idioma", address: "morada", city: "localidade", zip_code: "código postal", country_id: "país",
  email: "e-mail", phone: "telefone", maturity_date_id: "prazo de vencimento", payment_day: "dia de pagamento",
  discount: "desconto", credit_limit: "limite de crédito", qty_copies_document: "número de cópias",
  sales_man_id: "vendedor", salesman_id: "vendedor", delivery_method_id: "método de entrega", date: "data", expiration_date: "data de vencimento", document_set_id: "série",
  customer_id: "cliente", products: "linhas", product_id: "artigo", qty: "quantidade", payments: "pagamentos",
  payment_method_id: "método de pagamento", our_reference: "referência interna", status: "estado",
  parent_id: "categoria-mãe", associated_documents: "fatura associada", associated_id: "fatura associada", related_id: "linha da fatura", short_name: "abreviatura", summary: "descrição",
};
const CODE_TEXT: Record<string, string> = {
  "1": "é obrigatório",
  "2": "tem de ser um número válido (ID inexistente ou valor fora do intervalo)",
  "3": "não é um e-mail válido",
  "4": "já existe (tem de ser único)",
  "5": "não tem um valor aceite",
  "6": "tem de ser um URL",
  "7": "não é um código postal válido",
  "8": "não é um NIF português válido",
  "9": "tem de ser uma data AAAA-MM-DD",
  "10": "associação de documento inválida",
  "11": "o documento não pode ser comunicado à AT",
  "12": "tem uma data fora do intervalo permitido",
  "13": "não é um telefone válido",
  "14": "ordem/cumulatividade dos impostos inválida",
  "15": "tem mais do que uma taxa de IVA",
  "16": "acima do limite legal o cliente tem de estar identificado (nome, morada, localidade e código postal reais)",
  "17": "atingiu o limite permitido",
};

class ProviderValidationError extends Error {}

function describeField(raw: string) {
  // e.g. "products", "products.0.taxes.0.tax_id", "products[0][taxes]"
  const parts = raw.split(/[.\[\]]+/).filter(Boolean);
  const line = parts.length > 1 && parts[0] === "products" && /^\d+$/.test(parts[1]) ? ` (linha ${Number(parts[1]) + 1})` : "";
  const last = [...parts].reverse().find((part) => !/^\d+$/.test(part)) ?? raw;
  return `${FIELD_LABELS[last] ?? last}${line}`;
}

function validationMessages(payload: unknown): string[] | null {
  if (!Array.isArray(payload) || !payload.length) return null;
  const out: string[] = [];
  for (const item of payload) {
    let code = "";
    if (typeof item === "string") code = item;
    else if (item && typeof item === "object" && typeof (item as Record<string, unknown>).code === "string") code = String((item as Record<string, unknown>).code);
    else return null;
    const match = code.trim().match(/^(\d+)\s+(\S+)(.*)$/);
    if (!match) return null;
    const [, num, field] = match;
    out.push(`${describeField(field)} ${CODE_TEXT[num] ?? "não é válido"} [${code.trim()}]`);
  }
  return out;
}

function validationError(path: string, payload: unknown, sent?: URLSearchParams) {
  const messages = validationMessages(payload);
  if (!messages) return null;
  const sentKeys = sent ? [...new Set([...sent.keys()].map((key) => key.replace(/\[\d+\]/g, "[]")))].join(",") : "";
  const detail = JSON.stringify(payload).slice(0, 1500);
  console.error(`[prod] ${path} validation`, detail, sentKeys ? `sent=${sentKeys}` : "");
  return new ProviderValidationError(`O programa de faturação recusou o pedido (${path}): ${messages.join("; ")}.`);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

type Admin = ReturnType<typeof createClient>;

async function rowOf(admin: Admin, companyId: string) {
  const { data } = await admin.from("moloni_connections").select("*").eq("company_id", companyId).maybeSingle();
  return data;
}

async function publicStatus(admin: Admin, companyId: string) {
  const row = await rowOf(admin, companyId);
  // Show the name of the selected company as the invoicing program has it now, not a stale stored name.
  if (row && row.moloni_company_id && row.access_token && row.refresh_token) {
    const ready = await requireToken(admin, companyId);
    if (!("error" in ready)) await refreshCompanyName(admin, companyId, ready.token, row);
  }
  return statusFrom(row);
}

// The credit-note series and the series the program accepted for credit notes are kept inside payment_map under
// reserved «__» keys (no schema change). Payment methods never start with «__».
const NC_KEY = "__serie_nc";
const NC_OK_KEY = "__series_nc_aceites";
function cleanPayments(map: unknown) {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries((map && typeof map === "object" ? map : {}) as Record<string, unknown>)) {
    if (!key.startsWith("__")) out[key] = String(value ?? "");
  }
  return out;
}
function reserved(map: unknown, key: string) {
  return String(((map && typeof map === "object" ? map : {}) as Record<string, unknown>)[key] ?? "");
}

function statusFrom(row: Record<string, unknown> | null) {
  if (!row) return { connected: false, status: "desligado" as const, needsPassword: false };
  const connected = Boolean(row.access_token && row.refresh_token);
  return {
    connected,
    status: connected ? "ligado" as const : "desligado" as const,
    needsPassword: !connected,
    username: row.username,
    developerId: row.developer_id,
    moloniCompanyId: row.moloni_company_id,
    moloniCompanyName: row.moloni_company_name,
    seriesFatura: row.series_fatura,
    seriesFaturaRecibo: row.series_fatura_recibo,
    seriesOrcamento: row.series_orcamento,
    taxId: row.tax_id,
    payments: cleanPayments(row.payment_map),
    seriesNotaCredito: reserved(row.payment_map, NC_KEY) || null,
    creditSeriesAccepted: reserved(row.payment_map, NC_OK_KEY).split(",").filter(Boolean),
    issueAs: row.issue_as,
    testMode: row.test_mode !== false,
    hasSecret: Boolean(row.client_secret),
  };
}

async function connect(admin: Admin, companyId: string, body: Record<string, unknown>) {
  // The secret never goes back to the browser; when it is already stored for this workshop it may be left blank.
  const stored = await rowOf(admin, companyId);
  const developerId = String(body.developer_id ?? "").trim() || String(stored?.developer_id ?? "");
  const clientSecret = String(body.client_secret ?? "").trim() || String(stored?.client_secret ?? "");
  const username = String(body.username ?? "").trim() || String(stored?.username ?? "");
  const password = String(body.password ?? "");
  if (!developerId || !clientSecret || !username || !password) return { error: "Preenche o Developer ID, o segredo, o e-mail e a palavra-passe." };
  const token = await passwordGrant(developerId, clientSecret, username, password);
  const companies = await moloniList(token.access_token, "companies/getAll", {});
  await admin.from("moloni_connections").upsert({
    company_id: companyId,
    developer_id: developerId,
    client_secret: clientSecret,
    username,
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    token_expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
    test_mode: true,
    updated_at: new Date().toISOString(),
  });
  return { ...statusFrom({ access_token: token.access_token, refresh_token: token.refresh_token, username, developer_id: developerId, test_mode: true, payment_map: {} }), companies: companies.map(companyOption) };
}

async function catalog(admin: Admin, companyId: string) {
  const started = Date.now();
  const row = await requireToken(admin, companyId);
  if ("error" in row) {
    console.error("[prod] catalog token", row.error);
    return row;
  }
  const moloniCompanyId = String(row.data.moloni_company_id ?? "");
  // Each list is loaded on its own: one failing list must not blank the others.
  const jobs: Array<[string, Record<string, string>]> = [["companies/getAll", {}]];
  if (moloniCompanyId) {
    jobs.push(["documentSets/getAll", { company_id: moloniCompanyId }]);
    jobs.push(["taxes/getAll", { company_id: moloniCompanyId }]);
    jobs.push(["paymentMethods/getAll", { company_id: moloniCompanyId }]);
  }
  const [settled, ncTypeId] = await Promise.all([
    Promise.allSettled(jobs.map(([path, fields]) => moloniList(row.token, path, fields))),
    moloniCompanyId ? creditTypeId(row.token) : Promise.resolve(null),
  ]);
  const lists: Record<string, Array<Record<string, any>>> = {};
  const errors: string[] = [];
  settled.forEach((result, index) => {
    const path = jobs[index][0];
    if (result.status === "fulfilled") lists[path] = result.value;
    else {
      const message = publicError(result.reason instanceof Error ? result.reason.message : String(result.reason));
      console.error("[prod] catalog list failed", path, message);
      errors.push(`${CATALOG_LABELS[path] ?? path}: ${message}`);
      lists[path] = [];
    }
  });
  const out = {
    companies: (lists["companies/getAll"] ?? []).map(companyOption),
    // creditNote: true when the series has credit notes registered with the tax authority, false when not, null when unknown.
    series: (lists["documentSets/getAll"] ?? []).map((item) => ({ id: String(item.document_set_id), name: String(item.name ?? item.document_set_id), creditNote: creditTypeIn(item, ncTypeId) })),
    taxes: (lists["taxes/getAll"] ?? []).map((item) => ({ id: String(item.tax_id), name: `${item.name ?? "IVA"} ${item.value ?? ""}%`.trim(), value: Number(item.value ?? 0) })),
    paymentMethods: (lists["paymentMethods/getAll"] ?? []).map((item) => ({ id: String(item.payment_method_id), name: String(item.name ?? item.payment_method_id) })),
  };
  console.error("[prod] catalog", JSON.stringify({ company: moloniCompanyId, ms: Date.now() - started, companies: out.companies.length, series: out.series.length, taxes: out.taxes.length, payments: out.paymentMethods.length, failed: errors.length }));
  if (moloniCompanyId && !errors.length && (!out.series.length || !out.taxes.length || !out.paymentMethods.length)) {
    errors.push("A empresa escolhida não devolveu séries, taxas de IVA ou métodos de pagamento. Confirma no programa de faturação se estão criados.");
  }
  return { ...out, ...(errors.length ? { catalogErrors: errors, error: errors.join(" · ") } : {}) };
}

const CATALOG_LABELS: Record<string, string> = {
  "companies/getAll": "Empresas",
  "documentSets/getAll": "Séries",
  "taxes/getAll": "Taxas de IVA",
  "paymentMethods/getAll": "Métodos de pagamento",
};

async function save(admin: Admin, companyId: string, body: Record<string, unknown>) {
  const row = await rowOf(admin, companyId);
  if (!row) return { error: "Liga a conta antes de escolher a empresa." };
  const nextCompany = String(body.moloni_company_id ?? row.moloni_company_id ?? "");
  const sameCompany = nextCompany === String(row.moloni_company_id ?? "");
  // Fields not sent keep their value while the company stays the same (series, IVA and payments belong to it).
  const keep = (key: string, column: string) => body[key] !== undefined ? String(body[key] ?? "") : sameCompany ? String(row[column] ?? "") : "";
  const payments: Record<string, string> = {
    ...cleanPayments(body.payments && typeof body.payments === "object" ? body.payments : sameCompany ? row.payment_map : {}),
  };
  const creditSeries = body.series_nota_credito !== undefined ? String(body.series_nota_credito ?? "") : sameCompany ? reserved(row.payment_map, NC_KEY) : "";
  if (creditSeries) payments[NC_KEY] = creditSeries;
  const accepted = sameCompany ? reserved(row.payment_map, NC_OK_KEY) : "";
  if (accepted) payments[NC_OK_KEY] = accepted;
  // The company name always comes from the invoicing program for the selected moloni_company_id, never from the
  // browser (which may send a stale stored name) and never from the stored name of another company.
  // It is what marks a demo/test company (its numbers get a «Teste» prefix), so it is never blanked when the
  // program cannot be reached: then the stored name is kept, but only while the company stays the same.
  let companyName = "";
  if (nextCompany) {
    const ready = await requireToken(admin, companyId);
    companyName = "error" in ready ? "" : await companyNameOf(ready.token, nextCompany);
  }
  if (!companyName && sameCompany) companyName = String(row.moloni_company_name ?? "").trim();
  await admin.from("moloni_connections").update({
    moloni_company_id: nextCompany,
    moloni_company_name: companyName,
    series_fatura: keep("series_fatura", "series_fatura"),
    series_fatura_recibo: keep("series_fatura_recibo", "series_fatura_recibo"),
    series_orcamento: keep("series_orcamento", "series_orcamento"),
    tax_id: keep("tax_id", "tax_id"),
    payment_map: payments,
    issue_as: body.issue_as === undefined && sameCompany ? (row.issue_as === "fatura_recibo" ? "fatura_recibo" : "fatura") : body.issue_as === "fatura_recibo" ? "fatura_recibo" : "fatura",
    test_mode: body.test_mode !== false,
    product_id: null,
    updated_at: new Date().toISOString(),
  }).eq("company_id", companyId);
  return publicStatus(admin, companyId);
}

async function issue(admin: Admin, companyId: string, body: Record<string, unknown>) {
  const ready = await requireToken(admin, companyId);
  if ("error" in ready) return ready;
  const row = ready.data;
  if (!row.moloni_company_id || !row.tax_id) return { error: "Escolhe a empresa, o IVA e as séries em Integrações." };
  // Always read the name of the selected company from the program: a stale stored name (e.g. «Empresa Demonstração»
  // left from an earlier choice) must not mark a real company as a demo account, or the reverse.
  await refreshCompanyName(admin, companyId, ready.token, row, true);
  const kind = String(body.kind ?? "fatura");
  // «Crédito»: the invoice is issued unpaid (the amount stays in the customer's conta corrente). It is always a plain
  // fatura, never a fatura-recibo, and it registers no payment, so it needs no payment method mapping.
  const creditSale = kind !== "orcamento" && String(body.payment_method ?? "") === "Crédito";
  const documentSet = kind === "orcamento" ? row.series_orcamento : row.issue_as === "fatura_recibo" && !creditSale ? row.series_fatura_recibo : row.series_fatura;
  if (!documentSet) return { error: "Falta a série deste documento em Integrações." };
  const customer = (body.customer ?? {}) as Record<string, string>;
  const lines = Array.isArray(body.lines) ? body.lines as Array<Record<string, number | string>> : [];
  if (!lines.length) return { error: "O documento não tem linhas." };
  const nif = consumerNif(customer.nif, customer.name);
  // «Crédito» only for a customer with «Crédito autorizado»: checked here too, so it cannot be issued by skipping the screen.
  if (creditSale) {
    const refusal = await creditRefusal(admin, companyId, body, nif);
    if (refusal) return { error: refusal };
  }
  // Final consumer without NIF: above the legal limit (1.000 € with IVA) the customer must be identified. No vehicle is needed.
  if (kind !== "orcamento" && nif === "999999990" && Number(body.total ?? 0) >= 1000) {
    const real = String(customer.name ?? "").trim() && !/consumidor final/i.test(String(customer.name ?? ""));
    if (!(real && String(customer.address ?? "").trim() && String(customer.city ?? "").trim() && String(customer.postalCode ?? "").trim())) {
      return { error: "Acima de 1.000 € a fatura tem de ter o cliente identificado (NIF). Nada foi emitido." };
    }
  }
  // All checks first: nothing is created in the invoicing program until every prerequisite is valid.
  const map = cleanPayments(row.payment_map);
  const chosenMethod = kind !== "orcamento" && !creditSale ? (map[String(body.payment_method ?? "")] || "") : "";
  if (kind !== "orcamento" && !creditSale && !chosenMethod) {
    const label = String(body.payment_method ?? "") || "este modo de pagamento";
    return { error: `Falta escolher o método de pagamento para «${label}» em Definições › Integrações.` };
  }
  if (!lines.every((line) => Number(line.quantity ?? 0) > 0)) return { error: "Há linhas com quantidade 0. Corrige antes de faturar." };
  const moloniCompanyKey = String(row.moloni_company_id);
  const fallbackMethod = chosenMethod || Object.values(map).find(Boolean) || "";
  const reference = String(body.order_number ?? "").trim();
  const [taxes, customerId, priorDoc] = await Promise.all([
    cachedMeta(`taxes:${moloniCompanyKey}`, () => moloniList(ready.token, "taxes/getAll", { company_id: moloniCompanyKey })),
    ensureCustomer(ready.token, moloniCompanyKey, { ...customer, nif }, fallbackMethod),
    reference ? findPriorDocument(ready.token, moloniCompanyKey, kind, reference, nif) : Promise.resolve(null),
  ]);
  if (!taxes.length) return { error: "A empresa do programa de faturação não tem taxas de IVA." };
  // One catalogue article per line reference (MO, COMP.A.C, …) so the PDF shows the line's own reference.
  const products = new LineProducts(ready.token, moloniCompanyKey, taxes, row);
  const today = new Date().toISOString().slice(0, 10);
  const params = new URLSearchParams();
  params.set("company_id", String(row.moloni_company_id));
  params.set("date", today);
  params.set("expiration_date", today);
  params.set("document_set_id", String(documentSet));
  params.set("customer_id", customerId);
  params.set("our_reference", String(body.order_number ?? ""));
  const testMode = row.test_mode !== false;
  const demoAccount = isDemoCompany(row);
  // Always created as a draft first: the program's own total is checked against the obra before it becomes final.
  params.set("status", "0");
  const inflight = new Map<string, Promise<{ id: string; name: string; reference: string }>>();
  const lineProducts = await Promise.all(
    lines.map((line) => {
      const refStr = String(line.ref ?? "");
      const kindStr = String(line.kind ?? "");
      const descStr = String(line.description ?? "");
      const k = `${lineReference(refStr, kindStr)}\u0000${(lineText(descStr) || neutralProductName(lineReference(refStr, kindStr), kindStr)).toUpperCase()}`;
      let p = inflight.get(k);
      if (!p) {
        p = products.idFor(refStr, kindStr, descStr);
        inflight.set(k, p);
      }
      return p;
    }),
  );
  const sentPrices: number[] = [];
  lines.forEach((line, index) => {
    const rate = Number(line.vatRate ?? 23);
    // 0 % lines must not fall back to the default (23 %) tax; they go out with an exemption reason only.
    const tax = taxes.find((item) => Number(item.value) === rate) ?? (rate === 0 ? undefined : taxes.find((item) => String(item.tax_id) === String(row.tax_id)));
    // Unit price WITHOUT IVA (the tax is added by the program); full precision so totals match to the cent.
    const net = Math.round(Number(line.unitPrice ?? 0) * 100000) / 100000;
    sentPrices.push(net);
    const discount = Math.min(100, Math.max(0, Number(line.discountPercent ?? 0) || 0));
    params.set(`products[${index}][product_id]`, lineProducts[index].id);
    // Exactly the article's name: the PDF prints the article name in italics only when it differs from the line.
    params.set(`products[${index}][name]`, lineProducts[index].name);
    // Keep the workshop reference on the line (MO, F.OLEO), even if the catalogue article is a name variant (MO-2).
    params.set(`products[${index}][reference]`, lineProducts[index].reference);
    // Blank line summary (kept; FT2026/34 proved the italic text is the article name, not the summary).
    params.set(`products[${index}][summary]`, BLANK_SUMMARY);
    params.set(`products[${index}][qty]`, String(line.quantity ?? 1));
    params.set(`products[${index}][price]`, String(net));
    params.set(`products[${index}][discount]`, String(discount));
    params.set(`products[${index}][order]`, String(index));
    if (rate === 0 || !tax) params.set(`products[${index}][exemption_reason]`, "M99");
    if (tax) {
      params.set(`products[${index}][taxes][0][tax_id]`, String(tax.tax_id));
      params.set(`products[${index}][taxes][0][value]`, String(tax.value ?? rate));
      params.set(`products[${index}][taxes][0][order]`, "0");
      params.set(`products[${index}][taxes][0][cumulative]`, "0");
    }
  });
  console.error("[prod] issue lines", JSON.stringify({ count: lines.length, netPrices: sentPrices, rates: lines.map((line) => Number(line.vatRate ?? 23)) }));
  const explicitNotes = typeof body.notes === "string" ? body.notes.trim() : "";
  if (explicitNotes) {
    params.set("notes", explicitNotes);
  } else if (kind !== "orcamento" && body.payment_method) {
    // An FT does not print its payment; the chosen method goes in the document notes so it shows on the PDF.
    params.set("notes", `Modo de pagamento: ${String(body.payment_method)}`);
  }
  if (kind !== "orcamento") {
    const method = chosenMethod;
    if (method) {
      params.set("payments[0][payment_method_id]", method);
      params.set("payments[0][date]", today);
      params.set("payments[0][value]", String(body.total ?? 0));
    }
  }
  const endpoint = kind === "orcamento" ? "estimates/insert" : row.issue_as === "fatura_recibo" && !creditSale ? "invoiceReceipts/insert" : "invoices/insert";
  // Idempotency: an earlier attempt may have created the document and then failed to save it here.
  // Look it up by our_reference (the obra number) before creating anything new.
  const total = Number(body.total ?? 0);
  const expected = expectedTotals(lines);
  if (Math.abs(expected.total - total) > 0.004) {
    console.error("[prod] issue total mismatch (app)", JSON.stringify({ expected, total }));
    return { error: `O total das linhas (${eur(expected.total)}) não bate com o total da obra (${eur(total)}). Grava a obra e tenta outra vez; nada foi emitido.` };
  }
  let documentId = "";
  let reused = false;
  if (reference) {
    const prior = priorDoc;
    if (prior) {
      const sameTotal = Math.abs(Number(prior.net_value ?? 0) - total) <= 0.004;
      const draft = Number(prior.status ?? 0) === 0;
      console.log("[issue] prior", JSON.stringify({ reference, id: prior.document_id, endpoint: prior._endpoint, status: prior.status, number: prior.number, net: prior.net_value, total, sameTotal }));
      if (sameTotal) {
        documentId = String(prior.document_id);
        reused = true;
      } else if (draft) {
        // Our own unfinished draft for this obra with old values: remove it and create a fresh one.
        await moloniPost(ready.token, String(prior._endpoint).replace("/getAll", "/delete"), new URLSearchParams({ company_id: String(row.moloni_company_id), document_id: String(prior.document_id) }));
        console.log("[issue] deleted stale draft", prior.document_id);
      } else {
        return { error: `Já existe no programa de faturação um documento final para a obra ${reference} (${formatNumber(prior, String(prior.document_id))}) com um total diferente (${Number(prior.net_value ?? 0).toFixed(2)} €). Não emiti outro para não duplicar: confirma esse documento antes de voltar a faturar.` };
      }
    }
  }
  if (!documentId) {
    const created = await moloniPost(ready.token, endpoint, params);
    documentId = String(created.document_id ?? created.documentId ?? "");
  }
  if (!documentId) return { error: "O programa de faturação não devolveu o documento." };
  const companyKey = String(row.moloni_company_id);
  let info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch(() => ({} as Record<string, any>));
  // A fiscal document must never differ from what the app shows: compare to the cent before closing it.
  const documentTotal = Number(info.net_value ?? NaN);
  console.error("[prod] issue totals", JSON.stringify({ reference, documentId, app: total, expected, program: { net: info.net_value, gross: info.gross_value, taxes: info.taxes_value, discount: info.comercial_discount_value }, status: info.status, lines: Array.isArray(info.products) ? info.products.map((item: Record<string, any>) => ({ ref: item.reference, name: String(item.name ?? "").slice(0, 40), summary: encodeURIComponent(String(item.summary ?? "")).slice(0, 40), price: item.price })) : null }));
  if (!Number.isFinite(documentTotal) || Math.abs(documentTotal - total) > 0.004) {
    const stillDraft = Number(info.status ?? 0) === 0;
    if (stillDraft) {
      await moloniPost(ready.token, endpoint.replace("/insert", "/delete"), new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch((error) => {
        console.error("[prod] draft delete failed", error instanceof Error ? error.message : String(error));
      });
    }
    return {
      error: Number.isFinite(documentTotal)
        ? `O programa de faturação calculou ${eur(documentTotal)} e a obra mostra ${eur(total)}. A fatura não foi emitida${stillDraft ? " (o rascunho foi apagado)" : ""}. Avisa o suporte com o número da obra.`
        : "Não consegui confirmar o total do documento no programa de faturação. A fatura não foi emitida.",
    };
  }
  if (!testMode && Number(info.status ?? 0) === 0) {
    // Totals match: close the draft (it becomes the certified, numbered document).
    const close = new URLSearchParams(params);
    close.set("document_id", documentId);
    close.set("status", "1");
    await moloniPost(ready.token, endpoint.replace("/insert", "/update"), close);
    info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch(() => info);
  }
  const isDraft = Number(info.status ?? (testMode ? 0 : 1)) === 0;
  // Numbers from a demo/test company are not AT documents and live in the same "FT2026/N" space as the
  // imported history, so they are stored with a «Teste» prefix and can never collide with it.
  const number = `${demoAccount ? "Teste " : ""}${formatNumber(info, documentId)}`;
  console.log("[issue] done", JSON.stringify({ reference, documentId, number, reused, isDraft, testMode, demoAccount }));
  // No public link is stored: «Abrir fatura» asks for the PDF by external id (action pdf, as=pdf).
  return {
    documentNumber: number,
    externalId: documentId,
    url: null,
    providerId: "moloni",
    providerLabel: demoAccount ? "Conta de teste" : testMode ? "Rascunho de teste" : "Fatura certificada",
    simulated: false,
    testMode,
    demoAccount,
    externalStatus: isDraft ? "rascunho" : "final",
    draft: isDraft,
    reused,
  };
}

function lisbonToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const INVOICE_TYPES = new Set(["FT", "FR", "FS"]);
const GET_ONE: Record<string, string> = { FT: "invoices/getOne", FR: "invoiceReceipts/getOne", FS: "simplifiedInvoices/getOne" };

async function findInvoiceForCredit(token: string, companyKey: string, knownId: string, invoiceNumber: string) {
  const parsed = parseDocumentNumber(invoiceNumber);
  if (knownId) {
    const one = await moloniPost(token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: knownId })).catch(() => ({} as Record<string, any>));
    if (one.document_id && (!parsed.number || numberMatches(one, parsed))) return one as Record<string, any>;
    console.log("[nc] known invoice id mismatch", knownId, setNameOf(one), String(one.number ?? ""));
  }
  if (!parsed.number) return null;
  const sets = await moloniList(token, "documentSets/getAll", { company_id: companyKey }).catch(() => [] as Array<Record<string, any>>);
  const setIds = sets.map((item) => String(item.document_set_id ?? "")).filter(Boolean);
  for (const type of parsed.type ? [parsed.type] : ["FT", "FR"]) {
    if (!INVOICE_TYPES.has(type) || !PDF_ENDPOINTS[type]) continue;
    const hit = await searchDocuments(token, companyKey, type, { ...parsed, type }, setIds);
    if (!hit?.document_id) continue;
    const one = await moloniPost(token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: String(hit.document_id) })).catch(() => hit);
    return one as Record<string, any>;
  }
  return null;
}

async function invoiceProducts(token: string, companyKey: string, invoice: Record<string, any>) {
  let products = Array.isArray(invoice.products) ? invoice.products as Array<Record<string, any>> : [];
  if (!products.length || products.some((item) => !item.document_product_id)) {
    // documents/getOne may leave out the line ids; the typed endpoint always has them.
    const saft = String(invoice?.document_type?.saft_code ?? "FT").toUpperCase();
    const typed = await moloniPost(token, GET_ONE[saft] ?? "invoices/getOne", new URLSearchParams({ company_id: companyKey, document_id: String(invoice.document_id) })).catch(() => ({} as Record<string, any>));
    if (Array.isArray(typed.products) && typed.products.length) products = typed.products;
  }
  return [...products].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
}

// BEGIN credit-series (tested by lib/credit-series.test.ts)
const CREDIT_SERIES_NAME = /^\s*(nc\b|nc\d|nota)|cr[eé]dito/i;

// A series can only carry a document type that was communicated to the tax authority (AT) for that combination.
// documentSets/getAll lists those types in document_set_at_codes; the program refuses any other series.
function atCodeEntries(set: Record<string, any>): Array<{ key: string; value: any }> | null {
  const codes = set?.document_set_at_codes;
  if (Array.isArray(codes)) return codes.map((value, index) => ({ key: String(index), value }));
  if (codes && typeof codes === "object") return Object.entries(codes).map(([key, value]) => ({ key, value }));
  return null;
}

/** true: the series has credit notes registered with the AT; false: it does not; null: the list says nothing. */
function creditTypeIn(set: Record<string, any>, typeId: number | null): boolean | null {
  const entries = atCodeEntries(set);
  if (!entries) return null;
  return entries.some(({ key, value }) => {
    const ids = [value, value?.document_type_id, value?.type_id, value?.document_type?.document_type_id, typeof value === "object" ? null : key];
    const saft = [value?.saft_code, value?.document_type?.saft_code, value?.document_type];
    if (saft.some((code) => typeof code === "string" && code.trim().toUpperCase() === "NC")) return true;
    return typeId !== null && ids.some((id) => (typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id))) && Number(id) === typeId);
  });
}

function seriesLabel(set: Record<string, any>) {
  return `${String(set.name ?? set.document_set_id)} (${set.document_set_id})`;
}

// Series for credit notes. The invoice's series is never used. Order: the workshop's setting; then the series that
// really have credit notes registered with the AT (and, when the program refused one before, the ones it named);
// among those, the one whose name says credit notes (NC…), the current year first.
function pickCreditSeries(sets: Array<Record<string, any>>, chosen: string, learned: string[], year: string, typeId: number | null = null) {
  const byId = (id: string) => sets.find((item) => String(item.document_set_id) === id);
  if (chosen && byId(chosen)) return { id: chosen };
  if (chosen) return { error: "A série das notas de crédito escolhida já não existe nesta empresa. Escolhe outra em Definições › Integrações. Nada foi emitido." };
  const flags = sets.map((item) => creditTypeIn(item, typeId));
  const known = flags.some((flag) => flag !== null);
  const live = sets.filter((_, index) => flags[index] === true);
  const named = sets.filter((item) => CREDIT_SERIES_NAME.test(String(item.name ?? "")));
  const taught = learned.map(byId).filter((item): item is Record<string, any> => Boolean(item));
  let pool = live;
  if (taught.length && (!live.length || !live.some((item) => taught.includes(item)))) pool = taught;
  else if (!live.length && !known) pool = named;
  const list = (items: Array<Record<string, any>>) => items.map(seriesLabel).join(", ");
  if (!pool.length) {
    return { error: `Nenhuma série desta empresa tem notas de crédito registadas na AT${named.length ? ` (${list(named)} ainda não)` : ""}. Regista a série das notas de crédito no programa de faturação e volta a tentar. Nada foi emitido.` };
  }
  let nc = pool.filter((item) => CREDIT_SERIES_NAME.test(String(item.name ?? "")));
  if (nc.length > 1) {
    const current = nc.filter((item) => String(item.name ?? "").includes(year));
    if (current.length === 1) nc = current;
  }
  if (nc.length === 1) return { id: String(nc[0].document_set_id) };
  if (!nc.length && pool.length === 1) return { id: String(pool[0].document_set_id) };
  if (!nc.length && named.length) {
    return { error: `A série ${list(named)} não está registada na AT para notas de crédito. O programa só aceita ${list(pool)}. Regista-a no programa de faturação ou escolhe uma destas em Definições › Integrações › «Série de notas de crédito». Nada foi emitido.` };
  }
  return { error: `Escolhe a «Série de notas de crédito» em Definições › Integrações. Séries aceites: ${list(nc.length ? nc : pool)}. Nada foi emitido.` };
}

/** The program's id of the credit-note document type (saft code NC); null when it cannot be read. */
async function creditTypeId(token: string): Promise<number | null> {
  try {
    const types = await moloniList(token, "documents/getAllDocumentTypes", { language_id: "1" });
    const hit = types.find((item) => String(item.saft_code ?? "").trim().toUpperCase() === "NC");
    return hit?.document_type_id ? Number(hit.document_type_id) : null;
  } catch (error) {
    console.error("[nc] document types", error instanceof Error ? error.message : String(error));
    return null;
  }
}
// END credit-series

// Credit note (nota de crédito) for lines of an issued invoice. Created as a draft, its total checked
// against the app, then closed. Never retried automatically; a leftover draft of ours is reused or removed.
async function creditNote(admin: Admin, companyId: string, body: Record<string, unknown>) {
  const ready = await requireToken(admin, companyId);
  if ("error" in ready) return ready;
  const row = ready.data;
  const companyKey = String(row.moloni_company_id ?? "");
  if (!companyKey) return { error: "Escolhe a empresa em Integrações." };
  // Same as issue: the demo check uses the program's current name for the selected company.
  await refreshCompanyName(admin, companyId, ready.token, row, true);
  const started = Date.now();
  const step = (label: string) => console.log("[nc] step", label, `${Date.now() - started}ms`);
  const dryRun = body.dry_run === true;
  const reason = String(body.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  if (reason.length < 5) return { error: "Escreve o motivo da nota de crédito (é obrigatório por lei)." };
  const lines = Array.isArray(body.lines) ? body.lines as Array<Record<string, unknown>> : [];
  if (!lines.length) return { error: "Escolhe pelo menos uma linha a creditar." };
  if (!lines.every((line) => Number(line.quantity ?? 0) > 0)) return { error: "Há linhas com quantidade 0. Nada foi emitido." };
  const invoiceNumber = String(body.invoice_number ?? "").trim();
  const orderNumber = String(body.order_number ?? "").trim();
  const appTotal = Number(body.total ?? NaN);
  const knownCredits = new Set((Array.isArray(body.known_ids) ? body.known_ids : []).map((id) => String(id)));
  // The series is settled first (two quick calls): a wrong series is reported at once, before any slow lookups.
  const today = lisbonToday();
  const [allSets, ncTypeId] = await Promise.all([
    moloniList(ready.token, "documentSets/getAll", { company_id: companyKey }),
    creditTypeId(ready.token),
  ]);
  const learned = reserved(row.payment_map, NC_OK_KEY).split(",").filter(Boolean);
  const series = pickCreditSeries(allSets, reserved(row.payment_map, NC_KEY), learned, today.slice(0, 4), ncTypeId);
  step(`series ${"error" in series ? "none" : series.id}`);
  if ("error" in series) return { error: series.error };
  const invoice = await findInvoiceForCredit(ready.token, companyKey, String(body.invoice_document_id ?? "").trim(), invoiceNumber);
  step("invoice");
  if (!invoice?.document_id) return { error: `Não encontrei a fatura ${invoiceNumber} no programa de faturação. Nada foi emitido.` };
  const saft = String(invoice?.document_type?.saft_code ?? "").toUpperCase();
  if (saft && !INVOICE_TYPES.has(saft)) return { error: `O documento ${invoiceNumber} não é uma fatura. Nada foi emitido.` };
  if (Number(invoice.status ?? 0) !== 1) return { error: `A fatura ${invoiceNumber} ainda é um rascunho no programa de faturação. Só se credita uma fatura emitida.` };
  const [products, taxes, prior] = await Promise.all([
    invoiceProducts(ready.token, companyKey, invoice),
    moloniList(ready.token, "taxes/getAll", { company_id: companyKey }),
    // An earlier attempt that created the document but failed before the app saved it is looked up here.
    moloniList(ready.token, "creditNotes/getAll", { company_id: companyKey, customer_id: String(invoice.customer_id ?? ""), year: today.slice(0, 4), qty: "50", offset: "0" }).catch(() => [] as Array<Record<string, any>>),
  ]);
  step("lines");
  if (!products.length) return { error: "Não consegui ler as linhas da fatura no programa de faturação. Nada foi emitido." };
  const rateOf = (taxId: unknown) => Number(taxes.find((item) => String(item.tax_id) === String(taxId))?.value ?? NaN);
  const used = new Set<number>();
  const planned: Array<{ product: Record<string, any>; qty: number; rate: number; taxes: Array<Record<string, any>> }> = [];
  for (const line of lines) {
    const index = Number(line.index ?? -1);
    const price = Number(line.unitPrice ?? 0);
    const ref = String(line.ref ?? "").trim().toUpperCase();
    const description = String(line.description ?? "");
    const samePrice = (item: Record<string, any>) => Math.abs(Number(item.price ?? NaN) - price) <= 0.001;
    const sameLine = (item: Record<string, any>) => samePrice(item)
      && (!ref || String(item.reference ?? "").trim().toUpperCase() === lineReference(ref, String(line.kind ?? "")) || sameText(String(item.name ?? ""), description));
    let pick = index >= 0 && index < products.length && !used.has(index) && samePrice(products[index]) ? index : -1;
    if (pick < 0) pick = products.findIndex((item, at) => !used.has(at) && sameLine(item));
    if (pick < 0) pick = products.findIndex((item, at) => !used.has(at) && samePrice(item) && sameText(String(item.name ?? ""), description));
    if (pick < 0) return { error: `Não encontrei na fatura ${invoiceNumber} a linha «${description}» (${eur(price)}). Nada foi emitido.` };
    used.add(pick);
    const product = products[pick];
    const qty = Number(line.quantity);
    if (qty > Number(product.qty ?? 0) + 1e-9) return { error: `Na linha «${description}» a fatura só tem ${String(product.qty).replace(".", ",")}. Nada foi emitido.` };
    if (!product.document_product_id || !product.product_id) return { error: "A fatura não tem a identificação das linhas no programa de faturação. Nada foi emitido." };
    const lineTaxes = (Array.isArray(product.taxes) ? product.taxes as Array<Record<string, any>> : []).filter((tax) => tax && tax.tax_id);
    const rate = lineTaxes.length ? lineTaxes.reduce((sum, tax) => sum + (Number.isFinite(rateOf(tax.tax_id)) ? rateOf(tax.tax_id) : Number(tax.value ?? 0)), 0) : 0;
    if (Math.abs(rate - Number(line.vatRate ?? rate)) > 0.001) return { error: `A taxa de IVA da linha «${description}» não bate com a fatura. Nada foi emitido.` };
    planned.push({ product, qty, rate, taxes: lineTaxes });
  }
  const expected = expectedTotals(planned.map((item) => ({ quantity: item.qty, unitPrice: Number(item.product.price ?? 0), discountPercent: Number(item.product.discount ?? 0), vatRate: item.rate })));
  if (!Number.isFinite(appTotal) || Math.abs(expected.total - appTotal) > 0.004) {
    console.error("[nc] total mismatch (app)", JSON.stringify({ expected, appTotal }));
    return { error: `O total a creditar (${eur(expected.total)}) não bate com o que a aplicação mostra (${Number.isFinite(appTotal) ? eur(appTotal) : "—"}). Nada foi emitido.` };
  }
  const invoiceDisplay = formatNumber(invoice, String(invoice.document_id));
  const params = new URLSearchParams();
  params.set("company_id", companyKey);
  params.set("date", today);
  // document_set_wsat_id is not sent: the program derives it from the series and the document type.
  params.set("document_set_id", series.id);
  params.set("customer_id", String(invoice.customer_id ?? ""));
  params.set("our_reference", orderNumber || String(invoice.our_reference ?? ""));
  params.set("associated_documents[0][associated_id]", String(invoice.document_id));
  params.set("associated_documents[0][value]", expected.total.toFixed(2));
  planned.forEach((item, index) => {
    const product = item.product;
    params.set(`products[${index}][product_id]`, String(product.product_id));
    params.set(`products[${index}][related_id]`, String(product.document_product_id));
    params.set(`products[${index}][name]`, String(product.name ?? ""));
    params.set(`products[${index}][summary]`, typeof product.summary === "string" && product.summary ? product.summary : BLANK_SUMMARY);
    params.set(`products[${index}][qty]`, String(item.qty));
    params.set(`products[${index}][price]`, String(product.price));
    params.set(`products[${index}][discount]`, String(Number(product.discount ?? 0)));
    params.set(`products[${index}][order]`, String(index));
    if (product.exemption_reason) params.set(`products[${index}][exemption_reason]`, String(product.exemption_reason));
    else if (!item.taxes.length || item.rate === 0) params.set(`products[${index}][exemption_reason]`, "M99");
    item.taxes.forEach((tax, at) => {
      params.set(`products[${index}][taxes][${at}][tax_id]`, String(tax.tax_id));
      const rate = rateOf(tax.tax_id);
      params.set(`products[${index}][taxes][${at}][value]`, String(Number.isFinite(rate) ? rate : Number(tax.value ?? 0)));
      params.set(`products[${index}][taxes][${at}][order]`, String(tax.order ?? at));
      params.set(`products[${index}][taxes][${at}][cumulative]`, String(Number(tax.cumulative ?? 0)));
    });
  });
  // The reason is required by law; it prints on the credit note.
  params.set("notes", `Motivo: ${reason}`);
  params.set("status", "0");
  const testMode = row.test_mode !== false;
  const demoAccount = isDemoCompany(row);
  const summary = {
    company: String(row.moloni_company_name ?? ""),
    invoice: { id: String(invoice.document_id), number: invoiceDisplay, status: Number(invoice.status ?? 0) },
    creditSeries: { id: series.id, name: String(allSets.find((item) => String(item.document_set_id) === series.id)?.name ?? "") },
    lines: planned.map((item) => ({ relatedId: String(item.product.document_product_id), reference: String(item.product.reference ?? ""), name: String(item.product.name ?? "").slice(0, 60), qty: item.qty, price: Number(item.product.price ?? 0), invoiced: Number(item.product.qty ?? 0), rate: item.rate })),
    expected,
  };
  console.log("[nc] plan", JSON.stringify({ ...summary, dryRun, testMode, demoAccount }));
  // An earlier attempt that created the document but failed before the app saved it: reuse it, never issue twice.
  // Only drafts and today's notes can be that attempt, so only those are opened (in parallel).
  let documentId = "";
  let reused = false;
  const candidates = prior
    .filter((item) => item?.document_id && !knownCredits.has(String(item.document_id)) && [0, 1].includes(Number(item.status ?? -1))
      && (Number(item.status) === 0 || String(item.date ?? "").slice(0, 10) === today))
    .sort((a, b) => Number(b.document_id) - Number(a.document_id))
    .slice(0, 5);
  const opened = await Promise.all(candidates.map((item) => moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: String(item.document_id) })).catch(() => item)));
  step(`prior ${candidates.length}`);
  for (const one of opened) {
    const id = String(one.document_id ?? "");
    if (!id || !linkedTo(one, String(invoice.document_id))) continue;
    const sameTotal = Math.abs(Number(one.net_value ?? 0) - expected.total) <= 0.004;
    const draft = Number(one.status ?? 0) === 0;
    const recent = String(one.date ?? "").slice(0, 10) === today;
    console.log("[nc] prior", JSON.stringify({ id, status: one.status, net: one.net_value, sameTotal, recent }));
    if (dryRun) continue;
    if (draft && !sameTotal) {
      await moloniPost(ready.token, "creditNotes/delete", new URLSearchParams({ company_id: companyKey, document_id: id }));
      console.log("[nc] deleted stale draft", id);
    } else if (sameTotal && recent) {
      documentId = id;
      reused = true;
      break;
    }
  }
  if (dryRun) return { dryRun: true, ...summary, testMode, demoAccount };
  if (!documentId && Date.now() - started > 80_000) return { error: "O programa de faturação está muito lento. Nada foi emitido: tenta outra vez dentro de uns minutos." };
  if (!documentId) {
    let created: Record<string, any>;
    try {
      created = await moloniPost(ready.token, "creditNotes/insert", params);
    } catch (error) {
      // Nothing was created. Remember which series the program accepts, so the setting can offer them.
      const text = error instanceof Error ? error.message : String(error);
      const list = text.match(/document_set_id \[([\d,\s]+)\]/);
      if (list) {
        const ids = list[1].split(",").map((item) => item.trim()).filter(Boolean);
        const stored = { ...cleanPayments(row.payment_map), ...(reserved(row.payment_map, NC_KEY) ? { [NC_KEY]: reserved(row.payment_map, NC_KEY) } : {}), [NC_OK_KEY]: ids.join(",") };
        await admin.from("moloni_connections").update({ payment_map: stored }).eq("company_id", companyId);
        const label = (id: string) => { const set = allSets.find((item) => String(item.document_set_id) === id); return set ? seriesLabel(set) : id; };
        return { error: `A série ${label(series.id)} não serve para notas de crédito. Séries aceites: ${ids.map(label).join(", ")}. Escolhe uma em Definições › Integrações › «Série de notas de crédito». Nada foi emitido.` };
      }
      throw error;
    }
    documentId = String(created.document_id ?? "");
  }
  if (!documentId) return { error: "O programa de faturação não devolveu a nota de crédito." };
  let info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch(() => ({} as Record<string, any>));
  const documentTotal = Number(info.net_value ?? NaN);
  console.error("[prod] nc totals", JSON.stringify({ documentId, expected, program: { net: info.net_value, gross: info.gross_value, taxes: info.taxes_value }, status: info.status }));
  if (!Number.isFinite(documentTotal) || Math.abs(documentTotal - expected.total) > 0.004) {
    const stillDraft = Number(info.status ?? 0) === 0;
    if (stillDraft) {
      await moloniPost(ready.token, "creditNotes/delete", new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch((error) => {
        console.error("[prod] nc draft delete failed", error instanceof Error ? error.message : String(error));
      });
    }
    return {
      error: Number.isFinite(documentTotal)
        ? `O programa de faturação calculou ${eur(documentTotal)} e a aplicação ${eur(expected.total)}. A nota de crédito não foi emitida${stillDraft ? " (o rascunho foi apagado)" : ""}.`
        : "Não consegui confirmar o total da nota de crédito no programa de faturação. Não foi emitida.",
    };
  }
  if (!testMode && Number(info.status ?? 0) === 0) {
    const close = new URLSearchParams(params);
    close.set("document_id", documentId);
    close.set("status", "1");
    await moloniPost(ready.token, "creditNotes/update", close);
    info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: companyKey, document_id: documentId })).catch(() => info);
  }
  const isDraft = Number(info.status ?? (testMode ? 0 : 1)) === 0;
  const number = `${demoAccount ? "Teste " : ""}${formatNumber(info, documentId)}`;
  console.log("[nc] done", JSON.stringify({ documentId, number, reused, isDraft, testMode, demoAccount, invoice: invoiceDisplay }));
  return {
    documentNumber: number,
    externalId: documentId,
    invoiceExternalId: String(invoice.document_id),
    invoiceNumber: invoiceDisplay,
    base: expected.base,
    vat: expected.vat,
    total: expected.total,
    date: today,
    company: String(row.moloni_company_name ?? ""),
    providerLabel: demoAccount ? "Conta de teste" : testMode ? "Rascunho de teste" : "Nota de crédito certificada",
    testMode,
    demoAccount,
    draft: isDraft,
    reused,
  };
}

// READ-ONLY: shows how the program is set to print documents (e.g. unit prices with or without IVA),
// for the connected company and, if asked, another company of the same account. Changes nothing.
async function diagnose(admin: Admin, companyId: string, body: Record<string, unknown>) {
  const ready = await requireToken(admin, companyId);
  if ("error" in ready) return ready;
  const interesting = /price|pre[cç]o|tax|vat|iva|pdf|decimal|show|layout|model|template|round|print|value|imposto/i;
  // Never show the program's name or links in the app.
  const clean = (text: string) => text.replace(/https?:\/\/\S+/gi, "(ligação)").replace(/moloni/gi, "programa");
  const pick = (item: Record<string, any>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item ?? {})) {
      if (value !== null && typeof value === "object") {
        if (interesting.test(key)) out[key] = clean(JSON.stringify(value).slice(0, 400));
        continue;
      }
      if (interesting.test(key) || ["name", "company_id", "document_set_id", "document_model_id"].includes(key)) out[key] = typeof value === "string" ? clean(value) : value;
    }
    return out;
  };
  const companies = await moloniList(ready.token, "companies/getAll", {}).catch(() => [] as Array<Record<string, any>>);
  const ids = [String(ready.data.moloni_company_id ?? ""), String(body.other_company_id ?? "")].filter(Boolean);
  const report: Array<Record<string, unknown>> = [];
  for (const id of [...new Set(ids)]) {
    const one = await moloniPost(ready.token, "companies/getOne", new URLSearchParams({ company_id: id })).catch((error) => ({ error: publicError(error instanceof Error ? error.message : "erro") }));
    const sets = await moloniList(ready.token, "documentSets/getAll", { company_id: id }).catch(() => [] as Array<Record<string, any>>);
    const models = await moloniList(ready.token, "documentModels/getAll", { company_id: id }).catch(() => [] as Array<Record<string, any>>);
    report.push({
      company: String(companies.find((item) => String(item.company_id) === id)?.name ?? id),
      settings: pick(one as Record<string, any>),
      series: sets.map((item) => pick(item)),
      models: models.map((item) => pick(item)),
    });
  }
  console.error("[prod] diagnose", JSON.stringify(report).slice(0, 3000));
  return { report, companies: companies.map((item) => ({ id: String(item.company_id), name: String(item.name ?? "") })) };
}

function eur(value: number) {
  return `${value.toFixed(2).replace(".", ",")} €`;
}

// Same rounding as the app (lib/domain lineAmounts/sumTotals) and the invoicing program:
// line total = round(line base × (1 + rate), 2), document base = Σ round(line base, 2), total = Σ line totals, IVA = total − base.
function expectedTotals(lines: Array<Record<string, number | string>>) {
  const cents = (value: number) => {
    const sign = value < 0 ? -1 : 1;
    return (sign * Math.floor((Math.round(Math.abs(value) * 1e6) + 5000) / 10000)) / 100;
  };
  const r6 = (value: number) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
  let base = 0;
  let total = 0;
  for (const line of lines) {
    const discount = Math.min(100, Math.max(0, Number(line.discountPercent ?? 0) || 0));
    const lineBase = r6(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0) * (1 - discount / 100));
    base += cents(lineBase);
    total += cents(r6((lineBase * (100 + Number(line.vatRate ?? 23))) / 100));
  }
  const roundedBase = cents(base);
  const roundedTotal = cents(total);
  return { base: roundedBase, vat: cents(roundedTotal - roundedBase), total: roundedTotal };
}

/**
 * Put the invoicing program's current name of the selected company on the row (in memory). With persist, a stored
 * name that differs is corrected too. If the program cannot be read, the stored name stays as it is.
 */
async function refreshCompanyName(admin: Admin, companyId: string, token: string, row: Record<string, unknown>, persist = false) {
  const id = String(row.moloni_company_id ?? "");
  if (!id) return;
  const name = await companyNameOf(token, id);
  if (!name) return;
  const stored = String(row.moloni_company_name ?? "");
  row.moloni_company_name = name;
  if (persist && stored !== name) await admin.from("moloni_connections").update({ moloni_company_name: name }).eq("company_id", companyId);
}

async function companyNameOf(token: string, moloniCompanyId: string) {
  if (!token || !moloniCompanyId) return "";
  const companies = await moloniList(token, "companies/getAll", {}).catch(() => [] as Array<Record<string, any>>);
  const hit = companies.find((item) => String(item.company_id ?? "") === moloniCompanyId);
  return String(hit?.name ?? "").trim();
}

function isDemoCompany(row: Record<string, unknown>) {
  const name = String(row.moloni_company_name ?? "");
  return /\b(demo|demonstra|teste?s?|test|exemplo|sandbox|fict[ií]cia)/i.test(name);
}

function setNameOf(item: Record<string, any>) {
  return String(item?.document_set?.name ?? item?.document_set_name ?? "").trim();
}

// Same shape as the imported history ("FT2026/204"). Drafts have no number yet (0), so they get a
// unique placeholder that names the external id; the real number is read again from the official PDF later.
function formatNumber(info: Record<string, any>, documentId: string) {
  const saft = String(info?.document_type?.saft_code ?? "").trim().toUpperCase();
  const set = setNameOf(info);
  const series = set && saft && !set.toUpperCase().startsWith(saft) ? `${saft}${set}` : set || saft;
  const number = Number(info?.number ?? 0);
  if (!number || Number(info?.status ?? 1) === 0) return `Rascunho ${series || "documento"} #${documentId}`.replace(/\s+/g, " ");
  return series ? `${series}/${number}` : String(number);
}

async function findPriorDocument(token: string, companyId: string, kind: string, reference: string, nif: string) {
  const endpoints = kind === "orcamento" ? ["estimates/getAll"] : ["invoices/getAll", "invoiceReceipts/getAll"];
  const year = String(new Date().getFullYear());
  for (const endpoint of endpoints) {
    const rows = await moloniList(token, endpoint, { company_id: companyId, our_reference: reference, year }).catch((error) => {
      console.log("[issue] prior-lookup-failed", endpoint, publicError(error instanceof Error ? error.message : "erro"));
      return [] as Array<Record<string, any>>;
    });
    // Only documents we created for this obra; ignore cancelled ones (status other than draft/closed).
    const hit = rows
      .filter((item) => String(item.our_reference ?? "").trim() === reference
        && String(item.entity_vat ?? "").replace(/\D/g, "") === nif.replace(/\D/g, "")
        && [0, 1].includes(Number(item.status ?? 0)))
      .sort((a, b) => Number(b.document_id) - Number(a.document_id))[0];
    if (hit) return { ...hit, _endpoint: endpoint };
  }
  return null;
}

const PDF_ENDPOINTS: Record<string, string> = {
  FT: "invoices/getAll",
  FR: "invoiceReceipts/getAll",
  RC: "receipts/getAll",
  NC: "creditNotes/getAll",
};

function parseDocumentNumber(value: string) {
  const text = value.trim().replace(/^teste\s+/i, "");
  const typed = text.match(/^(FT|FR|RC|NC)\s*([^/]*)\/(\d+)$/i);
  if (typed) {
    const type = typed[1].toUpperCase();
    const rest = typed[2].replace(/^[\s./-]+/, "");
    const year = (rest.match(/(\d{4})/) ?? text.match(/(\d{4})/) ?? [])[1] ?? "";
    return { type, series: rest ? `${type}${rest}` : type, number: typed[3], year };
  }
  const parts = text.split("/").filter(Boolean);
  const number = parts.length > 1 ? parts[parts.length - 1] : "";
  const series = parts.length > 1 ? parts.slice(0, -1).join("/") : text;
  const year = (series.match(/(\d{4})/) ?? [])[1] ?? "";
  return { type: "", series, number, year };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

async function fetchPdfOnce(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { redirect: "follow", signal: controller.signal });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const type = response.headers.get("content-type") ?? "";
    const isPdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
    if (isPdf) return { pdf: bytes, html: "" };
    return { pdf: null, html: /html|text/i.test(type) ? new TextDecoder().decode(bytes).slice(0, 200_000) : "" };
  } finally {
    clearTimeout(timer);
  }
}

// The link from documents/getPDFLink is a landing page with a download button. The PDF itself is the
// getDownload URL built from its hash (h), the document id (d) and the account e-mail (e), or the
// download link found on that page. A document that was just closed may need a few seconds.
async function downloadPdf(link: string, documentId: string, email: string) {
  const base = new URL(link);
  const hash = base.searchParams.get("h") ?? "";
  const direct = new URL("/downloads/index.php", base.origin);
  direct.search = new URLSearchParams({ action: "getDownload", h: hash, d: documentId, e: email, i: "1", t: "n" }).toString();
  const candidates = [direct.toString(), link];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    for (const candidate of candidates) {
      const got = await fetchPdfOnce(candidate).catch((error) => {
        console.error("[prod] pdf fetch failed", error instanceof Error ? error.message : String(error));
        return { pdf: null, html: "" };
      });
      if (got.pdf) return got.pdf;
      const found = got.html.match(/(?:href|src|action)=["']([^"']*getDownload[^"']*)["']/i)?.[1]?.replace(/&amp;/g, "&");
      if (found) {
        const next = new URL(found, candidate).toString();
        if (!candidates.includes(next)) candidates.push(next);
      }
    }
    await sleep(1500 * (attempt + 1));
  }
  return null;
}

async function deliverPdf(admin: Admin, companyId: string, found: Record<string, unknown>, number: string) {
  const { url, ...rest } = found;
  if (!found.found || typeof url !== "string" || !url || !found.documentId) return { ...rest, found: false };
  const row = await rowOf(admin, companyId);
  const email = String(row?.username ?? "");
  const bytes = await downloadPdf(url, String(found.documentId), email);
  if (!bytes) {
    console.error("[prod] pdf not ready", String(found.documentId));
    return { ...rest, found: false, reason: "pending", error: "O PDF da fatura ainda está a ser preparado. Tenta outra vez daqui a alguns segundos." };
  }
  const safe = (number || `documento-${found.documentId}`).replace(/[^\w.-]+/g, "_");
  return { ...rest, found: true, pdf: toBase64(bytes), filename: `${safe}.pdf`, size: bytes.length };
}

async function pdfLink(token: string, companyId: string, documentId: string) {
  const link = await moloniPost(token, "documents/getPDFLink", new URLSearchParams({ company_id: companyId, document_id: documentId }));
  return typeof link.url === "string" && link.url ? link.url : "";
}

function compact(value: string) {
  return value.toLowerCase().replace(/[\s._-]+/g, "");
}

function numberMatches(row: Record<string, unknown>, parsed: { type: string; series: string; number: string; year: string }) {
  // Strict: same document set (series) AND same number. Never accept a document from another series.
  const raw = String(row.number ?? "").trim();
  const setName = setNameOf(row);
  if (!raw || !setName) return false;
  if (raw !== parsed.number) return false;
  return compact(setName) === compact(parsed.series) || (parsed.type !== "" && compact(`${parsed.type}${setName}`) === compact(parsed.series));
}

function linkedTo(row: Record<string, unknown>, documentId: string) {
  const lists = ["associated_documents", "receipts", "child_documents", "related_documents"];
  for (const key of lists) {
    const value = row[key];
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const id = String(record.associated_id ?? record.document_id ?? record.receipt_id ?? "");
      if (id && id === documentId) return true;
    }
  }
  return false;
}

async function queryDocuments(token: string, endpoint: string, fields: Record<string, string>) {
  try {
    const rows = await moloniList(token, endpoint, fields);
    console.log("[pdf] query", endpoint, JSON.stringify({ year: fields.year ?? "", set: fields.document_set_id ?? "", number: fields.number ?? "", offset: fields.offset ?? "0", count: rows.length, sample: rows.slice(0, 3).map((item) => ({ id: item.document_id, number: item.number, set: setNameOf(item) })) }));
    return rows;
  } catch (error) {
    console.log("[pdf] query-failed", endpoint, publicError(error instanceof Error ? error.message : "erro"));
    return [];
  }
}

async function searchDocuments(token: string, companyId: string, type: string, parsed: { type: string; series: string; number: string; year: string }, setIds: string[]) {
  const endpoint = PDF_ENDPOINTS[type];
  const bases: Record<string, string>[] = [
    { company_id: companyId, qty: "50", offset: "0", number: parsed.number },
    { company_id: companyId, qty: "50", offset: "0", number: `${parsed.series}/${parsed.number}` },
  ];
  if (parsed.year) for (const item of bases) item.year = parsed.year;
  for (const id of setIds) {
    bases.push({ company_id: companyId, qty: "50", offset: "0", number: parsed.number, document_set_id: id, ...(parsed.year ? { year: parsed.year } : {}) });
  }
  for (const fields of bases) {
    const rows = await queryDocuments(token, endpoint, fields);
    const hit = rows.find((item) => numberMatches(item, parsed));
    if (hit?.document_id) return hit;
  }
  if (!parsed.year) return null;
  for (let page = 0; page < 8; page += 1) {
    const rows = await queryDocuments(token, endpoint, { company_id: companyId, qty: "50", offset: String(page * 50), year: parsed.year });
    const hit = rows.find((item) => numberMatches(item, parsed));
    if (hit?.document_id) return hit;
    if (rows.length < 50) break;
  }
  return null;
}


async function issueLinkedReceipt(
  token: string,
  companyId: string,
  invoice: Record<string, unknown>,
  sets: Array<Record<string, unknown>>,
  row: Record<string, unknown>,
  paymentMethod: string,
) {
  const invoiceId = String(invoice.document_id ?? "");
  if (!invoiceId || Number(invoice.status ?? 0) !== 1) return null;
  // Already settled: do not issue a second receipt.
  if (Number(invoice.reconciled_value ?? 0) > 0.004) {
    console.log("[pdf] invoice already reconciled", invoiceId, invoice.reconciled_value);
    return null;
  }
  const again = await findLinkedReceipt(token, companyId, invoice, String(invoice.year ?? ""));
  if (again?.document_id) return again;
  const year = String(invoice.year ?? new Date().getFullYear());
  const receiptSet = sets.find((item) => compact(String(item.name ?? "")) === compact(`RC${year}`))
    ?? sets.find((item) => /^rc\d{4}$/i.test(String(item.name ?? "").replace(/\s+/g, "")));
  if (!receiptSet?.document_set_id) {
    console.log("[pdf] no receipt series", year);
    return null;
  }
  const map = cleanPayments(row.payment_map);
  const method = map[paymentMethod] || map["Numerário"] || Object.values(map).find(Boolean) || "";
  if (!method) {
    console.log("[pdf] no payment method for receipt", paymentMethod);
    return null;
  }
  const customerId = String(invoice.customer_id ?? "");
  const value = Number(invoice.net_value ?? 0);
  if (!customerId || !(value > 0)) return null;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const params = new URLSearchParams();
  params.set("company_id", companyId);
  params.set("date", date);
  params.set("document_set_id", String(receiptSet.document_set_id));
  params.set("customer_id", customerId);
  params.set("net_value", String(value));
  params.set("associated_documents[0][associated_id]", invoiceId);
  params.set("associated_documents[0][value]", String(value));
  params.set("payments[0][payment_method_id]", String(method));
  params.set("payments[0][date]", date);
  params.set("payments[0][value]", String(value));
  params.set("status", "1");
  const created = await moloniPost(token, "receipts/insert", params);
  const documentId = String(created.document_id ?? "");
  console.log("[pdf] receipt issued", invoiceId, documentId, Boolean(documentId));
  if (!documentId) return null;
  return { document_id: documentId };
}

async function findLinkedReceipt(token: string, companyId: string, invoice: Record<string, unknown>, year: string) {
  const invoiceId = String(invoice.document_id ?? "");
  if (linkedTo(invoice, invoiceId) && String(invoice.document_type ?? "").toUpperCase() === "RC") return invoice;
  const direct = ["associated_documents", "receipts", "child_documents", "related_documents"].flatMap((key) => Array.isArray(invoice[key]) ? invoice[key] as Record<string, unknown>[] : []);
  for (const item of direct) {
    const id = String(item.document_id ?? item.receipt_id ?? item.associated_id ?? "");
    if (id && id !== invoiceId) {
      const one = await moloniPost(token, "documents/getOne", new URLSearchParams({ company_id: companyId, document_id: id })).catch(() => ({}));
      console.log("[pdf] related", id, "keys", Object.keys(one).slice(0, 12).join(","));
      if (one.document_id) return one;
    }
  }
  for (let page = 0; page < 8; page += 1) {
    const fields: Record<string, string> = { company_id: companyId, qty: "50", offset: String(page * 50) };
    if (year) fields.year = year;
    const customer = String(invoice.customer_id ?? "");
    if (customer) fields.customer_id = customer;
    const rows = await queryDocuments(token, "receipts/getAll", fields);
    let inspected = 0;
    for (const row of rows) {
      if (linkedTo(row, invoiceId)) return row;
      if (!row.associated_documents && row.document_id && inspected < 40) {
        inspected += 1;
        const one = await moloniPost(token, "documents/getOne", new URLSearchParams({ company_id: companyId, document_id: String(row.document_id) })).catch(() => ({}));
        if (linkedTo(one, invoiceId)) return one;
      }
    }
    if (rows.length < 50) break;
  }
  return null;
}

async function lookupPdf(admin: Admin, companyId: string, body: Record<string, unknown>) {
  const ready = await requireToken(admin, companyId);
  if ("error" in ready) return { found: false, reason: "auth", error: ready.error };
  const moloniCompanyId = String(ready.data.moloni_company_id ?? "");
  const testMode = ready.data.test_mode !== false;
  console.log("[pdf] start", JSON.stringify({ kind: body.kind ?? "fatura", number: body.number ?? "", hasDocumentId: Boolean(body.document_id), hasInvoiceId: Boolean(body.invoice_document_id), testMode, hasCompany: Boolean(moloniCompanyId) }));
  if (!moloniCompanyId) return { found: false, reason: "no_company", error: "Escolhe a empresa em Integrações." };
  const knownId = String(body.document_id ?? "").trim();
  const parsed = parseDocumentNumber(String(body.number ?? ""));
  if (knownId && String(body.kind ?? "fatura") !== "recibo") {
    const one = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: moloniCompanyId, document_id: knownId })).catch(() => ({}));
    if (one.document_id && parsed.number && numberMatches(one, parsed)) {
      const url = await pdfLink(ready.token, moloniCompanyId, knownId).catch(() => "");
      console.log("[pdf] cached", knownId, Boolean(url));
      return url ? { found: true, reason: "ok", documentId: knownId, url } : { found: false, reason: "no_pdf" };
    }
    console.log("[pdf] cached-mismatch", knownId, setNameOf(one), String(one.number ?? ""));
  }
  console.log("[pdf] parsed", JSON.stringify(parsed));
  if (!parsed.number) return { found: false, reason: "no_number" };
  const sets = await moloniList(ready.token, "documentSets/getAll", { company_id: moloniCompanyId }).catch((error) => {
    console.log("[pdf] sets-failed", publicError(error instanceof Error ? error.message : "erro"));
    return [];
  });
  console.log("[pdf] sets", sets.map((item) => String(item.name ?? item.document_set_id)).join(" | ") || "(none)");
  const setIds = sets.map((item) => String(item.document_set_id ?? "")).filter(Boolean);
  const wantReceipt = String(body.kind ?? "fatura") === "recibo";
  const invoiceDocumentId = String(body.invoice_document_id ?? "").trim();
  if (wantReceipt && invoiceDocumentId) {
    const info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: moloniCompanyId, document_id: invoiceDocumentId })).catch(() => ({}));
    console.log("[pdf] cached-invoice", invoiceDocumentId, "keys", Object.keys(info).slice(0, 20).join(","));
    if (info.document_id && numberMatches(info, parsed)) {
      let receipt = parsed.type === "FR" ? info : await findLinkedReceipt(ready.token, moloniCompanyId, info, parsed.year);
      if (!receipt?.document_id && parsed.type !== "FR" && body.issue_receipt === true) {
        receipt = await issueLinkedReceipt(ready.token, moloniCompanyId, info, sets, ready.data, String(body.payment_method ?? ""));
      }
      if (receipt?.document_id) {
        const url = await pdfLink(ready.token, moloniCompanyId, String(receipt.document_id)).catch(() => "");
        if (url) return { found: true, reason: "ok", documentId: String(receipt.document_id), url, documentType: parsed.type === "FR" ? "FR" : "RC" };
      }
      console.log("[pdf] no linked receipt for", invoiceDocumentId);
    }
  }
  if (!wantReceipt) {
    const types = parsed.type ? [parsed.type] : ["FT", "FR", "NC", "RC"];
    for (const type of types) {
      const hit = await searchDocuments(ready.token, moloniCompanyId, type, { ...parsed, type: parsed.type || type }, setIds);
      if (!hit?.document_id) continue;
      const url = await pdfLink(ready.token, moloniCompanyId, String(hit.document_id)).catch(() => "");
      console.log("[pdf] hit", type, hit.document_id, hit.number, setNameOf(hit), Boolean(url));
      if (!url) return { found: false, reason: "no_pdf", documentId: String(hit.document_id), documentType: type };
      return { found: true, reason: "ok", documentId: String(hit.document_id), url, documentType: type };
    }
    return { found: false, reason: "no_match", detail: `sets=${sets.length}; number=${parsed.number}; year=${parsed.year}` };
  }
  const invoice = await searchDocuments(ready.token, moloniCompanyId, parsed.type || "FT", { ...parsed, type: parsed.type || "FT" }, setIds)
    ?? (!parsed.type ? await searchDocuments(ready.token, moloniCompanyId, "FR", { ...parsed, type: "FR" }, setIds) : null);
  if (!invoice?.document_id) return { found: false, reason: "no_invoice", detail: `number=${parsed.number}; year=${parsed.year}` };
  const info = await moloniPost(ready.token, "documents/getOne", new URLSearchParams({ company_id: moloniCompanyId, document_id: String(invoice.document_id) })).catch(() => invoice);
  console.log("[pdf] invoice", invoice.document_id, "keys", Object.keys(info).slice(0, 20).join(","));
  if (parsed.type === "FR") {
    const url = await pdfLink(ready.token, moloniCompanyId, String(invoice.document_id)).catch(() => "");
    return url ? { found: true, reason: "ok", documentId: String(invoice.document_id), url, documentType: "FR" } : { found: false, reason: "no_pdf" };
  }
  let receipt = await findLinkedReceipt(ready.token, moloniCompanyId, info, parsed.year);
  if (!receipt?.document_id && body.issue_receipt === true) {
    receipt = await issueLinkedReceipt(ready.token, moloniCompanyId, info, sets, ready.data, String(body.payment_method ?? ""));
  }
  if (!receipt?.document_id) return { found: false, reason: "no_receipt", detail: `invoice=${invoice.document_id}` };
  const url = await pdfLink(ready.token, moloniCompanyId, String(receipt.document_id)).catch(() => "");
  console.log("[pdf] receipt", receipt.document_id, receipt.number, Boolean(url));
  return url ? { found: true, reason: "ok", documentId: String(receipt.document_id), url, documentType: "RC" } : { found: false, reason: "no_pdf" };
}

// «Crédito autorizado» per customer lives in the synced settings the app writes: company_settings.symptoms holds a map
// under this reserved key (client id → true). Off by default: a customer not in the map cannot be invoiced «a crédito».
const CREDIT_CLIENTS_KEY = "__creditoAutorizado";
const CREDIT_REFUSED = "Este cliente não tem crédito autorizado. Ativa «Crédito autorizado» na ficha do cliente ou escolhe outro modo de pagamento. Nada foi emitido.";

async function creditRefusal(admin: Admin, companyId: string, body: Record<string, unknown>, nif: string): Promise<string | null> {
  const clientId = String(body.client_id ?? "").trim();
  // A final consumer (no NIF) never has credit: an unpaid invoice needs an identified customer.
  if (!clientId || nif === "999999990") return CREDIT_REFUSED;
  const { data: settings, error } = await admin.from("company_settings").select("symptoms").eq("company_id", companyId).maybeSingle();
  if (error) return "Não foi possível confirmar o crédito do cliente. Tenta outra vez. Nada foi emitido.";
  const symptoms = (settings?.symptoms ?? {}) as Record<string, unknown>;
  const map = symptoms[CREDIT_CLIENTS_KEY];
  if (!map || typeof map !== "object" || Array.isArray(map) || (map as Record<string, unknown>)[clientId] !== true) return CREDIT_REFUSED;
  // The authorized record must be the customer on this invoice: same client on the server, same NIF, same obra.
  const { data: client } = await admin.from("clients").select("nif").eq("company_id", companyId).eq("id", clientId).maybeSingle();
  if (!client) return "A ficha deste cliente ainda não está gravada no servidor. Espera uns segundos e tenta outra vez. Nada foi emitido.";
  if (consumerNif(String(client.nif ?? "")) !== nif) return "O NIF da fatura não corresponde à ficha do cliente com crédito autorizado. Nada foi emitido.";
  const orderId = String(body.order_id ?? "").trim();
  if (orderId) {
    const { data: order } = await admin.from("orders").select("client_id").eq("company_id", companyId).eq("id", orderId).maybeSingle();
    if (order?.client_id && String(order.client_id) !== clientId) return CREDIT_REFUSED;
  }
  return null;
}

function consumerNif(nif?: string, name?: string) {
  const value = String(nif ?? "").replace(/\s/g, "");
  if (!value || value === "999999990" || /consumidor final/i.test(String(name ?? ""))) return "999999990";
  return value;
}

function nameCode(name: string) {
  // Stable short customer code for a named client without NIF (customers need a unique number).
  let hash = 0;
  const text = name.trim().toUpperCase().replace(/\s+/g, " ");
  for (let index = 0; index < text.length; index += 1) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) >>> 0;
  return `CF${hash.toString(36).toUpperCase()}`;
}

async function ensureCustomer(token: string, companyId: string, customer: Record<string, string>, paymentMethodId: string) {
  const nif = consumerNif(customer.nif, customer.name);
  const realName = String(customer.name ?? "").trim();
  // A client without NIF keeps their name on the document: their own customer record with NIF 999999990.
  const namedConsumer = nif === "999999990" && Boolean(realName) && !/consumidor final/i.test(realName);
  if (namedConsumer) {
    const code = nameCode(realName);
    const byNumber = await moloniList(token, "customers/getByNumber", { company_id: companyId, number: code }).catch(() => [] as Array<Record<string, any>>);
    const mine = byNumber.find((item) => item.customer_id && String(item.vat ?? "").replace(/\D/g, "") === "999999990");
    if (mine?.customer_id) return String(mine.customer_id);
    try {
      return await insertCustomer(token, companyId, customer, paymentMethodId, { vat: "999999990", number: code, name: realName });
    } catch (error) {
      console.error("[prod] named consumer insert failed, using Consumidor Final", error instanceof Error ? error.message : String(error));
    }
  }
  const found = await moloniList(token, "customers/getByVat", { company_id: companyId, vat: nif });
  const existing = nif === "999999990"
    ? found.find((item) => item.customer_id && /consumidor final/i.test(String(item.name ?? ""))) ?? found.find((item) => item.customer_id && String(item.number ?? "") === "999999990")
    : found.find((item) => item.customer_id) ?? found[0];
  if (existing?.customer_id) {
    await tidyCustomer(token, companyId, existing, customer).catch((error) => {
      console.error("[prod] customer tidy failed", error instanceof Error ? error.message : String(error));
    });
    return String(existing.customer_id);
  }
  const consumer = nif === "999999990";
  return insertCustomer(token, companyId, customer, paymentMethodId, { vat: nif, number: nif, name: consumer ? "Consumidor Final" : (realName || "Cliente") });
}


function invoiceAddress(customer: Record<string, string>) {
  const address = String(customer.address ?? "").trim();
  const city = String(customer.city ?? "").trim();
  const zip = String(customer.postalCode ?? "").trim();
  return {
    address,
    city,
    zip_code: /^\d{4}-\d{3}$/.test(zip) ? zip : "",
  };
}

function isPlaceholderAddress(item: Record<string, any>) {
  const address = String(item.address ?? "");
  const city = String(item.city ?? "");
  const zip = String(item.zip_code ?? item.zipCode ?? "");
  return /desconhecida/i.test(address) || /desconhecida/i.test(city) || zip === "0000-000";
}


async function tidyCustomer(token: string, companyId: string, existing: Record<string, any>, customer: Record<string, string>) {
  const place = invoiceAddress(customer);
  const hasReal = Boolean(place.address || place.city || place.zip_code);
  const one = await moloniPost(token, "customers/getOne", new URLSearchParams({ company_id: companyId, customer_id: String(existing.customer_id) })).catch(() => existing);
  const dirty = isPlaceholderAddress(one);
  if (!dirty && !hasReal) return;
  if (!dirty && place.address === String(one.address ?? "").trim() && place.city === String(one.city ?? "").trim() && place.zip_code === String(one.zip_code ?? one.zipCode ?? "").trim()) return;
  const next = hasReal ? place : { address: "", city: "", zip_code: "" };
  if (!dirty && !hasReal) return;
  const params = new URLSearchParams({
    company_id: companyId,
    customer_id: String(existing.customer_id),
    vat: String(one.vat ?? existing.vat ?? ""),
    number: String(one.number ?? existing.number ?? ""),
    name: String(one.name ?? existing.name ?? ""),
    language_id: String(one.language_id ?? 1),
    address: next.address,
    zip_code: next.zip_code,
    city: next.city,
    country_id: String(one.country_id ?? 1),
    email: String(one.email ?? ""),
    phone: String(one.phone ?? ""),
    salesman_id: String(one.salesman_id ?? 0),
    maturity_date_id: String(one.maturity_date_id ?? ""),
    payment_day: String(one.payment_day ?? 0),
    discount: String(one.discount ?? 0),
    credit_limit: String(one.credit_limit ?? 0),
    payment_method_id: String(one.payment_method_id ?? ""),
    delivery_method_id: String(one.delivery_method_id ?? 0),
  });
  if (!params.get("maturity_date_id") || !params.get("payment_method_id")) return;
  await moloniPost(token, "customers/update", params);
  console.error("[prod] customer address tidied", String(existing.customer_id));
}

async function insertCustomer(token: string, companyId: string, customer: Record<string, string>, paymentMethodId: string, who: { vat: string; number: string; name: string }) {
  const nif = who.vat;
  // customers/insert: every *_id must exist in this company. payment_method_id and maturity_date_id are
  // required (> 0); salesman_id and delivery_method_id accept 0 ("nenhum").
  const methodId = paymentMethodId || String((await moloniList(token, "paymentMethods/getAll", { company_id: companyId }))[0]?.payment_method_id ?? "");
  if (!methodId) throw new Error("A empresa do programa de faturação não tem métodos de pagamento.");
  const maturities = await moloniList(token, "maturityDates/getAll", { company_id: companyId });
  const maturity = maturities.find((item) => Number(item.days ?? -1) === 0) ?? maturities[0];
  if (!maturity?.maturity_date_id) throw new Error("A empresa do programa de faturação não tem prazos de vencimento.");
  const consumer = nif === "999999990";
  const place = invoiceAddress(customer);
  const params = new URLSearchParams({
    company_id: companyId,
    vat: nif,
    number: who.number,
    name: who.name,
    language_id: "1",
    address: place.address,
    zip_code: place.zip_code,
    city: place.city,
    country_id: "1",
    email: customer.email || "",
    phone: customer.phone || "",
    salesman_id: "0",
    maturity_date_id: String(maturity.maturity_date_id),
    payment_day: "0",
    discount: "0",
    credit_limit: "0",
    payment_method_id: methodId,
    delivery_method_id: "0",
  });
  console.error("[prod] customers/insert", JSON.stringify({ consumer, hasNif: !consumer, maturity: maturity.maturity_date_id, method: methodId }));
  const created = await moloniPost(token, "customers/insert", params);
  if (!created.customer_id) {
    console.error("[prod] customers/insert no customer_id", JSON.stringify(created).slice(0, 500));
    throw new Error("O programa de faturação não devolveu o cliente criado.");
  }
  return String(created.customer_id);
}

function lineReference(ref: string, kind: string) {
  const clean = ref.trim().toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9._\/-]/g, "").slice(0, 30);
  if (clean) return clean;
  return kind === "peca" ? "PECA" : "MO";
}

function lineText(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 200);
}

function sameText(a: string, b: string) {
  return lineText(a).toUpperCase() === lineText(b).toUpperCase();
}

/** Moloni treats references as the same when they differ only by accents or cedilla (MANUTENCAO.A vs MANUTENÇAO.A). */
function sameReference(a: string, b: string) {
  const fold = (value: string) => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().trim();
  return fold(a) === fold(b);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BLANK_SUMMARY = "\u00A0";
const MOLONI_CACHE_TTL_MS = 5 * 60 * 1000;
const metaCache = new Map<string, { at: number; value: unknown }>();

async function cachedMeta<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const hit = metaCache.get(key);
  if (hit && Date.now() - hit.at < MOLONI_CACHE_TTL_MS) return hit.value as T;
  const value = await loader();
  metaCache.set(key, { at: Date.now(), value });
  return value;
}

function neutralProductName(reference: string, kind: string) {
  if (kind === "mao_de_obra" || reference === "MO") return "Mão de obra";
  if (kind === "servico_externo") return "Serviço externo";
  if (kind === "servico") return "Serviço";
  return reference || "Peça";
}

class LineProducts {
  private cache = new Map<string, { id: string; name: string; reference: string }>();
  private category = "";
  private unit = "";
  constructor(private token: string, private companyId: string, private taxes: Array<Record<string, any>>, private row: Record<string, unknown>) {}

  // The PDF prints the ARTICLE's name in italics under the line whenever it differs from the line's own text
  // (FT2026/34: clean exactly where article name == line text). Article names cannot be changed once used in a
  // document (products/update answers valid but keeps the old name), so each line uses an article whose name IS
  // the line text: the reference itself when free or already named like that, else REF-2, REF-3, … reused by name.
  private async candidates(reference: string, name: string) {
    const exact = await moloniList(this.token, "products/getByReference", { company_id: this.companyId, reference, exact: "1" }).catch(() => [] as Array<Record<string, any>>);
    const own = exact.find((item) => sameReference(String(item.reference ?? ""), reference) && item.product_id);
    // Same text apart from case/spacing (e.g. «EcoLub» vs «ECOLUB»): reuse it and print the article's spelling.
    if (own && sameText(String(own.name ?? ""), name)) return { id: String(own.product_id), name: String(own.name).trim(), taken: true };
    const variant = new RegExp(`^${escapeRegExp(reference)}-\\d+$`);
    const byName = await moloniList(this.token, "products/getByName", { company_id: this.companyId, name, exact: "1", qty: "50" }).catch(() => [] as Array<Record<string, any>>);
    const same = byName.find((item) => item.product_id && sameText(String(item.name ?? ""), name) && variant.test(String(item.reference ?? "").toUpperCase()));
    if (same) return { id: String(same.product_id), name: String(same.name).trim(), taken: true };
    return { id: "", name, taken: Boolean(own) };
  }

  private async variants(reference: string) {
    const base = reference.slice(0, 26);
    const listed = await moloniList(this.token, "products/getByReference", { company_id: this.companyId, reference: base, qty: "50" }).catch(() => [] as Array<Record<string, any>>);
    const used = listed.map((item) => String(item.reference ?? ""));
    const free: string[] = [];
    for (let n = 2; n < 1000 && free.length < 4; n += 1) if (!used.some((item) => sameReference(item, `${base}-${n}`))) free.push(`${base}-${n}`);
    return free;
  }

  // Returns the article for this line and the exact text the line must carry (identical to the article name).
  async idFor(ref: string, kind: string, description: string): Promise<{ id: string; name: string; reference: string }> {
    const base = lineReference(ref, kind);
    const text = lineText(description) || neutralProductName(base, kind);
    const key = `${base}\u0000${text.toUpperCase()}`;
    const known = this.cache.get(key);
    if (known) return known;
    const found = await this.candidates(base, text);
    if (found.id) {
      const hit = { id: found.id, name: found.name, reference: base };
      this.cache.set(key, hit);
      return hit;
    }
    if (!this.category) this.category = await ensureCategory(this.token, this.companyId);
    if (!this.unit) this.unit = await ensureUnit(this.token, this.companyId);
    const service = kind !== "peca";
    const tax = this.taxes.find((item) => String(item.tax_id) === String(this.row.tax_id) && Number(item.value) > 0)
      ?? this.taxes.find((item) => Number(item.value) === 23)
      ?? this.taxes.find((item) => Number(item.value) > 0);
    const references = found.taken ? await this.variants(base) : [base];
    let lastError: unknown = null;
    for (let i = 0; i < references.length; i += 1) {
      const reference = references[i];
      const params = new URLSearchParams({
        company_id: this.companyId,
        category_id: this.category,
        type: service ? "2" : "1",
        // Article name = the line's own text, so the PDF has nothing different to print under it.
        name: text,
        summary: BLANK_SUMMARY,
        reference,
        ean: "",
        price: "0",
        unit_id: this.unit,
        has_stock: "0",
        stock: "0",
        at_product_category: service ? "S" : "M",
      });
      if (tax) {
        params.set("taxes[0][tax_id]", String(tax.tax_id));
        params.set("taxes[0][value]", String(tax.value ?? 23));
        params.set("taxes[0][order]", "0");
        params.set("taxes[0][cumulative]", "0");
        params.set("exemption_reason", "");
      } else {
        params.set("exemption_reason", "M99");
      }
      try {
        const created = await moloniPost(this.token, "products/insert", params);
        if (!created.product_id) {
          console.error("[prod] line product insert no product_id", reference, JSON.stringify(created).slice(0, 300));
          throw new Error("O programa de faturação não devolveu o artigo criado.");
        }
        console.error("[prod] line product created", reference, service ? "servico" : "peca", text.slice(0, 40));
        const hit = { id: String(created.product_id), name: text, reference: base };
        this.cache.set(key, hit);
        return hit;
      } catch (error) {
        lastError = error;
        // A concurrent attempt may have created it: reuse when it now exists with this name.
        const again = await moloniList(this.token, "products/getByReference", { company_id: this.companyId, reference, exact: "1" }).catch(() => [] as Array<Record<string, any>>);
        const retry = again.find((item) => item.product_id && sameText(String(item.name ?? ""), text));
        if (retry?.product_id) {
          const hit = { id: String(retry.product_id), name: String(retry.name).trim(), reference: base };
          this.cache.set(key, hit);
          return hit;
        }
        console.error("[prod] line product insert failed", reference, error instanceof Error ? error.message.slice(0, 200) : String(error));
        // The lookup can miss an existing article whose reference differs only by an accent or cedilla.
        // If the insert says the reference is taken, create the next free variant instead of stopping.
        const message = error instanceof Error ? error.message : String(error);
        if (/já existe|must be unique|\[4 reference\]/i.test(message) && references.length === 1 && reference === base) {
          const extra = await this.variants(base);
          for (const item of extra) if (!references.includes(item)) references.push(item);
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Não foi possível criar o artigo da linha no programa de faturação.");
  }
}

async function ensureProduct(admin: Admin, companyId: string, token: string, row: Record<string, unknown>, taxes: Array<Record<string, any>>) {
  if (row.product_id) return String(row.product_id);
  const moloniCompanyId = String(row.moloni_company_id);
  const found = await moloniList(token, "products/getByReference", { company_id: moloniCompanyId, reference: "OFICINAPLAN", exact: "1" });
  const existing = found.find((item) => item.product_id);
  if (existing?.product_id) {
    await admin.from("moloni_connections").update({ product_id: String(existing.product_id) }).eq("company_id", companyId);
    return String(existing.product_id);
  }
  const categoryId = await ensureCategory(token, moloniCompanyId);
  const unitId = await ensureUnit(token, moloniCompanyId);
  const tax = taxes.find((item) => String(item.tax_id) === String(row.tax_id) && Number(item.value) > 0)
    ?? taxes.find((item) => Number(item.value) === 23)
    ?? taxes.find((item) => Number(item.value) > 0);
  const params = new URLSearchParams({
    company_id: moloniCompanyId,
    category_id: categoryId,
    type: "2",
    name: "Serviço de oficina",
    summary: "",
    reference: "OFICINAPLAN",
    ean: "",
    price: "0",
    unit_id: unitId,
    has_stock: "0",
    stock: "0",
    at_product_category: "S",
  });
  if (tax) {
    params.set("taxes[0][tax_id]", String(tax.tax_id));
    params.set("taxes[0][value]", String(tax.value ?? 23));
    params.set("taxes[0][order]", "0");
    params.set("taxes[0][cumulative]", "0");
    params.set("exemption_reason", "");
  } else {
    params.set("exemption_reason", "M99");
  }
  console.log("[prod] insert", JSON.stringify({ category: categoryId, unit: unitId, tax: tax ? String(tax.tax_id) : "", taxValue: tax?.value ?? null }));
  let created: Record<string, any>;
  try {
    created = await moloniPost(token, "products/insert", params);
  } catch (error) {
    // The reference may already exist (e.g. created by hand); reuse it instead of failing.
    const again = await moloniList(token, "products/getByReference", { company_id: moloniCompanyId, reference: "OFICINAPLAN" }).catch(() => []);
    const hit = again.find((item) => item.product_id);
    if (!hit?.product_id) throw error;
    created = hit;
  }
  if (!created.product_id) {
    console.error("[prod] insert no product_id", JSON.stringify(created).slice(0, 500));
    throw new Error("O programa de faturação não devolveu o artigo genérico criado.");
  }
  await admin.from("moloni_connections").update({ product_id: String(created.product_id) }).eq("company_id", companyId);
  return String(created.product_id);
}

async function ensureCategory(token: string, moloniCompanyId: string) {
  return cachedMeta(`cat:${moloniCompanyId}`, async () => {
  const list = await moloniList(token, "productCategories/getAll", { company_id: moloniCompanyId, parent_id: "0" });
  const pick = list.find((item) => /servi|oficina|geral/i.test(String(item.name ?? ""))) ?? list.find((item) => item.category_id);
  if (pick?.category_id) return String(pick.category_id);
  const created = await moloniPost(token, "productCategories/insert", new URLSearchParams({
    company_id: moloniCompanyId, parent_id: "0", name: "Serviços de oficina", description: "", pos_enabled: "0",
  }));
  if (!created.category_id) throw new Error("O programa de faturação não devolveu a categoria de artigos criada.");
  return String(created.category_id);
  });
}

async function ensureUnit(token: string, moloniCompanyId: string) {
  return cachedMeta(`unit:${moloniCompanyId}`, async () => {
  const list = await moloniList(token, "measurementUnits/getAll", { company_id: moloniCompanyId });
  const pick = list.find((item) => /^(un|uni|unid|unidade)s?\.?$/i.test(String(item.short_name ?? "")) || /^unidade/i.test(String(item.name ?? "")))
    ?? list.find((item) => item.unit_id);
  if (pick?.unit_id) return String(pick.unit_id);
  const created = await moloniPost(token, "measurementUnits/insert", new URLSearchParams({ company_id: moloniCompanyId, name: "Unidade", short_name: "Un." }));
  if (!created.unit_id) throw new Error("O programa de faturação não devolveu a unidade de medida criada.");
  return String(created.unit_id);
  });
}

async function requireToken(admin: Admin, companyId: string): Promise<{ token: string; data: Record<string, any> } | { error: string }> {
  const row = await rowOf(admin, companyId);
  if (!row?.refresh_token) return { error: "O programa de faturação não está ligado. Volta a escrever a palavra-passe em Integrações." };
  const expires = row.token_expires_at ? new Date(row.token_expires_at).getTime() : 0;
  if (row.access_token && expires > Date.now() + 60_000) return { token: row.access_token, data: row };
  try {
    const token = await refreshGrant(row.developer_id, row.client_secret, row.refresh_token);
    await admin.from("moloni_connections").update({
      access_token: token.access_token,
      refresh_token: token.refresh_token || row.refresh_token,
      token_expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("company_id", companyId);
    return { token: token.access_token, data: { ...row, access_token: token.access_token } };
  } catch (error) {
    console.error("[prod] token refresh failed", error instanceof Error ? error.message : String(error));
    await admin.from("moloni_connections").update({ access_token: null, refresh_token: null, token_expires_at: null }).eq("company_id", companyId);
    return { error: "A sessão do programa de faturação expirou. Escreve outra vez a palavra-passe para ligar." };
  }
}

async function passwordGrant(developerId: string, clientSecret: string, username: string, password: string) {
  const url = new URL("https://api.moloni.pt/v1/grant/");
  url.searchParams.set("grant_type", "password");
  url.searchParams.set("client_id", developerId);
  url.searchParams.set("client_secret", clientSecret);
  url.searchParams.set("username", username);
  url.searchParams.set("password", password);
  return readToken(await fetch(url));
}

async function refreshGrant(developerId: string, clientSecret: string, refreshToken: string) {
  const url = new URL("https://api.moloni.pt/v1/grant/");
  url.searchParams.set("grant_type", "refresh_token");
  url.searchParams.set("client_id", developerId);
  url.searchParams.set("client_secret", clientSecret);
  url.searchParams.set("refresh_token", refreshToken);
  return readToken(await fetch(url));
}

async function readToken(response: Response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error || !payload.access_token) {
    throw new Error(payload.error_description || payload.error || "O programa de faturação recusou a ligação. Confirma o Developer ID, o segredo e a palavra-passe.");
  }
  return { access_token: String(payload.access_token), refresh_token: String(payload.refresh_token ?? ""), expires_in: Number(payload.expires_in ?? 3600) };
}

async function moloniList(token: string, path: string, fields: Record<string, string>) {
  const body = new URLSearchParams(fields);
  const payload = await moloniCall(token, path, body);
  const invalid = validationError(path, payload, body);
  if (invalid) throw invalid;
  const list = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? [payload] : [];
  const error = list.find((item) => item && (item.error || item.error_description) && !item.company_id && !item.document_id && !item.customer_id && !item.product_id && !item.tax_id && !item.payment_method_id && !item.document_set_id);
  if (error && list.length === 1) throw new Error(String(error.error_description || error.error));
  return list.filter((item) => item && !item.error);
}

async function moloniPost(token: string, path: string, body: URLSearchParams) {
  const payload = await moloniCall(token, path, body);
  const invalid = validationError(path, payload, body);
  if (invalid) throw invalid;
  if (Array.isArray(payload)) {
    const error = payload.find((item) => item && (item.error || item.error_description));
    if (error && !error.document_id && !error.customer_id && !error.product_id) throw new Error(String(error.error_description || error.error));
    return payload.find((item) => item && (item.document_id || item.customer_id || item.product_id || item.url || item.number)) ?? payload[0] ?? {};
  }
  if (payload?.error) throw new Error(String(payload.error_description || payload.error));
  return payload ?? {};
}

async function moloniCall(token: string, path: string, body: URLSearchParams) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let response: Response;
  try {
    response = await fetch(`https://api.moloni.pt/v1/${path}/?human_errors=true&access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    console.error(`[prod] ${path} ${aborted ? "timeout" : "fetch failed"}`, aborted ? "20s" : String(error));
    throw new Error(aborted ? `O programa de faturação não respondeu a tempo (${path}).` : `Não foi possível contactar o programa de faturação (${path}).`);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text().catch(() => "");
  let payload: any = {};
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
  if (!response.ok) {
    console.error(`[prod] ${path} http ${response.status}`, text.slice(0, 500));
    throw new Error(`O programa de faturação recusou o pedido (${path}, HTTP ${response.status}).`);
  }
  if (text && !text.trim().startsWith("[") && !text.trim().startsWith("{")) console.error(`[prod] ${path} non-json`, text.slice(0, 300));
  return payload;
}

function companyOption(item: Record<string, unknown>) {
  return { id: String(item.company_id), name: String(item.name ?? item.company_id) };
}
