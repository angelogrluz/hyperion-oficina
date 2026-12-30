/**
 * Login and password recovery for the platform administration (/admin) and the generic /entrar page.
 * The admin account can be identified by its username (e.g. «admin») or by its e-mail.
 */

export type AdminLoginKind = "empty" | "email" | "username";

/** «@» means an e-mail; anything else is treated as a username. */
export function classifyAdminLogin(value: string): { kind: AdminLoginKind; value: string } {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return { kind: "empty", value: "" };
  if (trimmed.includes("@")) return { kind: "email", value: trimmed.toLowerCase() };
  return { kind: "username", value: trimmed.toLowerCase() };
}

export const ADMIN_LOGIN_ERROR = "Utilizador ou palavra-passe errados.";
export const ADMIN_RESET_NEUTRAL = "Se existir uma conta de administração com este utilizador, enviámos um e-mail com um link para definires uma palavra-passe nova. Vê também o spam.";
export const OWNER_RESET_NEUTRAL = "Se este utilizador for o administrador da oficina, enviámos um e-mail com um link para definires uma palavra-passe nova. Vê também o spam.";

/** Minimal surface of the Supabase client used here, so the flow can be unit-tested with fakes. */
export type AdminAuthDeps = {
  /** Server-side lookup: e-mail of the platform admin matching this username/e-mail, or null. */
  lookupAdminEmail: (login: string) => Promise<string | null>;
  signInWithEmail: (email: string, password: string) => Promise<{ ok: boolean }>;
  sendReset: (email: string, redirectTo: string) => Promise<{ ok: boolean }>;
};

/**
 * Resolves what was typed to the e-mail used for signing in.
 * - e-mail: used as typed (the caller still checks afterwards that the account is a platform admin);
 * - username: resolved on the server, only among platform admins.
 */
export async function resolveAdminLoginEmail(login: string, lookupAdminEmail: AdminAuthDeps["lookupAdminEmail"]): Promise<string | null> {
  const parsed = classifyAdminLogin(login);
  if (parsed.kind === "empty") return null;
  if (parsed.kind === "email") return parsed.value;
  try {
    const email = await lookupAdminEmail(parsed.value);
    return email ? email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function adminSignIn(login: string, password: string, deps: AdminAuthDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = classifyAdminLogin(login);
  if (parsed.kind === "empty") return { ok: false, error: "Indica o utilizador." };
  if (!password) return { ok: false, error: "Indica a palavra-passe." };
  const email = await resolveAdminLoginEmail(login, deps.lookupAdminEmail);
  if (!email) return { ok: false, error: ADMIN_LOGIN_ERROR };
  const result = await deps.signInWithEmail(email, password);
  if (!result.ok) return { ok: false, error: ADMIN_LOGIN_ERROR };
  return { ok: true };
}

/** Always answers with the same neutral message, so nobody can find out whether the account exists. */
export async function adminRequestPasswordReset(login: string, deps: AdminAuthDeps, redirectTo: string): Promise<{ error?: string; message?: string }> {
  const parsed = classifyAdminLogin(login);
  if (parsed.kind === "empty") return { error: "Indica o utilizador." };
  let email: string | null = null;
  try {
    email = await deps.lookupAdminEmail(parsed.value);
  } catch {
    email = null;
  }
  if (email) {
    try { await deps.sendReset(email.trim().toLowerCase(), redirectTo); } catch { /* neutral answer anyway */ }
  }
  return { message: ADMIN_RESET_NEUTRAL };
}

export const PASSWORD_RESET_PATH = "/repor-password";

export function passwordResetRedirect(origin: string, from: "admin" | "oficina" = "oficina") {
  const base = origin.replace(/\/$/, "");
  return `${base}${PASSWORD_RESET_PATH}${from === "admin" ? "?de=admin" : ""}`;
}

/** True when the URL is a Supabase password-recovery link (hash tokens or ?type=recovery). */
export function isRecoveryUrl(hash: string, search: string) {
  const h = new URLSearchParams((hash ?? "").replace(/^#/, ""));
  const s = new URLSearchParams((search ?? "").replace(/^\?/, ""));
  return h.get("type") === "recovery" || s.get("type") === "recovery";
}

export function recoveryLinkError(hash: string, search: string) {
  const h = new URLSearchParams((hash ?? "").replace(/^#/, ""));
  const s = new URLSearchParams((search ?? "").replace(/^\?/, ""));
  const code = h.get("error_code") || s.get("error_code") || h.get("error") || s.get("error");
  if (!code) return "";
  return "Este link já não é válido ou expirou. Pede um novo link em «Esqueci-me da palavra-passe».";
}

export function passwordProblem(password: string, confirm: string) {
  if (password.length < 6) return "A palavra-passe deve ter pelo menos 6 caracteres.";
  if (password !== confirm) return "As duas palavras-passe não são iguais.";
  return "";
}

/** Where to go after setting the new password. */
export function afterPasswordResetPath(options: { fromAdmin: boolean; platformAdmin: boolean; slug: string | null }) {
  if (options.fromAdmin || options.platformAdmin) return "/admin";
  return options.slug ? `/${options.slug}` : "/entrar";
}
