"use client";

import { useEffect, useState } from "react";
import { readCloudUser, signOut, supabase, updateOwnPassword } from "@/browser/src/cloud";
import { afterPasswordResetPath, isRecoveryUrl, passwordProblem, recoveryLinkError } from "@/lib/admin-login";
import { ProductMark } from "@/components/product-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const FLAG = "op-password-recovery";

function readFlag(): { active: boolean; fromAdmin: boolean } {
  try {
    const raw = sessionStorage.getItem(FLAG);
    if (!raw) return { active: false, fromAdmin: false };
    const parsed = JSON.parse(raw) as { fromAdmin?: boolean };
    return { active: true, fromAdmin: Boolean(parsed.fromAdmin) };
  } catch {
    return { active: false, fromAdmin: false };
  }
}

/** Runs once, before Supabase reads and clears the URL tokens. */
function captureRecoveryLanding() {
  if (typeof window === "undefined") return;
  try {
    const { hash, search, pathname } = window.location;
    if (isRecoveryUrl(hash, search) || recoveryLinkError(hash, search)) {
      const fromAdmin = new URLSearchParams(search).get("de") === "admin" || pathname.startsWith("/admin");
      sessionStorage.setItem(FLAG, JSON.stringify({ fromAdmin }));
    }
  } catch { /* storage unavailable */ }
}
captureRecoveryLanding();

export function isPasswordRecoveryPending() {
  if (typeof window === "undefined") return false;
  return readFlag().active || window.location.pathname.replace(/\/$/, "") === "/repor-password";
}

function clearFlag() {
  try { sessionStorage.removeItem(FLAG); } catch { /* ignore */ }
}

export function PasswordRecoveryPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [linkError] = useState(() => (typeof window === "undefined" ? "" : recoveryLinkError(window.location.hash, window.location.search)));

  useEffect(() => {
    document.title = "Nova palavra-passe · OficinaPlan";
    const db = supabase();
    if (!db) { setChecking(false); return; }
    let alive = true;
    const { data: sub } = db.auth.onAuthStateChange((_event, session) => {
      if (alive && session) { setHasSession(true); setChecking(false); }
    });
    void db.auth.getSession().then(({ data }) => {
      if (!alive) return;
      if (data.session) setHasSession(true);
      // Give the client a moment to read the tokens from the link.
      window.setTimeout(() => { if (alive) setChecking(false); }, 1500);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);

  const finish = async (target?: string) => {
    const flag = readFlag();
    clearFlag();
    const user = readCloudUser();
    const path = target ?? afterPasswordResetPath({ fromAdmin: flag.fromAdmin, platformAdmin: Boolean(user?.platformAdmin), slug: user?.slug ?? null });
    await signOut();
    window.location.assign(path);
  };

  return (
    <main className="grid min-h-screen place-items-center bg-[var(--paper)] px-5 py-10">
      <form
        className="grid w-full max-w-md gap-4 rounded-2xl bg-white p-8 shadow-[0_12px_40px_rgba(19,27,36,.08)]"
        data-testid="repor-password"
        onSubmit={(event) => {
          event.preventDefault();
          const problem = passwordProblem(password, confirm);
          if (problem) { setError(problem); return; }
          setError("");
          setPending(true);
          void updateOwnPassword(password).then(async (result) => {
            if (result.error) { setPending(false); setError(result.error); return; }
            const flag = readFlag();
            const user = readCloudUser();
            const path = afterPasswordResetPath({ fromAdmin: flag.fromAdmin, platformAdmin: Boolean(user?.platformAdmin), slug: user?.slug ?? null });
            setDone(path);
            setPending(false);
          });
        }}
      >
        <ProductMark />
        <h1 className="text-[26px] font-semibold text-[var(--ink)]">Definir nova palavra-passe</h1>
        {done ? (
          <>
            <p className="text-[16px] text-[var(--glow-deep)]" role="status" data-testid="repor-ok">Palavra-passe alterada. Entra outra vez com a palavra-passe nova.</p>
            <Button type="button" className="h-12 bg-[var(--ink)] text-[17px] hover:bg-[var(--graphite)]" onClick={() => { void finish(done); }}>Ir para o início de sessão</Button>
          </>
        ) : linkError || (!checking && !hasSession) ? (
          <>
            <p className="text-[16px] text-[#9c4036]" role="alert" data-testid="repor-invalido">{linkError || "Este link já não é válido ou expirou. Pede um novo link em «Esqueci-me da palavra-passe»."}</p>
            <button type="button" className="justify-self-start text-[15px] font-semibold text-[var(--glow-deep)]" onClick={() => { const admin = readFlag().fromAdmin; clearFlag(); window.location.assign(admin ? "/admin" : "/entrar"); }}>Voltar ao início de sessão</button>
          </>
        ) : checking ? (
          <p className="text-[16px] text-[var(--muted-text)]">A verificar o link…</p>
        ) : (
          <>
            <p className="text-[15px] text-[var(--muted-text)]">Escreve a palavra-passe nova (pelo menos 6 caracteres).</p>
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">Nova palavra-passe
              <span className="relative">
                <Input name="password" type={show ? "text" : "password"} required autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-12 border-[var(--line)] pr-16 text-[17px]" />
                <button type="button" className="absolute top-1/2 right-3 -translate-y-1/2 text-[14px] font-semibold text-[var(--glow-deep)]" onClick={() => setShow((value) => !value)}>{show ? "Ocultar" : "Mostrar"}</button>
              </span>
            </label>
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">Repetir a palavra-passe
              <Input name="confirm" type={show ? "text" : "password"} required autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} className="h-12 border-[var(--line)] text-[17px]" />
            </label>
            {error ? <p className="text-[15px] font-semibold text-[#9c4036]" role="alert">{error}</p> : null}
            <Button type="submit" disabled={pending} className="h-12 bg-[var(--ink)] text-[17px] hover:bg-[var(--graphite)]">{pending ? "A guardar…" : "Guardar palavra-passe"}</Button>
          </>
        )}
      </form>
    </main>
  );
}
