"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { filterOpenClientBalances, type OpenBalancesSummary } from "@/lib/financeiro";
import { formatEUR } from "@/lib/format";

export function FinanceiroPage({ summary }: { summary: OpenBalancesSummary }) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => filterOpenClientBalances(summary.clients, query), [summary.clients, query]);

  return (
    <div data-testid="pagina-financeiro" className="grid gap-5 p-2">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold text-[var(--ink)]">Financeiro</h1>
          <p className="text-[16px] text-[var(--muted-text)]">
            Clientes com conta por regularizar. Clica num cliente para abrir a conta corrente.
          </p>
        </div>
        <div data-testid="financeiro-total-geral" className="rounded-xl border border-[var(--line)] bg-white px-5 py-3 text-right">
          <p className="text-[14px] uppercase text-[var(--muted-text)]">Total em aberto ({summary.clients.length} {summary.clients.length === 1 ? "cliente" : "clientes"})</p>
          <p className="text-[26px] font-semibold tabular-nums text-[#b42318]">{formatEUR(summary.grandTotal)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          data-testid="financeiro-pesquisa"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Pesquisar cliente…"
          aria-label="Pesquisar cliente"
          className="h-11 w-full max-w-md rounded-lg border border-[var(--line)] bg-white px-4 text-[16px] text-[var(--ink)] placeholder:text-[var(--muted-text)]"
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
        {visible.length === 0 ? (
          <p data-testid="financeiro-vazio" className="p-6 text-[16px] text-[var(--muted-text)]">
            {summary.clients.length === 0
              ? "Não existem contas por regularizar."
              : "Nenhum cliente encontrado com esse nome."}
          </p>
        ) : (
          <ul data-testid="financeiro-lista" className="divide-y divide-[var(--line)]">
            {visible.map((row) => (
              <li key={row.clientId}>
                <Link
                  href={`/clientes/${row.clientId}`}
                  data-testid="financeiro-cliente"
                  className="flex items-center justify-between gap-4 px-5 py-4 text-[17px] transition hover:bg-[var(--paper)]"
                >
                  <span className="font-semibold text-[var(--ink)]">{row.clientName}</span>
                  <span className="font-semibold tabular-nums text-[#b42318]">{formatEUR(row.totalOwed)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
