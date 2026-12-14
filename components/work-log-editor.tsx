"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readUsers, subscribeAccess } from "@/lib/user-settings";
import { addWorkLog, deleteWorkLog, editWorkLog, logDurationMs, logsOfTarget, totalMs, type LogEditResult } from "@/lib/work-log-edit";
import { formatClock, readLogs, subscribeOps, writeLogs } from "@/lib/workshop-ops";

function stamp(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function when(value: string | null) {
  if (!value) return "em curso";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** The value of a datetime-local input (local time) as an ISO string; "" stays "". */
function iso(local: string) {
  if (!local) return "";
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

type Draft = { id: string; userId: string; start: string; end: string };

/**
 * «Corrigir tempos»: lets the administrator fix the time clocked on an obra: change start/end of a row,
 * close one that was left open at a chosen time, delete a wrong row or add a missing one.
 */
export function WorkLogEditor({ orderId, orderLabel, open, onClose }: { orderId: string; orderLabel: string; open: boolean; onClose: () => void }) {
  const logs = useSyncExternalStore(subscribeOps, readLogs, readLogs);
  const users = useSyncExternalStore(subscribeAccess, readUsers, readUsers);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const names = new Map(users.map((user) => [user.id, user.name]));
  const optionsFor = (userId: string) => users.filter((user) => user.technician || user.id === userId).map((user) => ({ id: user.id, name: user.name }));
  const technicians = optionsFor("");
  const rows = logsOfTarget(logs, "obra", orderId);

  function apply(result: LogEditResult) {
    if (!result.ok) { setError(result.error); return false; }
    setError("");
    writeLogs(result.logs);
    return true;
  }

  function save() {
    if (!draft) return;
    const startedAt = iso(draft.start);
    const endedAt = draft.end ? iso(draft.end) : null;
    const at = Date.now();
    setNow(at);
    const exists = logs.some((item) => item.id === draft.id);
    const result = exists
      ? editWorkLog(logs, draft.id, { userId: draft.userId, startedAt, endedAt }, at)
      : addWorkLog(logs, { id: draft.id, userId: draft.userId, kind: "obra", targetId: orderId, startedAt, endedAt: endedAt ?? "" }, at);
    if (apply(result)) setDraft(null);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) { setDraft(null); setError(""); onClose(); } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="corrigir-tempos">
        <DialogHeader>
          <DialogTitle>Corrigir tempos · {orderLabel}</DialogTitle>
          <DialogDescription>
            Só o administrador corrige. O total da obra é a soma destas picagens: <strong data-testid="corrigir-total">{formatClock(totalMs(logs, "obra", orderId, now))}</strong>
          </DialogDescription>
        </DialogHeader>
        {rows.length === 0 ? <p className="text-[16px] text-[var(--muted-text)]">Ainda não há picagens nesta obra.</p> : (
          <ul className="op-table-scale divide-y rounded-xl border border-[var(--line)] bg-white">
            {rows.map((row) => {
              const editing = draft?.id === row.id;
              return (
                <li key={row.id} data-testid="tempo-linha" className="grid gap-2 px-3 py-3 text-[18px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="block font-semibold">{names.get(row.userId) || "Colaborador"}</span>
                      <span className="text-[16px] text-[var(--muted-text)]">{when(row.startedAt)} → {when(row.endedAt)} · {formatClock(logDurationMs(row, now))}{row.endedAt ? "" : " (a decorrer)"}</span>
                    </span>
                    {editing ? null : (
                      <span className="flex flex-wrap gap-2">
                        {row.endedAt ? null : (
                          <button type="button" data-testid="tempo-terminar" className="h-10 rounded-lg border border-[var(--glow)] px-3 font-semibold text-[var(--glow)]" onClick={() => { setError(""); setNow(Date.now()); setDraft({ id: row.id, userId: row.userId, start: stamp(row.startedAt), end: stamp(new Date().toISOString()) }); }}>Terminar à hora…</button>
                        )}
                        <button type="button" data-testid="tempo-editar" className="h-10 rounded-lg border px-3" onClick={() => { setError(""); setDraft({ id: row.id, userId: row.userId, start: stamp(row.startedAt), end: stamp(row.endedAt) }); }}>Editar</button>
                        <button type="button" data-testid="tempo-apagar" className="h-10 rounded-lg border border-[#d64545] px-3 text-[#b83838]" onClick={() => { if (window.confirm(`Apagar a picagem de ${names.get(row.userId) || "colaborador"} (${when(row.startedAt)} → ${when(row.endedAt)})?`)) apply(deleteWorkLog(logs, row.id)); }}>Apagar</button>
                      </span>
                    )}
                  </div>
                  {editing && draft ? <DraftForm draft={draft} technicians={optionsFor(draft.userId)} onChange={setDraft} onSave={save} onCancel={() => { setDraft(null); setError(""); }} /> : null}
                </li>
              );
            })}
          </ul>
        )}
        {draft && !rows.some((row) => row.id === draft.id) ? (
          <div className="rounded-xl border border-[var(--line)] p-3"><DraftForm draft={draft} technicians={optionsFor(draft.userId)} onChange={setDraft} onSave={save} onCancel={() => { setDraft(null); setError(""); }} /></div>
        ) : (
          <Button type="button" variant="outline" data-testid="tempo-acrescentar" className="w-fit" onClick={() => { setError(""); const start = new Date(); start.setHours(8, 0, 0, 0); const end = new Date(start); end.setHours(9, 0, 0, 0); setDraft({ id: crypto.randomUUID(), userId: technicians[0]?.id ?? "", start: stamp(start.toISOString()), end: stamp(end.toISOString()) }); }}>Acrescentar picagem em falta</Button>
        )}
        {error ? <p data-testid="corrigir-erro" role="alert" className="rounded-lg bg-[#fdecec] px-3 py-2 text-[16px] text-[#b83838]">{error}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

function DraftForm({ draft, technicians, onChange, onSave, onCancel }: { draft: Draft; technicians: Array<{ id: string; name: string }>; onChange: (next: Draft) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <div data-testid="tempo-form" className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <label className="grid gap-1 text-[15px] sm:col-span-3">Técnico
        <select aria-label="Técnico" value={draft.userId} onChange={(event) => onChange({ ...draft, userId: event.target.value })} className="h-11 rounded-lg border px-2 text-[17px]">
          {technicians.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-[15px]">Início
        <input aria-label="Início" type="datetime-local" value={draft.start} onChange={(event) => onChange({ ...draft, start: event.target.value })} className="h-11 rounded-lg border px-2 text-[17px]" />
      </label>
      <label className="grid gap-1 text-[15px]">Fim
        <input aria-label="Fim" type="datetime-local" value={draft.end} onChange={(event) => onChange({ ...draft, end: event.target.value })} className="h-11 rounded-lg border px-2 text-[17px]" />
      </label>
      <span className="flex items-end gap-2">
        <button type="button" data-testid="tempo-guardar" className="h-11 rounded-lg bg-[var(--glow)] px-4 font-semibold text-white" onClick={onSave}>Guardar</button>
        <button type="button" className="h-11 rounded-lg border px-3" onClick={onCancel}>Cancelar</button>
      </span>
    </div>
  );
}
