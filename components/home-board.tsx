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
  /** Preview «obras em quadrados»: matrícula shown at the top of the card. */
  plate?: string;
  /** «Teste de estrada»: name of the person the road test is assigned to. */
  assignee?: string;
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

function ObraSquare({ row }: { row: HomeRow }) {
  const router = useRouter();
  return (
    <li data-testid="quadrado-obra" className="oq-card" onClick={() => router.push(row.href)}>
      <div className="oq-plate-row">
        <Link href={row.href} className={`oq-plate-text${row.plate ? "" : " oq-plate-empty"}`} onClick={(event) => event.stopPropagation()}>{row.plate || "Sem matrícula"}</Link>
      </div>
      <div className="oq-vehicle">
        <span className="oq-brand">{row.brand || <span className="oq-muted">sem viatura</span>}</span>
        <span className="oq-model">{row.model}</span>
      </div>
      <p className="oq-client">{row.client || "Consumidor final"}</p>
      {row.assignee ? <p data-testid="obra-responsavel" className="oq-client font-semibold">{row.assignee}</p> : null}
      <p className="oq-value tabular-nums">{formatEUR(row.total)}<span className="oq-vat"> c/IVA</span></p>
    </li>
  );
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
    <div className="op-board2 oq-board" data-testid="quadro-obras">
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
            <ul className="oq-grid">
              {section.rows.map((row) => <ObraSquare key={row.id} row={row} />)}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
