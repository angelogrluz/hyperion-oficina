"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readUsers, subscribeAccess } from "@/lib/user-settings";
import { editWorkLog } from "@/lib/work-log-edit";
import { endOpenWork, readLogs, readPunches, readServices, subscribeOps, writeLogs, writePunches, type Punch, type WorkLog } from "@/lib/workshop-ops";
import { readSnapshot } from "@/browser/src/store";

function stamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Keep the stored seconds when the minute shown in the field was not changed. */
function isoFromField(local: string, previous: string | null) {
  if (!local) return "";
  const date = new Date(local);
  if (Number.isNaN(date.getTime())) return "";
  if (previous && stamp(previous) === local) return previous;
  return date.toISOString();
}

function when(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-PT");
}

function dayKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

type LogDraft = { id: string; start: string; end: string };

export function PontosPage() {
  const users = useSyncExternalStore(subscribeAccess, readUsers, readUsers).filter((user) => user.active && user.clocksIn);
  const punches = useSyncExternalStore(subscribeOps, readPunches, readPunches);
  const logs = useSyncExternalStore(subscribeOps, readLogs, readLogs);
  const services = useSyncExternalStore(subscribeOps, readServices, readServices);
  const [editing, setEditing] = useState<Punch | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [logDraft, setLogDraft] = useState<LogDraft | null>(null);
  const [logError, setLogError] = useState("");
  const [orders, setOrders] = useState<Map<string, string>>(new Map());
  const named = new Map(users.map((user) => [user.id, user.name]));
  const serviceName = new Map(services.map((item) => [item.id, item.name]));
  const rows = [...punches].sort((a, b) => b.inAt.localeCompare(a.inAt));

  useEffect(() => {
    let alive = true;
    void readSnapshot().then((snap) => {
      if (!alive) return;
      setOrders(new Map(snap.orders.map((order) => [order.id, order.number || "obra"])));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const open = Boolean(editing) || adding;
  const current = editing;

  function close() {
    setEditing(null);
    setAdding(false);
    setError("");
    setLogDraft(null);
    setLogError("");
  }

  function labelOf(log: WorkLog) {
    if (log.kind === "interno") return serviceName.get(log.targetId) || "Serviço interno";
    return `Obra ${orders.get(log.targetId) || ""}`.trim();
  }

  const personLogs = current
    ? logs
        .filter((log) => log.userId === current.userId && (dayKey(log.startedAt) === dayKey(current.inAt) || !log.endedAt))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    : [];

  function saveLog() {
    if (!logDraft) return;
    const row = logs.find((item) => item.id === logDraft.id);
    if (!row) { setLogError("Esta picagem já não existe."); return; }
    const startedAt = isoFromField(logDraft.start, row.startedAt);
    const endedAt = logDraft.end ? isoFromField(logDraft.end, row.endedAt) : null;
    const result = editWorkLog(logs, logDraft.id, { startedAt, endedAt }, Date.now());
    if (!result.ok) { setLogError(result.error); return; }
    writeLogs(result.logs);
    setLogDraft(null);
    setLogError("");
  }

  return (
    <div data-testid="pagina-pontos" className="grid gap-4">
      <div>
        <h1 className="text-[28px] font-semibold">Pontos</h1>
        <p className="text-[16px] text-[var(--muted-text)]">{rows.length === 1 ? "1 picagem." : `${rows.length} picagens.`} Entradas e saídas do modo oficina.</p>
      </div>
      <button type="button" className="h-12 w-fit rounded-xl border px-4 text-[18px]" onClick={() => { setError(""); setAdding(true); setEditing({ id: crypto.randomUUID(), userId: users[0]?.id ?? "", inAt: new Date().toISOString(), outAt: null }); }}>Adicionar ponto em falta</button>
      {rows.length === 0 ? <p className="rounded-xl border border-[var(--line)] bg-white px-4 py-6 text-[16px] text-[var(--muted-text)]">Ainda não há picagens. No tablet, em Modo oficina, usa «Picar o ponto».</p> : (
        <ul className="op-table-scale divide-y rounded-xl border border-[var(--line)] bg-white">
          {rows.map((row) => (
            <li key={row.id} data-testid="ponto-linha" className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-[18px]">
              <span>
                <span className="block font-semibold">{named.get(row.userId) || "Colaborador"}</span>
                <span className="text-[16px] text-[var(--muted-text)]">Entrada {when(row.inAt)} · Saída {when(row.outAt)}</span>
              </span>
              <button type="button" data-testid="ponto-editar" aria-label="Editar ponto" onClick={() => { setError(""); setLogDraft(null); setLogError(""); setAdding(false); setEditing(row); }} className="h-10 rounded-lg border px-3">Editar</button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="ponto-dialog">
          <DialogHeader>
            <DialogTitle>{adding ? "Adicionar ponto em falta" : "Editar ponto"}</DialogTitle>
            <DialogDescription>Corrige a entrada e a saída. Se indicares a saída, o serviço que estiver a decorrer dessa pessoa termina a essa hora.</DialogDescription>
          </DialogHeader>
          {current ? (
            <form key={current.id} data-testid="ponto-form" className="grid gap-2" onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const inLocal = String(data.get("in") ?? "");
              const outRaw = String(data.get("out") ?? "");
              const inAt = isoFromField(inLocal, adding ? null : current.inAt);
              const userId = String(data.get("user") ?? current.userId);
              if (!inAt) { setError("Indica a hora de entrada."); return; }
              const outAt = outRaw ? isoFromField(outRaw, adding ? null : current.outAt) : null;
              if (outRaw && !outAt) { setError("A hora de saída não é válida."); return; }
              if (outAt && new Date(outAt).getTime() <= new Date(inAt).getTime()) { setError("A saída tem de ser depois da entrada."); return; }
              const next = { ...current, userId, inAt, outAt };
              const all = readPunches();
              writePunches(all.some((item) => item.id === next.id) ? all.map((item) => item.id === next.id ? next : item) : [...all, next]);
              if (next.outAt) endOpenWork(userId, next.outAt);
              close();
            }}>
              <label className="text-[16px]">Colaborador
                <select name="user" defaultValue={current.userId} className="mt-1 h-12 w-full rounded-lg border px-2 text-[18px]">
                  {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
                </select>
              </label>
              <label className="text-[16px]">Entrada<input name="in" type="datetime-local" defaultValue={stamp(current.inAt)} className="mt-1 h-12 w-full rounded-lg border px-2 text-[18px]" /></label>
              <label className="text-[16px]">Saída<input name="out" type="datetime-local" defaultValue={current.outAt ? stamp(current.outAt) : ""} className="mt-1 h-12 w-full rounded-lg border px-2 text-[18px]" /></label>
              {error ? <p role="alert" className="rounded-lg bg-[#fdecec] px-3 py-2 text-[16px] text-[#b83838]">{error}</p> : null}
              <div className="flex gap-2">
                <button className="h-12 rounded-xl bg-[var(--glow)] px-4 font-semibold text-white">Guardar ponto</button>
                <button type="button" className="h-12 rounded-xl border px-4" onClick={close}>Cancelar</button>
              </div>
            </form>
          ) : null}
          {current && !adding ? (
            <div className="grid gap-2" data-testid="ponto-tempos">
              <h2 className="text-[20px] font-semibold">Tempos das obras e serviços deste dia</h2>
              {personLogs.length === 0 ? <p className="text-[16px] text-[var(--muted-text)]">Não há tempos de obra ou serviço interno neste dia.</p> : (
                <ul className="divide-y rounded-xl border border-[var(--line)]">
                  {personLogs.map((log) => (
                    <li key={log.id} className="grid gap-2 px-3 py-3 text-[17px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <span className="block font-semibold">{labelOf(log)}</span>
                          <span className="text-[16px] text-[var(--muted-text)]">{when(log.startedAt)} → {log.endedAt ? when(log.endedAt) : "em curso"}</span>
                        </span>
                        {logDraft?.id === log.id ? null : (
                          <button type="button" className="h-10 rounded-lg border px-3" onClick={() => { setLogError(""); setLogDraft({ id: log.id, start: stamp(log.startedAt), end: stamp(log.endedAt || "") }); }}>Corrigir tempo</button>
                        )}
                      </div>
                      {logDraft?.id === log.id ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="grid gap-1 text-[15px]">Início
                            <input aria-label="Início do serviço" type="datetime-local" value={logDraft.start} onChange={(event) => setLogDraft({ ...logDraft, start: event.target.value })} className="h-11 rounded-lg border px-2 text-[17px]" />
                          </label>
                          <label className="grid gap-1 text-[15px]">Fim
                            <input aria-label="Fim do serviço" type="datetime-local" value={logDraft.end} onChange={(event) => setLogDraft({ ...logDraft, end: event.target.value })} className="h-11 rounded-lg border px-2 text-[17px]" />
                          </label>
                          <span className="flex gap-2 sm:col-span-2">
                            <button type="button" className="h-11 rounded-lg bg-[var(--glow)] px-4 font-semibold text-white" onClick={saveLog}>Guardar tempo</button>
                            <button type="button" className="h-11 rounded-lg border px-3" onClick={() => { setLogDraft(null); setLogError(""); }}>Cancelar</button>
                          </span>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {logError ? <p role="alert" className="rounded-lg bg-[#fdecec] px-3 py-2 text-[16px] text-[#b83838]">{logError}</p> : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
