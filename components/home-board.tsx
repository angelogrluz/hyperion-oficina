"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BoardSection } from "@/lib/home-board";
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

/** Open obras as grouped lists: marca, modelo, cliente and valor. Clicking a row opens the obra. */
export function HomeBoard({ sections }: { sections: Array<BoardSection<HomeRow>> }) {
  const router = useRouter();
  return (
    <div className="grid gap-5" data-testid="quadro-obras">
      {sections.map((section) => {
        const sum = section.rows.reduce((total, row) => total + row.total, 0);
        return (
          <section key={section.key} data-testid={`secao-${section.key}`} aria-label={section.title}>
            <div className="flex items-baseline justify-between gap-3 border-b-2 border-[var(--charcoal)] pb-1">
              <h2 className="text-[24px] font-bold text-[var(--charcoal)]">
                {section.title} <span className="text-[19px] font-semibold text-[var(--steel)]">({section.rows.length})</span>
              </h2>
              {section.rows.length ? <span className="text-[19px] font-semibold tabular-nums text-[var(--steel)]">{formatEUR(sum)}</span> : null}
            </div>
            {section.rows.length === 0 ? (
              <p className="px-1 py-2 text-[18px] text-[var(--steel)]">Nenhuma obra.</p>
            ) : (
              <table className="w-full border-collapse text-[19px]">
                <thead>
                  <tr className="text-left text-[16px] tracking-wide text-[var(--steel)] uppercase">
                    <th className="w-[20%] px-2 py-1.5 font-semibold">Marca</th>
                    <th className="w-[24%] px-2 py-1.5 font-semibold">Modelo</th>
                    <th className="px-2 py-1.5 font-semibold">Cliente</th>
                    <th className="w-[16%] px-2 py-1.5 text-right font-semibold">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {section.rows.map((row) => (
                    <tr
                      key={row.id}
                      data-testid="linha-obra"
                      className="cursor-pointer border-t border-[var(--line)] bg-white hover:bg-[var(--mist)]"
                      onClick={() => router.push(row.href)}
                    >
                      <td className="px-2 py-2.5 font-semibold">
                        <Link href={row.href} className="block text-[var(--charcoal)]" onClick={(event) => event.stopPropagation()}>
                          {row.brand || <span className="font-normal text-[var(--steel)]">sem viatura</span>}
                        </Link>
                      </td>
                      <td className="px-2 py-2.5">{row.model}</td>
                      <td className="px-2 py-2.5">{row.client}</td>
                      <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{formatEUR(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
