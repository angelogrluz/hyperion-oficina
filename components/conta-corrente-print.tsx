"use client";

import { useEffect } from "react";
import { CompanyBlock, CompanyFooter } from "@/components/company-block";
import { PrintButton } from "@/components/print-button";
import { buildContaCorrentePrint, type ContaCorrenteInvoice } from "@/lib/conta-corrente-print";
import { formatEUR, formatMediumDate } from "@/lib/format";
import { workshopPath } from "@/lib/workshop-slug";

export type ContaCorrenteClient = { id: string; name: string; nif: string; phone: string; email: string; address?: string; postalCode?: string; city?: string };

/** A4 «Conta corrente», in the same style as the printed orçamento. */
export function ContaCorrentePrint({ client, invoices, autoPrint = false }: { client: ContaCorrenteClient; invoices: ContaCorrenteInvoice[]; autoPrint?: boolean }) {
  useEffect(() => {
    document.title = `Conta corrente · ${client.name}`;
    if (!autoPrint) return;
    const timer = window.setTimeout(() => window.print(), 500);
    return () => window.clearTimeout(timer);
  }, [autoPrint, client.name]);
  const data = buildContaCorrentePrint(invoices, (iso) => formatMediumDate(new Date(iso)));
  const issued = formatMediumDate(new Date());
  const addressLines = [client.address, [client.postalCode, client.city].filter(Boolean).join(" ")].filter((line) => line && line.trim());
  return (
    <main className="min-h-screen bg-stone-200 px-4 py-6 print:bg-white print:p-0">
      <style>{"@media print { @page { size: A4; margin: 12mm; } }"}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-3">
        <a href={workshopPath(`/clientes/${client.id}`)} className="text-[15px] font-medium text-[var(--glow)]">Voltar à conta corrente</a>
        <PrintButton />
      </div>
      <article data-testid="conta-corrente-impressao" className="print-keep mx-auto max-w-[210mm] bg-white px-8 py-8 text-[12px] leading-snug text-black shadow-sm ring-1 ring-black/10 print:shadow-none print:ring-0">
        <div className="grid grid-cols-2 items-start gap-6">
          <CompanyBlock showIban />
          <div>
            <p className="text-right text-[18px] font-bold">Conta corrente</p>
            <p className="text-right">Data de emissão: {issued}</p>
            <div className="mt-6">
              <p className="font-bold">{client.name}</p>
              {addressLines.length ? addressLines.map((line) => <p key={line}>{line}</p>) : null}
              {client.nif ? <p>Contribuinte: {client.nif}</p> : null}
              {client.phone ? <p>Tel.: {client.phone}</p> : null}
              {client.email ? <p>E-mail: {client.email}</p> : null}
            </div>
          </div>
        </div>

        <table className="mt-6 w-full border-collapse text-[11px]">
          <thead>
            <tr className="border-y border-neutral-600 bg-neutral-100 text-left">
              <th className="px-1 py-1 font-semibold">Data</th>
              <th className="px-1 py-1 font-semibold">Documento</th>
              <th className="px-1 py-1 font-semibold">Descrição</th>
              <th className="px-1 py-1 text-right font-semibold">Total</th>
              <th className="px-1 py-1 text-right font-semibold">Pago / creditado</th>
              <th className="px-1 py-1 text-right font-semibold">Em dívida</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 ? (
              <tr><td colSpan={6} className="px-1 py-3 text-neutral-600">Este cliente ainda não tem faturas.</td></tr>
            ) : data.rows.map((row) => (
              <tr key={row.id} className="border-b border-neutral-300 align-top" data-testid="conta-impressao-linha">
                <td className="px-1 py-1 whitespace-nowrap">{row.date}</td>
                <td className="px-1 py-1">
                  <p>{row.number}</p>
                  {row.creditNotes.map((note) => <p key={note.number} className="text-neutral-700">Nota de crédito {note.number} · −{formatEUR(note.total)}</p>)}
                </td>
                <td className="px-1 py-1">
                  <p>{row.description}</p>
                  <p className="text-neutral-600">{row.state}</p>
                </td>
                <td className="px-1 py-1 text-right tabular-nums">{formatEUR(row.total)}</td>
                <td className="px-1 py-1 text-right tabular-nums">
                  {row.paid > 0 ? <p>{formatEUR(row.paid)}</p> : null}
                  {row.credited > 0 ? <p>Creditado {formatEUR(row.credited)}</p> : null}
                  {row.paid === 0 && row.credited === 0 ? "—" : null}
                </td>
                <td className="px-1 py-1 text-right tabular-nums">{formatEUR(row.owed)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 flex justify-end">
          <table className="w-[280px] border-collapse text-[12px]">
            <tbody>
              <tr><td className="py-1">Total faturado</td><td className="py-1 text-right tabular-nums" data-testid="conta-impressao-faturado">{formatEUR(data.totalInvoiced)}</td></tr>
              <tr><td className="py-1">Total pago</td><td className="py-1 text-right tabular-nums">{formatEUR(data.totalPaid)}</td></tr>
              {data.totalCredited > 0 ? <tr><td className="py-1">Total creditado</td><td className="py-1 text-right tabular-nums">{formatEUR(data.totalCredited)}</td></tr> : null}
              <tr className="border-t-2 border-neutral-700 text-[14px] font-bold"><td className="py-1">Total em dívida</td><td className="py-1 text-right tabular-nums" data-testid="conta-impressao-divida">{formatEUR(data.totalOwed)}</td></tr>
            </tbody>
          </table>
        </div>

        <p className="mt-6 text-[11px] text-neutral-700">Documento sem valor fiscal. Extrato da conta corrente emitido a {issued}.</p>
        <CompanyFooter />
      </article>
    </main>
  );
}
