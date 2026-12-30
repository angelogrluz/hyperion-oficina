import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_LOGIN_ERROR,
  ADMIN_RESET_NEUTRAL,
  adminRequestPasswordReset,
  adminSignIn,
  afterPasswordResetPath,
  classifyAdminLogin,
  isRecoveryUrl,
  passwordProblem,
  passwordResetRedirect,
  recoveryLinkError,
  resolveAdminLoginEmail,
  type AdminAuthDeps,
} from "./admin-login";
import { buildContaCorrentePrint } from "./conta-corrente-print";
import { invoiceOwed } from "./settle-invoice";

function fakeDeps(admins: Record<string, string>) {
  const calls = { lookups: [] as string[], signIns: [] as string[], resets: [] as Array<{ email: string; redirectTo: string }> };
  const deps: AdminAuthDeps = {
    lookupAdminEmail: async (login) => { calls.lookups.push(login); return admins[login.toLowerCase()] ?? null; },
    signInWithEmail: async (email, password) => { calls.signIns.push(email); return { ok: password === "segredo-ficticio" }; },
    sendReset: async (email, redirectTo) => { calls.resets.push({ email, redirectTo }); return { ok: true }; },
  };
  return { deps, calls };
}

test("classifica utilizador vs e-mail", () => {
  assert.deepEqual(classifyAdminLogin("  Admin "), { kind: "username", value: "admin" });
  assert.deepEqual(classifyAdminLogin("Geral@Example.Invalid"), { kind: "email", value: "geral@example.invalid" });
  assert.deepEqual(classifyAdminLogin("   "), { kind: "empty", value: "" });
});

test("utilizador é resolvido no servidor; e-mail segue como escrito", async () => {
  const { deps, calls } = fakeDeps({ admin: "geral@example.invalid" });
  assert.equal(await resolveAdminLoginEmail("Admin", deps.lookupAdminEmail), "geral@example.invalid");
  assert.deepEqual(calls.lookups, ["admin"]);
  assert.equal(await resolveAdminLoginEmail("outra@example.invalid", deps.lookupAdminEmail), "outra@example.invalid");
  assert.equal(calls.lookups.length, 1);
  assert.equal(await resolveAdminLoginEmail("ninguem", deps.lookupAdminEmail), null);
});

test("login do admin com utilizador ou e-mail", async () => {
  const { deps, calls } = fakeDeps({ admin: "geral@example.invalid" });
  assert.deepEqual(await adminSignIn("admin", "segredo-ficticio", deps), { ok: true });
  assert.deepEqual(await adminSignIn("geral@example.invalid", "segredo-ficticio", deps), { ok: true });
  assert.deepEqual(calls.signIns, ["geral@example.invalid", "geral@example.invalid"]);
  assert.deepEqual(await adminSignIn("admin", "errada", deps), { ok: false, error: ADMIN_LOGIN_ERROR });
  assert.deepEqual(await adminSignIn("desconhecido", "segredo-ficticio", deps), { ok: false, error: ADMIN_LOGIN_ERROR });
  assert.equal((await adminSignIn("", "x", deps)).ok, false);
});

test("recuperação do admin responde sempre igual e só envia a administradores", async () => {
  const { deps, calls } = fakeDeps({ admin: "geral@example.invalid", "geral@example.invalid": "geral@example.invalid" });
  const redirect = passwordResetRedirect("https://oficinaplan.com/", "admin");
  assert.equal(redirect, "https://oficinaplan.com/repor-password?de=admin");
  const a = await adminRequestPasswordReset("Admin", deps, redirect);
  const b = await adminRequestPasswordReset("ninguem", deps, redirect);
  const c = await adminRequestPasswordReset("cliente@example.invalid", deps, redirect);
  assert.deepEqual(a, { message: ADMIN_RESET_NEUTRAL });
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.deepEqual(calls.resets, [{ email: "geral@example.invalid", redirectTo: redirect }]);
  assert.deepEqual(await adminRequestPasswordReset(" ", deps, redirect), { error: "Indica o utilizador." });
});

test("links de recuperação e destino depois de mudar a palavra-passe", () => {
  assert.equal(isRecoveryUrl("#access_token=abc&type=recovery", ""), true);
  assert.equal(isRecoveryUrl("", "?type=recovery"), true);
  assert.equal(isRecoveryUrl("#access_token=abc&type=signup", ""), false);
  assert.match(recoveryLinkError("#error=access_denied&error_code=otp_expired", ""), /já não é válido/);
  assert.equal(recoveryLinkError("#type=recovery", ""), "");
  assert.equal(passwordProblem("123", "123"), "A palavra-passe deve ter pelo menos 6 caracteres.");
  assert.equal(passwordProblem("abcdef", "abcdeg"), "As duas palavras-passe não são iguais.");
  assert.equal(passwordProblem("abcdef", "abcdef"), "");
  assert.equal(afterPasswordResetPath({ fromAdmin: true, platformAdmin: false, slug: "teste" }), "/admin");
  assert.equal(afterPasswordResetPath({ fromAdmin: false, platformAdmin: true, slug: null }), "/admin");
  assert.equal(afterPasswordResetPath({ fromAdmin: false, platformAdmin: false, slug: "teste" }), "/teste");
  assert.equal(afterPasswordResetPath({ fromAdmin: false, platformAdmin: false, slug: null }), "/entrar");
});

test("impressão da conta corrente: linhas e totais iguais ao ecrã", () => {
  const invoices = [
    { id: "o1", number: "FT 1/3", issuedAt: "2026-12-20T10:00:00Z", total: 120, paid: false, plate: "AA-00-AA", orderNumber: "2026/10" },
    { id: "o2", number: "FT 1/2", issuedAt: "2026-12-10T10:00:00Z", total: 80.5, paid: true, plate: "BB-11-BB", orderNumber: "2026/8" },
    { id: "o3", number: "FT 1/1", issuedAt: "2026-12-01T10:00:00Z", total: 200, paid: false, onCredit: true, plate: "", orderNumber: "2026/5", creditNotes: [{ id: "n1", number: "NC 1/1", total: 50 }] },
    { id: "o4", number: "FT 1/4", issuedAt: "2026-12-22T10:00:00Z", total: 30, paid: false, plate: "CC-22-CC", creditNotes: [{ id: "n2", number: "NC 1/2", total: 30 }] },
  ];
  const data = buildContaCorrentePrint(invoices, (iso) => iso.slice(0, 10));
  assert.equal(data.rows.length, 4);
  assert.deepEqual(data.rows.map((r) => [r.number, r.description, r.total, r.paid, r.credited, r.owed, r.state]), [
    ["FT 1/3", "Obra 2026/10 · AA-00-AA", 120, 0, 0, 120, "Por pagar"],
    ["FT 1/2", "Obra 2026/8 · BB-11-BB", 80.5, 80.5, 0, 0, "Paga"],
    ["FT 1/1", "Obra 2026/5", 200, 0, 50, 150, "A crédito"],
    ["FT 1/4", "CC-22-CC", 30, 0, 30, 0, "Por pagar"],
  ]);
  assert.equal(data.rows[0].date, "2026-12-20");
  assert.deepEqual(data.rows[2].creditNotes, [{ number: "NC 1/1", total: 50 }]);
  assert.equal(data.totalInvoiced, 430.5);
  assert.equal(data.totalPaid, 80.5);
  assert.equal(data.totalCredited, 80);
  assert.equal(data.totalOwed, 270);
  assert.equal(data.totalOwed, Math.round(invoices.reduce((s, i) => s + invoiceOwed(i), 0) * 100) / 100);
  const empty = buildContaCorrentePrint([], (iso) => iso);
  assert.deepEqual([empty.rows.length, empty.totalOwed, empty.totalInvoiced], [0, 0, 0]);
});
