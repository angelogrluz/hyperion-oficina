"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { goBack } from "@/lib/nav-history";
import { readSession } from "@/browser/src/shims/auth";
import { readCloudUser } from "@/browser/src/cloud";
import { readCompanySettings, subscribeCompanySettings } from "@/lib/company-settings";

export function MarkIcon({ className = "h-9 w-9", onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill={onDark ? "var(--graphite)" : "var(--ink)"} />
      <rect x="14" y="18" width="36" height="30" rx="4" fill="none" stroke="#d7eefb" strokeWidth="3" />
      <path d="M14 28h36" stroke="#d7eefb" strokeWidth="3" />
      <path d="M24 14v8M40 14v8" stroke="#7ec8ff" strokeWidth="3" strokeLinecap="round" />
      <path d="M24 40l6 6 12-14" fill="none" stroke="var(--glow)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ProductMark({ light = false, wordmark = true, className = "" }: { light?: boolean; wordmark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <MarkIcon onDark={light} />
      {wordmark ? <span className={`text-[22px] font-semibold tracking-tight ${light ? "text-white" : "text-[var(--ink)]"}`}>OficinaPlan</span> : null}
    </span>
  );
}

/**
 * The workshop logo uploaded in Definições (logoMode «custom»), or "" when none is uploaded.
 * Unlike companyLogoSrc it never falls back to the bundled logo: the Modo oficina header keeps «OficinaPlan» then.
 */
export function uploadedCompanyLogo(settings = readCompanySettings()) {
  return settings.logoMode === "custom" && settings.logoDataUrl ? settings.logoDataUrl : "";
}

export function ProductBackButton({ light = false, onBeforeBack, workshopLogo = false }: { light?: boolean; onBeforeBack?: () => boolean; workshopLogo?: boolean }) {
  const router = useRouter();
  useEffect(() => { document.title = "OficinaPlan"; }, []);
  const company = useSyncExternalStore(subscribeCompanySettings, readCompanySettings, readCompanySettings);
  const logo = workshopLogo ? uploadedCompanyLogo(company) : "";
  return (
    <button
      type="button"
      data-testid="marca-logo"
      aria-label="Retroceder"
      title="OficinaPlan"
      className="block w-full cursor-pointer text-left"
      onClick={() => {
        if (onBeforeBack?.()) return;
        if (readSession()?.role === "mecanico" || readCloudUser()?.role === "tecnico") return;
        const previous = goBack();
        if (previous) router.push(previous);
      }}
    >
      {logo ? <img src={logo} alt="Logótipo da oficina" data-testid="logotipo-oficina" className="block h-12 max-w-[200px] object-contain object-left sm:h-14" /> : <ProductMark light={light} />}
    </button>
  );
}
