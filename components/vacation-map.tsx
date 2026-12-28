"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CalendarDays, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { lisbonParts } from "@/lib/format";
import { readCompanySettings } from "@/lib/company-settings";
import { readUsers, subscribeAccess } from "@/lib/user-settings";
import {
  VACATION_STATUS_LABEL,
  collaboratorBalance,
  countWorkingDays,
  deleteVacationEntry,
  findVacationOverlaps,
  formatFullPtDate,
  formatShortPtDate,
  readVacations,
  saveVacationEntry,
  setVacationAllowance,
  subscribeVacations,
  vacationsSnapshot,
  type VacationEntry,
  type VacationStatus,
} from "@/lib/vacations";

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

const STATUS_CHIP: Record<VacationStatus, string> = {
  marcadas: "bg-[#fef3c7] text-[#92400e] border border-[#f5a524]",
  aprovadas: "bg-[#dbeafe] text-[#1e40af] border border-[#3b82f6]",
  gozadas: "bg-[#dcfce7] text-[#166534] border border-[#1f9d55]",
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function entryOverlapsMonth(entry: VacationEntry, year: number, monthIndex: number) {
  const m = String(monthIndex + 1).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const monthStart = `${year}-${m}-01`;
  const monthEnd = `${year}-${m}-${String(lastDay).padStart(2, "0")}`;
  return entry.startDate <= monthEnd && entry.endDate >= monthStart;
}

export function VacationMap() {
  const currentYear = Number(lisbonParts().iso.slice(0, 4)) || 2026;
  const [year, setYear] = useState<number>(currentYear);
  const users = useSyncExternalStore(subscribeAccess, readUsers, readUsers);
  const rawVacations = useSyncExternalStore(subscribeVacations, vacationsSnapshot, vacationsSnapshot);
  const store = useMemo(() => readVacations(), [rawVacations]);

  const collaborators = useMemo(() => {
    const active = users.filter((u) => u.active);
    const techs = active.filter((u) => u.technician || u.clocksIn);
    return techs.length > 0 ? techs : active;
  }, [users]);

  const userNameById = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users],
  );

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const yearEntries = useMemo(
    () => store.entries.filter((e) => e.endDate >= yearStart && e.startDate <= yearEnd),
    [store.entries, yearStart, yearEnd],
  );

  const overlaps = useMemo(
    () => findVacationOverlaps(yearEntries, collaborators.map((c) => c.id), year),
    [yearEntries, collaborators, year],
  );

  const overlapMonths = useMemo(() => {
    const set = new Set<number>();
    for (const ov of overlaps) {
      for (let m = 0; m < 12; m++) {
        const mm = String(m + 1).padStart(2, "0");
        const last = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
        if (ov.startDate <= `${year}-${mm}-${String(last).padStart(2, "0")}` && ov.endDate >= `${year}-${mm}-01`) {
          set.add(m);
        }
      }
    }
    return set;
  }, [overlaps, year]);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formUserId, setFormUserId] = useState("");
  const [formStart, setFormStart] = useState("");
  const [formEnd, setFormEnd] = useState("");
  const [formStatus, setFormStatus] = useState<VacationStatus>("marcadas");
  const [formNote, setFormNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const previewWorkingDays = useMemo(
    () => (formStart && formEnd ? countWorkingDays(formStart, formEnd) : 0),
    [formStart, formEnd],
  );

  function openNewModal(defaultUserId?: string) {
    const today = lisbonParts().iso.slice(0, 10);
    const defaultDate = today.startsWith(String(year)) ? today : `${year}-08-03`;
    setEditingId(null);
    setFormUserId(defaultUserId || collaborators[0]?.id || "");
    setFormStart(defaultDate);
    setFormEnd(defaultDate);
    setFormStatus("marcadas");
    setFormNote("");
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(entry: VacationEntry) {
    setEditingId(entry.id);
    setFormUserId(entry.userId);
    setFormStart(entry.startDate);
    setFormEnd(entry.endDate);
    setFormStatus(entry.status);
    setFormNote(entry.note ?? "");
    setFormError(null);
    setModalOpen(true);
  }

  function handleSaveEntry() {
    if (!formUserId) {
      setFormError("Escolhe o colaborador.");
      return;
    }
    if (!formStart || !formEnd) {
      setFormError("Indica a data de início e de fim.");
      return;
    }
    if (formEnd < formStart) {
      setFormError("A data de fim não pode ser anterior à data de início.");
      return;
    }
    const days = countWorkingDays(formStart, formEnd);
    if (days <= 0) {
      setFormError("O período escolhido não tem dias úteis (apenas fins de semana ou feriados).");
      return;
    }
    saveVacationEntry({
      id: editingId ?? crypto.randomUUID(),
      userId: formUserId,
      startDate: formStart,
      endDate: formEnd,
      status: formStatus,
      note: formNote.trim() || undefined,
    });
    setModalOpen(false);
    toast.success(editingId ? "Férias atualizadas." : `Férias marcadas (${days} dias úteis).`);
  }

  function handleDeleteEntry(entry: VacationEntry) {
    deleteVacationEntry(entry.id);
    toast.success("Período de férias removido.");
  }

  function handlePrintPdf() {
    const company = readCompanySettings();
    const companyName = company.tradeName || company.legalName || "Oficina";
    const rowsHtml = collaborators
      .map((c) => {
        const bal = collaboratorBalance(store, c.id, year);
        const periods = yearEntries
          .filter((e) => e.userId === c.id)
          .map((e) => {
            const d = countWorkingDays(e.startDate, e.endDate, year);
            return `${formatFullPtDate(e.startDate)} a ${formatFullPtDate(e.endDate)} (${d} d.u. · ${VACATION_STATUS_LABEL[e.status]})`;
          })
          .join("<br/>") || "—";
        return `<tr>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td style="text-align:center">${bal.baseDays}</td>
          <td style="text-align:center">${bal.carriedOver}</td>
          <td style="text-align:center"><strong>${bal.total}</strong></td>
          <td style="text-align:center">${bal.marcadas + bal.aprovadas}</td>
          <td style="text-align:center">${bal.gozadas}</td>
          <td style="text-align:center"><strong>${bal.restantes}</strong></td>
          <td>${periods}</td>
        </tr>`;
      })
      .join("");

    const overlapHtml = overlaps.length
      ? `<div class="warn"><strong>Sobreposições detetadas:</strong><ul>${overlaps
          .map(
            (ov) =>
              `<li>${formatFullPtDate(ov.startDate)} a ${formatFullPtDate(ov.endDate)} (${ov.workingDays} d.u.): ${ov.userIds
                .map((id) => escapeHtml(userNameById.get(id) ?? id))
                .join(", ")}</li>`,
          )
          .join("")}</ul></div>`
      : "";

    const html = `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8" />
<title>Mapa de Férias ${year} — ${escapeHtml(companyName)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1a232c; padding: 28px; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  .sub { color: #5b6772; font-size: 14px; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { border: 1px solid #d1d5db; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; font-weight: 700; }
  .warn { margin-top: 16px; padding: 12px; border: 1px solid #f59e0b; background: #fffbeb; border-radius: 6px; font-size: 13px; }
  .foot { margin-top: 28px; display: flex; justify-content: space-between; font-size: 13px; color: #4b5563; }
  @media print { body { padding: 12px; } }
</style>
</head>
<body>
  <h1>Mapa de Férias — ${year}</h1>
  <div class="sub">${escapeHtml(companyName)} · Cálculo automático em dias úteis (exclui fins de semana e feriados nacionais portugueses)</div>
  <table>
    <thead>
      <tr>
        <th>Colaborador</th>
        <th style="text-align:center">Base</th>
        <th style="text-align:center">Transit.</th>
        <th style="text-align:center">Total</th>
        <th style="text-align:center">Marc./Aprov.</th>
        <th style="text-align:center">Gozadas</th>
        <th style="text-align:center">Por marcar</th>
        <th>Períodos marcados</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  ${overlapHtml}
  <div class="foot">
    <span>Emitido em ${formatFullPtDate(lisbonParts().iso.slice(0, 10))}</span>
    <span>Assinatura da Gerência: _____________________________</span>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (!win) {
      toast.error("O navegador bloqueou a janela de impressão. Permite pop-ups para exportar em PDF.");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  }

  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2];

  return (
    <div data-testid="mapa-ferias" className="grid gap-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <CalendarDays className="size-6 text-[var(--glow-deep)]" aria-hidden />
          <div>
            <h2 className="text-[22px] font-semibold text-[var(--ink)]">Mapa de Férias {year}</h2>
            <p className="text-[15px] text-[var(--muted-text)]">
              Dias úteis calculados automaticamente (sem fins de semana nem feriados nacionais portugueses).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[15px] font-medium text-[var(--charcoal)]">
            Ano
            <select
              data-testid="ferias-ano"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-10 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px] font-semibold text-[var(--ink)]"
            >
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            data-testid="ferias-marcar"
            className="h-10 gap-1.5 bg-[var(--glow)] px-4 text-[16px] hover:bg-[var(--glow-deep)]"
            onClick={() => openNewModal()}
          >
            <Plus className="size-5" aria-hidden />
            Marcar férias
          </Button>
          <Button
            type="button"
            data-testid="ferias-imprimir"
            variant="outline"
            className="h-10 gap-1.5 border-[var(--line)] bg-white px-4 text-[16px] text-[var(--charcoal)]"
            onClick={handlePrintPdf}
          >
            <Printer className="size-5" aria-hidden />
            Imprimir / PDF
          </Button>
        </div>
      </div>

      {/* Overlap Warning */}
      {overlaps.length > 0 ? (
        <div
          data-testid="ferias-sobreposicoes"
          role="alert"
          className="rounded-xl border-2 border-[#f59e0b] bg-[#fffbeb] p-4 text-[15px] text-[#92400e]"
        >
          <div className="flex items-center gap-2 font-semibold text-[16px]">
            <AlertTriangle className="size-5 shrink-0 text-[#d97706]" aria-hidden />
            Sobreposição de férias entre técnicos detetada ({overlaps.length})
          </div>
          <ul className="mt-2 grid gap-1 pl-7 list-disc">
            {overlaps.map((ov) => (
              <li key={`${ov.startDate}-${ov.endDate}-${ov.userIds.join(",")}`}>
                <strong>{formatFullPtDate(ov.startDate)}</strong>
                {ov.endDate !== ov.startDate ? <> a <strong>{formatFullPtDate(ov.endDate)}</strong></> : null}{" "}
                ({ov.workingDays} {ov.workingDays === 1 ? "dia útil" : "dias úteis"}):{" "}
                {ov.userIds.map((id) => userNameById.get(id) ?? id).join(", ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Annual 12-Month Visual Grid */}
      <section className="rounded-xl border border-[var(--line)] bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[18px] font-semibold text-[var(--ink)]">Grelha anual por colaborador</h3>
          <div className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className={`rounded px-2 py-0.5 font-medium ${STATUS_CHIP.marcadas}`}>Marcadas</span>
            <span className={`rounded px-2 py-0.5 font-medium ${STATUS_CHIP.aprovadas}`}>Aprovadas</span>
            <span className={`rounded px-2 py-0.5 font-medium ${STATUS_CHIP.gozadas}`}>Gozadas</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-[15px]">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--paper)] text-[var(--steel)]">
                <th className="px-3 py-2 text-left font-semibold">Colaborador</th>
                {MONTHS.map((m, idx) => (
                  <th
                    key={m}
                    className={`px-1.5 py-2 text-center font-semibold ${overlapMonths.has(idx) ? "bg-[#fef3c7] text-[#92400e]" : ""}`}
                  >
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {collaborators.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-3 py-6 text-center text-[var(--muted-text)]">
                    Sem colaboradores ativos configurados.
                  </td>
                </tr>
              ) : (
                collaborators.map((user) => {
                  const userEntries = yearEntries.filter((e) => e.userId === user.id);
                  return (
                    <tr key={user.id} className="border-b border-[#eef0f3] last:border-b-0">
                      <td className="px-3 py-2.5 font-semibold text-[var(--ink)] whitespace-nowrap">
                        <button
                          type="button"
                          className="text-left hover:text-[var(--glow-deep)] hover:underline"
                          onClick={() => openNewModal(user.id)}
                          title={`Marcar férias para ${user.name}`}
                        >
                          {user.name}
                        </button>
                      </td>
                      {MONTHS.map((_, monthIdx) => {
                        const cellEntries = userEntries.filter((e) => entryOverlapsMonth(e, year, monthIdx));
                        return (
                          <td key={monthIdx} className="px-1 py-1.5 align-top">
                            <div className="flex flex-col gap-1">
                              {cellEntries.map((entry) => (
                                <button
                                  key={entry.id}
                                  type="button"
                                  onClick={() => openEditModal(entry)}
                                  title={`${formatFullPtDate(entry.startDate)} a ${formatFullPtDate(entry.endDate)} · ${VACATION_STATUS_LABEL[entry.status]}${entry.note ? ` · ${entry.note}` : ""}`}
                                  className={`w-full rounded px-1.5 py-0.5 text-center text-[13px] font-semibold leading-tight transition hover:opacity-85 ${STATUS_CHIP[entry.status]}`}
                                >
                                  {formatShortPtDate(entry.startDate)}–{formatShortPtDate(entry.endDate)}
                                </button>
                              ))}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collaborator Balances Table */}
      <section className="rounded-xl border border-[var(--line)] bg-white p-4">
        <h3 className="mb-3 text-[18px] font-semibold text-[var(--ink)]">Saldo de dias úteis ({year})</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-[15px]">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--paper)] text-[var(--steel)]">
                <th className="px-3 py-2 text-left font-semibold">Colaborador</th>
                <th className="px-2 py-2 text-center font-semibold">Dias base</th>
                <th className="px-2 py-2 text-center font-semibold">Transitados</th>
                <th className="px-2 py-2 text-center font-semibold">Total</th>
                <th className="px-2 py-2 text-center font-semibold">Marcadas / Aprov.</th>
                <th className="px-2 py-2 text-center font-semibold">Gozadas</th>
                <th className="px-2 py-2 text-center font-semibold">Por marcar</th>
              </tr>
            </thead>
            <tbody>
              {collaborators.map((user) => {
                const bal = collaboratorBalance(store, user.id, year);
                return (
                  <tr key={user.id} className="border-b border-[#eef0f3] last:border-b-0">
                    <td className="px-3 py-2 font-semibold text-[var(--ink)]">{user.name}</td>
                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={60}
                        aria-label={`Dias base ${user.name}`}
                        value={bal.baseDays}
                        onChange={(e) => setVacationAllowance(user.id, year, { baseDays: Number(e.target.value) || 0, carriedOver: bal.carriedOver })}
                        className="h-9 w-16 rounded border border-[var(--line)] bg-[var(--paper)] text-center text-[15px] font-semibold tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={-22}
                        max={44}
                        aria-label={`Dias transitados ${user.name}`}
                        value={bal.carriedOver}
                        onChange={(e) => setVacationAllowance(user.id, year, { baseDays: bal.baseDays, carriedOver: Number(e.target.value) || 0 })}
                        className="h-9 w-16 rounded border border-[var(--line)] bg-[var(--paper)] text-center text-[15px] font-semibold tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-2 text-center font-bold tabular-nums text-[var(--ink)]">{bal.total}</td>
                    <td className="px-2 py-2 text-center tabular-nums text-[#92400e]">{bal.marcadas + bal.aprovadas}</td>
                    <td className="px-2 py-2 text-center tabular-nums text-[#166534]">{bal.gozadas}</td>
                    <td className={`px-2 py-2 text-center font-bold tabular-nums ${bal.restantes < 0 ? "text-[#b91c1c]" : "text-[#166534]"}`}>
                      {bal.restantes}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Marked Periods List */}
      <section className="rounded-xl border border-[var(--line)] bg-white p-4">
        <h3 className="mb-3 text-[18px] font-semibold text-[var(--ink)]">Períodos registados em {year}</h3>
        {yearEntries.length === 0 ? (
          <p className="text-[15px] text-[var(--muted-text)]">Ainda não há férias marcadas para {year}.</p>
        ) : (
          <ul className="grid gap-2">
            {yearEntries.map((entry) => {
              const days = countWorkingDays(entry.startDate, entry.endDate, year);
              return (
                <li
                  key={entry.id}
                  data-testid="ferias-periodo"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e5e7eb] bg-[var(--paper)] px-3 py-2.5 text-[15px]"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-semibold text-[var(--ink)]">{userNameById.get(entry.userId) ?? "Colaborador"}</span>
                    <span className="tabular-nums text-[var(--charcoal)]">
                      {formatFullPtDate(entry.startDate)} → {formatFullPtDate(entry.endDate)}
                    </span>
                    <span className="rounded bg-white px-2 py-0.5 text-[14px] font-semibold tabular-nums text-[var(--steel)] ring-1 ring-[#e1e2e5]">
                      {days} {days === 1 ? "dia útil" : "dias úteis"}
                    </span>
                    <span className={`rounded px-2 py-0.5 text-[14px] font-semibold ${STATUS_CHIP[entry.status]}`}>
                      {VACATION_STATUS_LABEL[entry.status]}
                    </span>
                    {entry.note ? <span className="text-[14px] text-[var(--muted-text)]">· {entry.note}</span> : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(entry)}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-3 text-[14px] font-medium text-[var(--charcoal)] hover:bg-[var(--mist)]"
                    >
                      <Pencil className="size-4" aria-hidden />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEntry(entry)}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#fca5a5] bg-white px-3 text-[14px] font-medium text-[#b91c1c] hover:bg-[#fef2f2]"
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Apagar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Add / Edit Vacation Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[20px]">{editingId ? "Editar férias" : "Marcar férias"}</DialogTitle>
            <DialogDescription className="text-[15px]">
              Os dias úteis são calculados automaticamente (sem fins de semana nem feriados portugueses).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2 text-[15px]">
            <label className="grid gap-1 font-medium">
              Colaborador
              <select
                data-testid="ferias-colaborador"
                value={formUserId}
                onChange={(e) => setFormUserId(e.target.value)}
                className="h-10 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              >
                <option value="">Selecionar…</option>
                {collaborators.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 font-medium">
                Data início
                <Input
                  type="date"
                  data-testid="ferias-inicio"
                  value={formStart}
                  onChange={(e) => {
                    setFormStart(e.target.value);
                    if (!formEnd || e.target.value > formEnd) setFormEnd(e.target.value);
                  }}
                  className="h-10 text-[16px]"
                />
              </label>
              <label className="grid gap-1 font-medium">
                Data fim
                <Input
                  type="date"
                  data-testid="ferias-fim"
                  value={formEnd}
                  min={formStart}
                  onChange={(e) => setFormEnd(e.target.value)}
                  className="h-10 text-[16px]"
                />
              </label>
            </div>
            <p data-testid="ferias-dias-preview" className="rounded-lg bg-[var(--paper)] px-3 py-2 text-[15px] font-semibold text-[var(--ink)]">
              Dias úteis no período: <span className="tabular-nums text-[var(--glow-deep)]">{previewWorkingDays}</span>
            </p>
            <label className="grid gap-1 font-medium">
              Estado
              <select
                data-testid="ferias-estado"
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value as VacationStatus)}
                className="h-10 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              >
                <option value="marcadas">Marcadas</option>
                <option value="aprovadas">Aprovadas</option>
                <option value="gozadas">Gozadas</option>
              </select>
            </label>
            <label className="grid gap-1 font-medium">
              Nota (opcional)
              <Input
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                placeholder="Ex.: Férias de verão"
                className="h-10 text-[16px]"
              />
            </label>
            {formError ? <p className="text-[15px] font-medium text-red-700" role="alert">{formError}</p> : null}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="h-10 text-[16px]" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" data-testid="ferias-guardar" className="h-10 bg-[var(--glow)] text-[16px] hover:bg-[var(--glow-deep)]" onClick={handleSaveEntry}>
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
