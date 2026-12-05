"use client";

import { useMemo, useState } from "react";
import { useSyncExternalStore } from "react";
import { currentQuarter, quarterTotals, yearMonthTotals } from "@/lib/financial-analysis";
import { formatEUR } from "@/lib/format";
import { readCompanySettings, subscribeCompanySettings } from "@/lib/company-settings";

type Order = { status: string; sign?: 1 | -1; invoiceNumber: string | null; invoiceIssuedAt: string | null; dateOut: string | null; updatedAt: string; lines: Array<{ quantity: number; unitPrice: number; unitCost?: number; discountPercent?: number; vatRate: number }> };
type Purchase = { id: string; date: string; voided: boolean; documentType?: string; countsForVat?: boolean };
type PurchaseLine = { purchaseId: string; quantity: number; cost: number; vatRate: number };

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

export function ResultsPage({ orders, purchases, purchaseLines }: { orders: Order[]; purchases: Purchase[]; purchaseLines: PurchaseLine[] }) {
  const now = currentQuarter();
  const [year, setYear] = useState(now.year);
  const [quarter, setQuarter] = useState(now.quarter);
  const targets = useSyncExternalStore(subscribeCompanySettings, () => readCompanySettings().targets?.[String(year)], () => undefined);
  const months = useMemo(() => yearMonthTotals(orders, purchases, purchaseLines, year), [orders, purchases, purchaseLines, year]);
  const totals = useMemo(() => quarterTotals(orders, purchases, purchaseLines, year, quarter), [orders, purchases, purchaseLines, year, quarter]);

  return (
    <section data-testid="resultados" className="max-w-3xl rounded-xl border border-[var(--line)] bg-white">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
        <div>
          <h1 className="text-[22px] font-semibold">Análise financeira</h1>
          <p className="text-[16px] text-[var(--muted-text)]">Estimativa de IVA do trimestre. O valor oficial é o da declaração do contabilista.</p>
        </div>
        <div className="flex gap-2">
          <label className="text-[16px]">Ano
            <input data-testid="resultado-ano" type="number" value={year} onChange={(event) => setYear(Number(event.target.value) || year)} className="mt-1 block h-10 w-24 rounded-lg border px-2 text-[18px]" />
          </label>
          <label className="text-[16px]">Trimestre
            <select data-testid="resultado-trimestre" value={quarter} onChange={(event) => setQuarter(Number(event.target.value))} className="mt-1 block h-10 rounded-lg border px-2 text-[18px]">
              {[1, 2, 3, 4].map((item) => <option key={item} value={item}>{item}.º trimestre</option>)}
            </select>
          </label>
        </div>
      </div>
      <table className="w-full text-[18px]">
        <tbody>
          <tr className="border-t border-[var(--line)]"><td className="px-4 py-3">Faturação (com IVA)</td><td data-testid="faturacao-total" className="px-4 py-3 text-right font-semibold tabular-nums">{formatEUR(totals.salesTotal)}</td></tr>
          <tr className="border-t border-[var(--line)]"><td className="px-4 py-3">Compras lançadas (sem IVA)</td><td data-testid="compras-base" className="px-4 py-3 text-right font-semibold tabular-nums">{formatEUR(totals.purchaseBase)}</td></tr>
          <tr className="border-t border-[var(--line)]"><td className="px-4 py-3">Compras lançadas (com IVA)</td><td data-testid="compras-total" className="px-4 py-3 text-right font-semibold tabular-nums">{formatEUR(totals.purchaseTotal)}</td></tr>
          <tr className="border-t border-[var(--line)]"><td className="px-4 py-3">IVA liquidado nas faturas</td><td data-testid="iva-liquidado" className="px-4 py-3 text-right font-semibold tabular-nums">{formatEUR(totals.salesVat)}</td></tr>
          <tr className="border-t border-[var(--line)]"><td className="px-4 py-3">IVA dedutível nas compras</td><td data-testid="iva-dedutivel" className="px-4 py-3 text-right font-semibold tabular-nums">{formatEUR(totals.purchaseVat)}</td></tr>
          <tr className="border-t border-[var(--line)] bg-[var(--mist)]"><td className="px-4 py-3 font-semibold">IVA a pagar (estimativa)</td><td data-testid="iva-pagar" className="px-4 py-3 text-right text-[20px] font-semibold tabular-nums text-[var(--glow)]">{formatEUR(totals.due)}</td></tr>
        </tbody>
      </table>
      <p data-testid="iva-formula" className="border-t border-[var(--line)] px-4 py-3 text-[16px] text-[var(--muted-text)]">
        IVA a pagar = IVA das vendas − IVA das compras. Entram as faturas emitidas e as compras lançadas (incluindo documentos importados, mesmo quando não movimentam stock). As compras anuladas e as notas de crédito são descontadas. Esta é uma estimativa; o valor oficial é o da declaração do contabilista.
      </p>
      <div className="border-t border-[var(--line)] px-4 py-3">
        <h2 className="text-[18px] font-semibold">Objetivos de {year}</h2>
        <p className="text-[16px] text-[var(--muted-text)]">A faturação é o total faturado. A margem bruta compara o preço sem IVA com o custo. As compras são o total lançado no mês, sem IVA.</p>
        <table className="mt-2 w-full text-[18px]">
          <thead><tr className="text-left text-[var(--muted-text)]"><th className="py-1">Mês</th><th className="text-right">Faturação</th><th className="text-right">Objetivo</th><th className="text-right">Compras</th><th className="text-right">Margem</th><th className="text-right">Objetivo</th></tr></thead>
          <tbody>
            {months.map((month, index) => (
              <tr key={index} className="border-t border-[var(--line)]">
                <td className="py-1">{MONTHS[index]}</td>
                <td className="text-right tabular-nums">{formatEUR(month.revenue)}</td>
                <td className="text-right tabular-nums">{formatEUR(targets?.months[index]?.revenue ?? 0)}</td>
                <td className="text-right tabular-nums">{formatEUR(month.purchaseBase)}</td>
                <td className="text-right tabular-nums">{month.marginPct.toLocaleString("pt-PT")}%</td>
                <td className="text-right tabular-nums">{(targets?.months[index]?.margin ?? 0).toLocaleString("pt-PT")}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
