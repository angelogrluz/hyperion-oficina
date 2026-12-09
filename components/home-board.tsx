"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock3, Lock, Package, Route, ShieldCheck, UserRound } from "lucide-react";
import { visibleSections, type BoardSection } from "@/lib/home-board";
import { formatEUR } from "@/lib/format";

export type HomeRow = {
  id: string;
  href: string;
  status: string;
  brand: string;
  model: string;
  client: string;
  total: number;
};

function SectionIcon({ section }: { section: BoardSection<HomeRow> }) {
  if (section.kind === "tecnico") return <UserRound className="size-5" aria-hidden />;
  if (section.key === "aguarda_material") return <Package className="size-5" aria-hidden />;
  if (section.key === "teste_estrada") return <Route className="size-5" aria-hidden />;
  if (section.key === "aguarda_verificacao") return <ShieldCheck className="size-5" aria-hidden />;
  if (section.kind === "fechadas") return <Lock className="size-5" aria-hidden />;
  return <Clock3 className="size-5" aria-hidden />;
}

/** Soft tint per section; the colours live in app/home-look.css. */
function toneOf(section: BoardSection<HomeRow>) {
  if (section.kind === "tecnico") return "tecnico";
  if (section.key === "aguarda_material") return "material";
  if (section.key === "teste_estrada") return "estrada";
  if (section.key === "aguarda_verificacao") return "verificacao";
  if (section.kind === "fechadas") return "fechadas";
  return "tecnico-espera";
}

/**
 * Open obras grouped by technician and waiting state: marca, modelo, cliente and valor.
 * Each section is a tinted chip (icon, name, count, total) above one rounded block of rows with hairline separators.
 * Sections with no obras are not shown. Clicking a row opens the obra.
 * The header row, the section header rows and the data rows share one grid, so the columns and the right edge of the
 * values line up exactly.
 */
export function HomeBoard({ sections }: { sections: Array<BoardSection<HomeRow>> }) {
  const router = useRouter();
  const shown = visibleSections(sections);
  if (shown.length === 0) return <p className="op-empty" data-testid="quadro-obras">Nenhuma obra em curso.</p>;
  return (
    <div className="op-board2 op-table-scale" data-testid="quadro-obras">
      <div className="op-cols" aria-hidden>
        <span>Marca</span>
        <span>Modelo</span>
        <span>Cliente</span>
        <span className="op-num">Valor</span>
      </div>
      {shown.map((section) => {
        const sum = section.rows.reduce((total, row) => total + row.total, 0);
        return (
          <section key={section.key} className={`op-sec op-tone-${toneOf(section)}`} data-testid={`secao-${section.key}`} aria-label={section.title}>
            <header className="op-sec-head">
              <span className="op-chip">
                <span className="op-chip-icon"><SectionIcon section={section} /></span>
                <h2 className="op-chip-title">{section.title}</h2>
                <span className="op-chip-count" aria-label={`${section.rows.length} obras`}>{section.rows.length}</span>
              </span>
              <span className="op-sec-total tabular-nums">{formatEUR(sum)}</span>
            </header>
            <ul className="op-rows">
              {section.rows.map((row) => (
                <li key={row.id} data-testid="linha-obra" className="op-pill" onClick={() => router.push(row.href)}>
                  <span className="op-brand">
                    <Link href={row.href} className="op-row-link" onClick={(event) => event.stopPropagation()}>
                      {row.brand || <span className="font-normal text-[var(--steel)]">sem viatura</span>}
                    </Link>
                  </span>
                  <span>{row.model}</span>
                  <span>{row.client || "Consumidor final"}</span>
                  <span className="op-num op-value tabular-nums">{formatEUR(row.total)}</span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
