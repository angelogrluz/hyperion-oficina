"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  buildPicagens,
  datePresetRange,
  deletePunchEntry,
  editPunchEntry,
  filterPicagens,
  formatDurationHM,
  type PicagemDatePreset,
  type PicagemItem,
  type PicagemType,
} from "@/lib/picagens";
import { isAdmin, readUsers, subscribeAccess } from "@/lib/user-settings";
import { deleteWorkLog, editWorkLog } from "@/lib/work-log-edit";
import { readLogs, readPunches, readServices, subscribeOps, writeLogs, writePunches } from "@/lib/workshop-ops";

type OrderSummary = { id: string; number: string; plate: string };

function toLocalInput(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isoFromInput(local: string, previous: string | null): string {
  if (!local) return "";
  const d = new Date(local);
  if (Number.isNaN(d.getTime())) return "";
  if (previous && toLocalInput(previous) === local) return previous;
  return d.toISOString();
}

function formatDatePT(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatTimePT(iso: string | null): string {
  if (!iso) return "Em curso";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
}

const PRESETS: Array<{ id: PicagemDatePreset; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "ontem", label: "Ontem" },
  { id: "semana", label: "Esta semana" },
  { id: "mes", label: "Este mês" },
  { id: "todos", label: "Todas" },
];

export function PicagensPanel({ orders }: { orders: OrderSummary[] }) {
  const users = useSyncExternalStore(subscribeAccess, readUsers, readUsers);
  const logs = useSyncExternalStore(subscribeOps, readLogs, readLogs);
  const punches = useSyncExternalStore(subscribeOps, readPunches, readPunches);
  const services = useSyncExternalStore(subscribeOps, readServices, readServices);
  const canEdit = isAdmin();

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const initial = useMemo(() => datePresetRange("hoje"), []);
  const [preset, setPreset] = useState<PicagemDatePreset | "custom">("hoje");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [userId, setUserId] = useState("");
  const [typeFilter, setTypeFilter] = useState<"todos" | PicagemType>("todos");

  const [editing, setEditing] = useState<PicagemItem | null>(null);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [editError, setEditError] = useState("");
  const [confirmSave, setConfirmSave] = useState(false);

  const [deleting, setDeleting] = useState<PicagemItem | null>(null);

  const allItems = useMemo(
    () => buildPicagens({ logs, punches, users, orders, services, now }),
    [logs, punches, users, orders, services, now],
  );

  const filtered = useMemo(
    () => filterPicagens(allItems, { from, to, userId, type: typeFilter }, new Date(now)),
    [allItems, from, to, userId, typeFilter, now],
  );

  const technicianOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.active && (u.technician || u.clocksIn)) map.set(u.id, u.name);
    }
    for (const item of allItems) {
      if (!map.has(item.userId)) map.set(item.userId, item.technicianName);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt"));
  }, [users, allItems]);

  const totalDurationMs = useMemo(() => filtered.reduce((sum, item) => sum + item.durationMs, 0), [filtered]);
  const flaggedCount = useMemo(() => filtered.filter((item) => item.flagged).length, [filtered]);

  function applyPreset(next: PicagemDatePreset) {
    const range = datePresetRange(next, new Date());
    setPreset(next);
    setFrom(range.from);
    setTo(range.to);
  }

  function openEdit(item: PicagemItem) {
    setEditing(item);
    setDraftStart(toLocalInput(item.startedAt));
    setDraftEnd(toLocalInput(item.endedAt));
    setEditError("");
    setConfirmSave(false);
  }

  function closeEdit() {
    setEditing(null);
    setDraftStart("");
    setDraftEnd("");
    setEditError("");
    setConfirmSave(false);
  }

  function previewValidation(): { ok: true; startedAt: string; endedAt: string | null } | { ok: false; error: string } {
    if (!editing) return { ok: false, error: "Nenhuma picagem selecionada." };
    const startedAt = isoFromInput(draftStart, editing.startedAt);
    const endedAt = draftEnd ? isoFromInput(draftEnd, editing.endedAt) : null;
    if (!startedAt) return { ok: false, error: "Indica a hora de início." };
    if (draftEnd && !endedAt) return { ok: false, error: "A hora de fim não é válida." };
    const nowMs = Date.now();
    if (editing.source === "work_log") {
      const check = editWorkLog(logs, editing.id, { startedAt, endedAt }, nowMs);
      if (!check.ok) return { ok: false, error: check.error };
      return { ok: true, startedAt, endedAt };
    }
    const check = editPunchEntry(punches, editing.id, { startedAt, endedAt }, nowMs);
    if (!check.ok) return { ok: false, error: check.error };
    return { ok: true, startedAt, endedAt };
  }

  function requestSave() {
    const check = previewValidation();
    if (!check.ok) {
      setEditError(check.error);
      setConfirmSave(false);
      return;
    }
    setEditError("");
    setConfirmSave(true);
  }

  function commitSave() {
    if (!editing) return;
    const startedAt = isoFromInput(draftStart, editing.startedAt);
    const endedAt = draftEnd ? isoFromInput(draftEnd, editing.endedAt) : null;
    const nowMs = Date.now();
    if (editing.source === "work_log") {
      const res = editWorkLog(logs, editing.id, { startedAt, endedAt }, nowMs);
      if (!res.ok) {
        setEditError(res.error);
        setConfirmSave(false);
        return;
      }
      writeLogs(res.logs);
    } else {
      const res = editPunchEntry(punches, editing.id, { startedAt, endedAt }, nowMs);
      if (!res.ok) {
        setEditError(res.error);
        setConfirmSave(false);
        return;
      }
      writePunches(res.punches);
    }
    toast.success("Picagem atualizada.");
    closeEdit();
  }

  function commitDelete() {
    if (!deleting) return;
    if (deleting.source === "work_log") {
      const res = deleteWorkLog(logs, deleting.id);
      if (!res.ok) {
        toast.error(res.error);
        setDeleting(null);
        return;
      }
      writeLogs(res.logs);
    } else {
      const res = deletePunchEntry(punches, deleting.id);
      if (!res.ok) {
        toast.error(res.error);
        setDeleting(null);
        return;
      }
      writePunches(res.punches);
    }
    toast.success("Picagem apagada.");
    setDeleting(null);
  }

  const draftPreviewMs = useMemo(() => {
    if (!draftStart) return null;
    const s = new Date(draftStart).getTime();
    const e = draftEnd ? new Date(draftEnd).getTime() : Date.now();
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
    return e - s;
  }, [draftStart, draftEnd]);

  return (
    <div data-testid="painel-picagens" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-white p-4">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Atalhos de data">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`picagens-preset-${p.id}`}
                onClick={() => applyPreset(p.id)}
                className={`h-10 rounded-full px-4 text-[15px] font-semibold transition ${
                  preset === p.id
                    ? "bg-[var(--charcoal)] text-white"
                    : "bg-[var(--paper)] text-[var(--charcoal)] ring-1 ring-[#d8dce2] hover:bg-[var(--mist)]"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">
              De
              <input
                type="date"
                data-testid="picagens-de"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPreset("custom");
                }}
                className="h-11 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              />
            </label>
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">
              Até
              <input
                type="date"
                data-testid="picagens-ate"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPreset("custom");
                }}
                className="h-11 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              />
            </label>
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">
              Técnico
              <select
                data-testid="picagens-tecnico"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="h-11 min-w-48 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              >
                <option value="">Todos os técnicos</option>
                {technicianOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-[15px] font-medium text-[var(--ink)]">
              Tipo
              <select
                data-testid="picagens-tipo"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as "todos" | PicagemType)}
                className="h-11 min-w-44 rounded-lg border border-[var(--line)] bg-white px-3 text-[16px]"
              >
                <option value="todos">Todos os tipos</option>
                <option value="obra">Obra</option>
                <option value="interno">Serviço interno</option>
                <option value="ponto">Ponto</option>
              </select>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[15px]">
          <div className="rounded-lg bg-[var(--paper)] px-4 py-2.5">
            <p className="text-[13px] uppercase text-[var(--muted-text)]">Picagens</p>
            <p data-testid="picagens-contagem" className="text-[18px] font-semibold tabular-nums text-[var(--ink)]">
              {filtered.length}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--paper)] px-4 py-2.5">
            <p className="text-[13px] uppercase text-[var(--muted-text)]">Tempo total</p>
            <p data-testid="picagens-total" className="text-[18px] font-semibold tabular-nums text-[var(--ink)]">
              {formatDurationHM(totalDurationMs)}
            </p>
          </div>
          {flaggedCount > 0 ? (
            <div data-testid="picagens-alertas" className="rounded-lg border border-[#e0a100] bg-[#fff8e6] px-4 py-2.5 text-[#7a4f00]">
              <p className="text-[13px] uppercase">Por verificar</p>
              <p className="text-[18px] font-semibold tabular-nums">{flaggedCount}</p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-white">
        {filtered.length === 0 ? (
          <p data-testid="picagens-vazio" className="p-6 text-[16px] text-[var(--muted-text)]">
            Sem picagens para o filtro selecionado.
          </p>
        ) : (
          <table data-testid="picagens-tabela" className="w-full min-w-[820px] border-collapse text-left text-[16px]">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--paper)] text-[14px] uppercase text-[var(--muted-text)]">
                <th className="px-4 py-3 font-semibold">Técnico</th>
                <th className="px-4 py-3 font-semibold">Tipo</th>
                <th className="px-4 py-3 font-semibold">Obra</th>
                <th className="px-4 py-3 font-semibold">Data</th>
                <th className="px-4 py-3 font-semibold">Início</th>
                <th className="px-4 py-3 font-semibold">Fim</th>
                <th className="px-4 py-3 font-semibold">Duração</th>
                {canEdit ? <th className="px-4 py-3 text-right font-semibold">Ações</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {filtered.map((item) => {
                const rowBg = item.isOpen
                  ? "bg-[#fff4e5]"
                  : item.isLong || item.crossesMidnight
                    ? "bg-[#fdecec]"
                    : "hover:bg-[var(--paper)]";
                return (
                  <tr key={`${item.source}-${item.id}`} data-testid="picagem-linha" data-flagged={item.flagged ? "true" : "false"} className={rowBg}>
                    <td className="px-4 py-3 font-semibold text-[var(--ink)]">{item.technicianName}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full bg-[var(--mist)] px-3 py-1 text-[14px] font-medium text-[var(--ink)]">
                        {item.typeLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--ink)]">
                      {item.type === "obra" ? (
                        <span className="font-medium">
                          {item.obraNumber || "—"}
                          {item.obraPlate ? <span className="ml-2 text-[var(--muted-text)]">· {item.obraPlate}</span> : null}
                        </span>
                      ) : (
                        <span className="text-[var(--muted-text)]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-[var(--ink)]">{formatDatePT(item.startedAt)}</td>
                    <td className="px-4 py-3 tabular-nums text-[var(--ink)]">{formatTimePT(item.startedAt)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {item.isOpen ? (
                        <span className="inline-flex items-center rounded-full bg-[#e0a100] px-2.5 py-0.5 text-[14px] font-semibold text-white">
                          Em curso
                        </span>
                      ) : (
                        <span className="text-[var(--ink)]">{formatTimePT(item.endedAt)}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-semibold ${item.flagged ? "text-[#b42318]" : "text-[var(--ink)]"}`}>
                          {formatDurationHM(item.durationMs)}
                        </span>
                        {item.isLong ? (
                          <span className="inline-flex items-center rounded-full bg-[#b42318] px-2 py-0.5 text-[13px] font-semibold text-white">
                            +10h
                          </span>
                        ) : null}
                        {item.crossesMidnight ? (
                          <span className="inline-flex items-center rounded-full bg-[#7a4f00] px-2 py-0.5 text-[13px] font-semibold text-white">
                            Meia-noite
                          </span>
                        ) : null}
                      </div>
                    </td>
                    {canEdit ? (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            data-testid="picagem-corrigir"
                            onClick={() => openEdit(item)}
                            className="h-10 rounded-lg border border-[var(--line)] bg-white px-3 text-[15px] font-medium text-[var(--ink)] hover:bg-[var(--mist)]"
                          >
                            {item.isOpen ? "Fechar / Corrigir" : "Corrigir"}
                          </button>
                          <button
                            type="button"
                            data-testid="picagem-apagar"
                            onClick={() => setDeleting(item)}
                            className="h-10 rounded-lg border border-[#d64545] bg-white px-3 text-[15px] font-medium text-[#b42318] hover:bg-[#fdecec]"
                          >
                            Apagar
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open) closeEdit(); }}>
        <DialogContent className="max-w-lg text-[16px]">
          <DialogHeader>
            <DialogTitle className="text-[22px]">Corrigir picagem</DialogTitle>
            <DialogDescription className="text-[15px]">
              {editing
                ? `${editing.technicianName} · ${editing.typeLabel}${editing.obraNumber ? ` · ${editing.obraNumber}` : ""}${editing.obraPlate ? ` (${editing.obraPlate})` : ""}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <div className="grid gap-4 py-1">
              <label className="grid gap-1 text-[15px] font-medium">
                Início
                <input
                  type="datetime-local"
                  data-testid="picagem-editar-inicio"
                  value={draftStart}
                  onChange={(e) => {
                    setDraftStart(e.target.value);
                    setConfirmSave(false);
                    setEditError("");
                  }}
                  className="h-11 rounded-lg border border-[var(--line)] px-3 text-[16px]"
                />
              </label>
              <div className="grid gap-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="picagem-editar-fim" className="text-[15px] font-medium">
                    Fim {editing.isOpen ? "(preenche para encerrar)" : "(vazio = em curso)"}
                  </label>
                  {!draftEnd ? (
                    <button
                      type="button"
                      data-testid="picagem-definir-agora"
                      onClick={() => {
                        setDraftEnd(toLocalInput(new Date().toISOString()));
                        setConfirmSave(false);
                        setEditError("");
                      }}
                      className="text-[14px] font-semibold text-[var(--glow-deep)] hover:underline"
                    >
                      Definir agora
                    </button>
                  ) : null}
                </div>
                <input
                  id="picagem-editar-fim"
                  type="datetime-local"
                  data-testid="picagem-editar-fim"
                  value={draftEnd}
                  onChange={(e) => {
                    setDraftEnd(e.target.value);
                    setConfirmSave(false);
                    setEditError("");
                  }}
                  className="h-11 rounded-lg border border-[var(--line)] px-3 text-[16px]"
                />
              </div>
              {draftPreviewMs !== null ? (
                <p className="rounded-lg bg-[var(--paper)] px-3 py-2 text-[15px] font-semibold text-[var(--ink)]">
                  Duração resultante: {formatDurationHM(draftPreviewMs)}
                </p>
              ) : null}
              {editError ? (
                <p data-testid="picagem-editar-erro" role="alert" className="rounded-lg bg-[#fdecec] px-3 py-2 text-[15px] font-medium text-[#b42318]">
                  {editError}
                </p>
              ) : null}
              {confirmSave ? (
                <div data-testid="picagem-confirmar-box" className="rounded-lg border border-[#e0a100] bg-[#fff8e6] p-3 text-[15px] text-[#7a4f00]">
                  Confirmas a alteração desta picagem? Os totais de tempo da obra e do técnico serão recalculados automaticamente.
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              onClick={closeEdit}
              className="h-11 rounded-lg border border-[var(--line)] bg-white px-4 text-[16px] font-medium"
            >
              Cancelar
            </button>
            {confirmSave ? (
              <button
                type="button"
                data-testid="picagem-confirmar-guardar"
                onClick={commitSave}
                className="h-11 rounded-lg bg-[#1f9d55] px-5 text-[16px] font-semibold text-white hover:bg-[#188a48]"
              >
                Confirmar alteração
              </button>
            ) : (
              <button
                type="button"
                data-testid="picagem-guardar"
                onClick={requestSave}
                className="h-11 rounded-lg bg-[var(--charcoal)] px-5 text-[16px] font-semibold text-white hover:opacity-90"
              >
                Guardar
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className="max-w-md text-[16px]">
          <DialogHeader>
            <DialogTitle className="text-[22px]">Apagar picagem?</DialogTitle>
            <DialogDescription className="text-[15px]">
              {deleting
                ? `Vais apagar a picagem de ${deleting.technicianName} (${deleting.typeLabel}, ${formatDatePT(deleting.startedAt)} ${formatTimePT(deleting.startedAt)} → ${formatTimePT(deleting.endedAt)}). Esta ação não pode ser desfeita.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              onClick={() => setDeleting(null)}
              className="h-11 rounded-lg border border-[var(--line)] bg-white px-4 text-[16px] font-medium"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-testid="picagem-confirmar-apagar"
              onClick={commitDelete}
              className="h-11 rounded-lg bg-[#b42318] px-5 text-[16px] font-semibold text-white hover:bg-[#912018]"
            >
              Sim, apagar
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
