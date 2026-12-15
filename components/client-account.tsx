"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { lineAmounts, round2 } from "@/lib/domain";
import { formatEUR, formatMediumDate } from "@/lib/format";
import { workshopPath } from "@/lib/workshop-slug";
import { invoiceOwed } from "@/lib/settle-invoice";

type Invoice = {
  id: string;
  number: string;
  issuedAt: string;
  total: number;
  paid: boolean;
  /** Issued with «Crédito»: unpaid on purpose, the amount stays here. */
  onCredit?: boolean;
  plate: string;
  /** Credit notes issued on this invoice; they lower what is still owed. */
  creditNotes?: Array<{ id: string; number: string; total: number; href: string }>;
};

function owed(invoice: Invoice) {
  return invoiceOwed(invoice);
}

function shareText(invoice: Invoice, kind: "fatura" | "recibo") {
  const title = kind === "fatura" ? "2.ª via da fatura" : "2.ª via do recibo";
  return `${title} ${invoice.number} de ${formatMediumDate(new Date(invoice.issuedAt))}, ${formatEUR(invoice.total)}.`;
}

/** «Crédito autorizado» on the client record. onChange is present only for people allowed to invoice. */
type CreditControl = { authorized: boolean; available: boolean; onChange?: (on: boolean) => void };

function CreditAuthorization({ credit }: { credit: CreditControl }) {
  const on = credit.available && credit.authorized;
  return (
    <section data-testid="credito-cliente" className="rounded-xl border border-[var(--line)] bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-[20px] font-semibold">Crédito ao cliente</h2>
          <p data-testid="credito-estado" className="text-[17px]">
            {!credit.available
              ? "Consumidor final (sem NIF) não pode ter crédito."
              : on
                ? "Crédito autorizado: ao faturar aparece «Crédito». A fatura fica por pagar na conta corrente."
                : "Sem crédito: ao faturar, «Crédito» não aparece para este cliente."}
          </p>
        </div>
        {credit.available ? (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            data-testid="credito-autorizado"
            disabled={!credit.onChange}
            onClick={() => credit.onChange?.(!on)}
            title={credit.onChange ? undefined : "Só quem pode faturar altera o crédito do cliente."}
            className={"flex min-h-12 items-center gap-3 rounded-full border-2 px-4 py-2 text-[18px] font-semibold disabled:opacity-60 " + (on ? "border-[var(--glow-deep)] bg-[var(--glow)] text-white" : "border-[var(--line)] bg-white text-[var(--ink)]")}
          >
            <span aria-hidden className={"relative inline-block h-7 w-12 rounded-full transition-colors " + (on ? "bg-white/40" : "bg-[#d0d0dc]")}>
              <span className={"absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all " + (on ? "left-6" : "left-1")} />
            </span>
            Crédito autorizado: {on ? "Sim" : "Não"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function ClientAccount({ client, invoices, onSettle, credit }: { client: { id: string; name: string; nif: string; phone: string; email: string }; invoices: Invoice[]; /** Present only for people allowed to register payments. */ onSettle?: (invoiceId: string) => Promise<{ ok: boolean; error?: string }>; credit?: CreditControl }) {
  const [openOnly, setOpenOnly] = useState(false);
  const [settling, setSettling] = useState<Invoice | null>(null);
  const [settlePending, setSettlePending] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const rows = invoices.filter((invoice) => !openOnly || !invoice.paid);
  const due = round2(invoices.reduce((sum, invoice) => sum + owed(invoice), 0));
  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-[26px] font-semibold">{client.name}</h1>
        <p className="text-[16px] text-[var(--muted-text)]">NIF {client.nif || "—"} · {client.phone || "sem telefone"} · {client.email || "sem e-mail"}</p>
      </div>
      {credit ? <CreditAuthorization credit={credit} /> : null}
      <section data-testid="conta-corrente" className="rounded-xl border border-[var(--line)] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div>
            <h2 className="text-[20px] font-semibold">Conta corrente</h2>
            <p className="text-[16px]">Em dívida: <span data-testid="saldo" className="font-semibold">{formatEUR(due)}</span></p>
          </div>
          <label className="flex items-center gap-2 text-[16px]">
            <input data-testid="por-pagar" type="checkbox" checked={openOnly} onChange={(event) => setOpenOnly(event.target.checked)} />
            Por pagar
          </label>
        </div>
        <table className="op-table-scale w-full text-[16px]">
          <thead>
            <tr className="text-left text-[14px] text-[var(--muted-text)]">
              <th className="px-3 py-2">Data</th>
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2 text-right">Valor</th>
              <th className="px-3 py-2 text-right">Pago</th>
              <th className="px-3 py-2 text-right">Em dívida</th>
              <th className="px-3 py-2">2.ª via</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={6} className="px-3 py-4 text-[var(--steel)]">Ainda não há faturas neste filtro.</td></tr> : rows.map((invoice) => {
              const text = encodeURIComponent(shareText(invoice, "fatura"));
              const receipt = encodeURIComponent(shareText(invoice, "recibo"));
              const phone = client.phone.replace(/\D/g, "");
              return (
                <tr key={invoice.id} data-testid="conta-linha" className="border-t border-[#eaeaf2]">
                  <td className="px-3 py-2">{formatMediumDate(new Date(invoice.issuedAt))}</td>
                  <td className="px-3 py-2">{invoice.number}<span className="block text-[13px] text-[var(--steel)]">{invoice.plate}</span>
                    {invoice.onCredit && !invoice.paid ? <span data-testid="conta-credito" className="block text-[13px] font-semibold text-[var(--glow-deep)]">A crédito</span> : null}
                    {(invoice.creditNotes ?? []).map((note) => (
                      <a key={note.id} data-testid="conta-nota-credito" href={workshopPath(note.href)} className="block text-[14px] text-[#b42318]">Nota de crédito {note.number} · −{formatEUR(note.total)}</a>
                    ))}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatEUR(invoice.total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{invoice.paid ? formatEUR(invoice.total) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatEUR(owed(invoice))}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-[14px]">
                      {!invoice.paid && onSettle ? <button type="button" data-testid="conta-liquidar" className="h-11 rounded-lg bg-[#1f9d55] px-5 text-[18px] font-semibold text-white hover:bg-[#188a48]" onClick={() => { setSettleError(null); setSettling(invoice); }}>Liquidar</button> : null}
                      <a className="rounded border border-[var(--glow)] px-2 py-1 text-[var(--glow)]" href={workshopPath(`/ordens/${invoice.id}/fatura?imprimir=1`)}>Imprimir fatura</a>
                      <a className="rounded border px-2 py-1" href={`mailto:${client.email}?subject=${encodeURIComponent(`Fatura ${invoice.number}`)}&body=${text}`}>E-mail</a>
                      <a className="rounded border px-2 py-1" href={`https://wa.me/${phone}?text=${text}`}>WhatsApp</a>
                      {invoice.paid ? (
                        <>
                          <a className="rounded border border-[var(--glow)] px-2 py-1 text-[var(--glow)]" href={workshopPath(`/ordens/${invoice.id}/recibo?imprimir=1`)}>Imprimir recibo</a>
                          <a className="rounded border px-2 py-1" href={`mailto:${client.email}?subject=${encodeURIComponent(`Recibo ${invoice.number}`)}&body=${receipt}`}>E-mail recibo</a>
                          <a className="rounded border px-2 py-1" href={`https://wa.me/${phone}?text=${receipt}`}>WhatsApp recibo</a>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <Dialog open={settling !== null} onOpenChange={(open) => { if (!open && !settlePending) setSettling(null); }}>
        <DialogContent className="sm:max-w-md" data-testid="dialogo-liquidar">
          <DialogHeader>
            <DialogTitle className="text-[24px]">Liquidar fatura {settling?.number}</DialogTitle>
            <DialogDescription className="text-[18px] leading-snug text-[var(--ink)]">
              Confirmas que o cliente pagou {settling ? formatEUR(owed(settling)) : ""}? A fatura fica como paga e o valor sai da conta corrente. Não é emitido nenhum documento.
            </DialogDescription>
          </DialogHeader>
          {settleError ? <p data-testid="liquidar-erro" className="text-[18px] text-[#b42318]">{settleError}</p> : null}
          <DialogFooter className="gap-3 sm:gap-3">
            <button type="button" data-testid="liquidar-cancelar" className="h-12 rounded-lg border border-[var(--line)] bg-white px-6 text-[18px] font-medium" disabled={settlePending} onClick={() => setSettling(null)}>Cancelar</button>
            <button
              type="button"
              data-testid="liquidar-confirmar"
              className="h-12 rounded-lg bg-[#1f9d55] px-6 text-[18px] font-semibold text-white hover:bg-[#188a48] disabled:opacity-60"
              disabled={settlePending}
              onClick={() => {
                if (!settling || !onSettle) return;
                setSettlePending(true);
                void onSettle(settling.id).then((result) => {
                  setSettlePending(false);
                  if (!result.ok) { setSettleError(result.error ?? "Não foi possível liquidar a fatura."); return; }
                  setSettling(null);
                });
              }}
            >
              Sim, liquidar
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function invoiceTotal(lines: Array<{ quantity: number; unitPrice: number; discountPercent?: number; vatRate: number }>) {
  return round2(lines.reduce((sum, line) => sum + lineAmounts({ quantity: line.quantity, unitPrice: line.unitPrice, unitCost: 0, discountPercent: line.discountPercent ?? 0, vatRate: line.vatRate }).total, 0));
}
