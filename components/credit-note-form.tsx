"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatEUR, formatMediumDate } from "@/lib/format";
import { lineKindLabel, toLineKind } from "@/lib/line-kinds";
import { CREDIT_REASONS, fullSelection, planCreditNote, type CreditableLine, type CreditNote } from "@/lib/credit-notes";

const qty = (value: number) => value.toLocaleString("pt-PT", { maximumFractionDigits: 3 });

export type CreditIssueResult = { ok: true; number: string; total: number; noteId: string; stockReturned: number } | { ok: false; error: string };

/**
 * «Nota de crédito» for an issued invoice: pick lines and quantities (or the whole invoice), a reason,
 * check the preview and issue it once. Already credited quantities are taken off what can be credited.
 */
export function CreditNoteForm({
  orderNumber,
  invoiceNumber,
  orderHref,
  lines,
  notes,
  noteHref,
  blockedReason,
  onIssue,
}: {
  orderNumber: string;
  invoiceNumber: string;
  orderHref: string;
  lines: CreditableLine[];
  notes: CreditNote[];
  noteHref: (noteId: string) => string;
  blockedReason?: string | null;
  onIssue: (selection: Record<string, number>, reason: string) => Promise<CreditIssueResult>;
}) {
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [reasonPick, setReasonPick] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [step, setStep] = useState<"edit" | "confirm">("edit");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<CreditIssueResult, { ok: true }> | null>(null);
  const reason = [reasonPick, reasonText.trim()].filter(Boolean).join(" — ");
  const preview = useMemo(() => planCreditNote(lines, selection, "pré-visualização"), [lines, selection]);
  const plan = useMemo(() => planCreditNote(lines, selection, reason), [lines, selection, reason]);
  const anyRemaining = lines.some((line) => line.remaining > 0);
  const touched = Object.values(selection).some((value) => value.trim() !== "" && value.trim() !== "0");
  const invoicedTotal = useMemo(() => {
    const all = planCreditNote(lines.map((line) => ({ ...line, remaining: line.invoiced })), Object.fromEntries(lines.map((line) => [line.id, line.invoiced])), "total da fatura");
    return all.ok ? all.total : 0;
  }, [lines]);
  const creditedTotal = notes.reduce((sum, note) => sum + note.total, 0);

  function setQty(id: string, value: string) {
    setError(null);
    setSelection((current) => ({ ...current, [id]: value }));
  }

  function creditAll() {
    setError(null);
    const all = fullSelection(lines);
    setSelection(Object.fromEntries(Object.entries(all).map(([id, value]) => [id, String(value).replace(".", ",")])));
  }

  async function issue() {
    if (!plan.ok || pending) return;
    setPending(true);
    setError(null);
    const numeric = Object.fromEntries(plan.lines.map((line) => [line.lineId, line.quantity]));
    const result = await onIssue(numeric, reason).catch((caught: unknown) => ({ ok: false as const, error: caught instanceof Error ? caught.message : "Falhou a emissão." }));
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDone(result);
    setSelection({});
    setReasonPick("");
    setReasonText("");
    setStep("edit");
  }

  return (
    <section data-testid="nota-credito" className="grid max-w-5xl gap-4 text-[17px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold text-[var(--ink)]">Nota de crédito</h1>
          <p className="text-[18px] text-[var(--muted-text)]">Fatura <span className="font-semibold text-[var(--ink)]">{invoiceNumber}</span> · obra {orderNumber} · total {formatEUR(invoicedTotal)}{creditedTotal > 0 ? ` · já creditado ${formatEUR(creditedTotal)}` : ""}</p>
        </div>
        <Link href={orderHref} className="text-[17px] font-medium text-[var(--glow)]">Voltar à folha</Link>
      </div>

      {done ? (
        <div data-testid="nota-credito-emitida" className="rounded-xl border border-[#1f9d55] bg-[#effaf3] px-4 py-3 text-[18px]">
          <p className="font-semibold">Nota de crédito {done.number} emitida: {formatEUR(done.total)}.</p>
          {done.stockReturned > 0 ? <p className="text-[16px]">As peças devolvidas voltaram ao stock.</p> : null}
          <Link href={noteHref(done.noteId)} className="mt-2 inline-flex h-11 items-center rounded-lg bg-[var(--glow)] px-4 font-semibold text-white">Abrir nota de crédito</Link>
        </div>
      ) : null}

      {notes.length ? (
        <div className="rounded-xl border border-[var(--line)] bg-white">
          <h2 className="border-b border-[var(--line)] px-4 py-2 text-[19px] font-semibold">Notas de crédito desta fatura</h2>
          <ul className="divide-y divide-[var(--line)]">
            {notes.map((note) => (
              <li key={note.id} data-testid="nota-credito-linha" className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                <span>
                  <span className="block font-semibold">{note.number}</span>
                  <span className="text-[15px] text-[var(--muted-text)]">{formatMediumDate(new Date(note.issuedAt))} · {note.reason}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">−{formatEUR(note.total)}</span>
                  <Link href={noteHref(note.id)} className="inline-flex h-10 items-center rounded-lg border border-[var(--glow)] px-3 font-medium text-[var(--glow)]">Abrir</Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {blockedReason ? (
        <p data-testid="nota-credito-bloqueada" className="rounded-xl border border-[var(--line)] bg-[var(--mist)] px-4 py-3 text-[18px]">{blockedReason}</p>
      ) : !anyRemaining ? (
        <p className="rounded-xl border border-[var(--line)] bg-[var(--mist)] px-4 py-3 text-[18px]">Esta fatura já foi toda creditada.</p>
      ) : step === "edit" ? (
        <>
          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2">
              <h2 className="text-[19px] font-semibold">Linhas a creditar</h2>
              <span className="flex gap-2">
                <button type="button" data-testid="creditar-tudo" className="h-10 rounded-lg border border-[var(--glow)] bg-white px-3 font-medium text-[var(--glow)]" onClick={creditAll}>Creditar a fatura toda</button>
                {touched ? <button type="button" className="h-10 rounded-lg border px-3" onClick={() => setSelection({})}>Limpar</button> : null}
              </span>
            </div>
            <table className="w-full text-[17px]">
              <thead>
                <tr className="text-left text-[15px] text-[var(--muted-text)]">
                  <th className="px-3 py-2">Descrição</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2 text-right">Preço s/IVA</th>
                  <th className="px-3 py-2 text-right">Faturado</th>
                  <th className="px-3 py-2 text-right">Já creditado</th>
                  <th className="px-3 py-2 text-right">A creditar</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-t border-[#eaeaf2]">
                    <td className="px-3 py-2">
                      {line.description}
                      {line.ref ? <span className="block text-[14px] text-[var(--steel)]">{line.ref}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-[15px]">{lineKindLabel(toLineKind(line.kind))}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatEUR(line.unitPrice)}{line.discountPercent ? <span className="block text-[14px] text-[var(--steel)]">desc. {qty(line.discountPercent)}%</span> : null}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{qty(line.invoiced)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.credited ? qty(line.credited) : "—"}</td>
                    <td className="px-3 py-2 text-right">
                      {line.remaining > 0 ? (
                        <input
                          data-testid={`creditar-${line.index}`}
                          inputMode="decimal"
                          aria-label={`Quantidade a creditar: ${line.description}`}
                          placeholder={`até ${qty(line.remaining)}`}
                          value={selection[line.id] ?? ""}
                          onChange={(event) => setQty(line.id, event.target.value)}
                          className="h-10 w-28 rounded-lg border px-2 text-right text-[18px] tabular-nums"
                        />
                      ) : <span className="text-[15px] text-[var(--steel)]">creditada</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-2 rounded-xl border border-[var(--line)] bg-white px-4 py-3">
            <label className="grid gap-1 text-[17px] font-semibold">Motivo (obrigatório)
              <select data-testid="motivo" value={reasonPick} onChange={(event) => setReasonPick(event.target.value)} className="h-11 rounded-lg border px-2 text-[18px] font-normal">
                <option value="">Escolhe o motivo…</option>
                {CREDIT_REASONS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[16px]">Detalhe do motivo {reasonPick ? "(opcional)" : ""}
              <textarea data-testid="motivo-texto" value={reasonText} maxLength={200} onChange={(event) => setReasonText(event.target.value)} rows={2} className="rounded-lg border px-2 py-1 text-[18px]" placeholder="Ex.: o cliente devolveu o filtro, não serviu" />
            </label>
          </div>

          <div data-testid="nota-credito-previa" className="grid gap-1 rounded-xl border border-[var(--line)] bg-[var(--mist)] px-4 py-3 text-[18px]">
            <div className="flex justify-between"><span>Base (sem IVA)</span><span className="tabular-nums">{formatEUR(preview.ok ? preview.base : 0)}</span></div>
            <div className="flex justify-between"><span>IVA</span><span className="tabular-nums">{formatEUR(preview.ok ? preview.vat : 0)}</span></div>
            <div className="flex justify-between text-[21px] font-semibold"><span>Total a creditar</span><span data-testid="nota-credito-total" className="tabular-nums text-[var(--glow)]">{formatEUR(preview.ok ? preview.total : 0)}</span></div>
            {touched && !preview.ok ? <p className="text-[16px] text-[#b42318]">{preview.error}</p> : null}
            {preview.ok && preview.stockReturns.length ? <p className="text-[16px]">As peças creditadas voltam ao stock. A mão de obra e os serviços não mexem no stock.</p> : null}
          </div>
          {error ? <p role="alert" className="text-[17px] text-[#b42318]">{error}</p> : null}
          <div>
            <button
              type="button"
              data-testid="rever-nota-credito"
              className="h-12 rounded-lg bg-[var(--glow)] px-5 text-[18px] font-semibold text-white disabled:opacity-50"
              disabled={!plan.ok}
              title={!plan.ok ? plan.error : undefined}
              onClick={() => setStep("confirm")}
            >
              Rever e emitir
            </button>
            {!plan.ok && touched && preview.ok ? <p className="mt-1 text-[16px] text-[var(--muted-text)]">{plan.error}</p> : null}
          </div>
        </>
      ) : plan.ok ? (
        <div data-testid="nota-credito-confirmar" className="grid gap-3 rounded-xl border border-[var(--glow)] bg-white px-4 py-4">
          <h2 className="text-[21px] font-semibold">Confirmar a nota de crédito</h2>
          <p className="text-[17px]">Referente à fatura <b>{invoiceNumber}</b>. Motivo: <b>{reason}</b></p>
          <table className="w-full text-[17px]">
            <tbody>
              {plan.lines.map((line) => (
                <tr key={line.lineId} className="border-t border-[#eaeaf2]">
                  <td className="py-1">{line.description}</td>
                  <td className="py-1 text-right tabular-nums">{qty(line.quantity)} × {formatEUR(line.unitPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between text-[18px]"><span>Base {formatEUR(plan.base)} · IVA {formatEUR(plan.vat)}</span><span className="text-[22px] font-semibold text-[var(--glow)]">{formatEUR(plan.total)}</span></div>
          <p className="text-[16px] text-[var(--muted-text)]">É um documento fiscal: depois de emitida, a nota de crédito não se apaga nem se altera.</p>
          {error ? <p role="alert" className="text-[17px] text-[#b42318]">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="h-12 rounded-lg border px-4 text-[18px]" disabled={pending} onClick={() => { setError(null); setStep("edit"); }}>Voltar</button>
            <button type="button" data-testid="emitir-nota-credito" className="h-12 rounded-lg bg-[var(--glow)] px-5 text-[18px] font-semibold text-white disabled:opacity-50" disabled={pending} onClick={() => { void issue(); }}>
              {pending ? "A emitir…" : "Emitir nota de crédito"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
