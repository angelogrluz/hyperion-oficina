"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ajudaChat, ajudaHistory, ajudaSaveCase, ajudaUsage, compressPhoto, type AjudaCase, type AjudaImage, type AjudaMessage, type AjudaSource } from "@/browser/src/ajuda";

/** Bold (**x**), bullet and numbered lines from the assistant, as plain React (no HTML from the model). */
export function RichText({ text, className = "" }: { text: string; className?: string }) {
  const bold = (line: string) => line.split(/(\*\*[^*]+\*\*)/g).map((part, index) => (
    /^\*\*[^*]+\*\*$/.test(part) ? <strong key={index}>{part.slice(2, -2)}</strong> : <Fragment key={index}>{part.replace(/^#+\s*/, "")}</Fragment>
  ));
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[]; numbers: number[] } | null = null;
  const flush = () => {
    if (!list) return;
    // Keep the model's own numbers: sub-bullets between steps split the list, and each new <ol> would restart at 1.
    const numbers = list.numbers;
    const items = list.items.map((item, index) => <li key={index} value={list?.ordered ? numbers[index] : undefined}>{bold(item)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length} className="ml-7 list-decimal space-y-1">{items}</ol> : <ul key={blocks.length} className="ml-7 list-disc space-y-1">{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [], numbers: [] }; }
      list.items.push(numbered ? numbered[2] : bullet![1]);
      list.numbers.push(numbered ? Number(numbered[1]) : 0);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length} className={/^#+\s/.test(line) ? "font-semibold" : ""}>{bold(line)}</p>);
  }
  flush();
  return <div className={`grid gap-2 ${className}`}>{blocks}</div>;
}

function Sources({ sources }: { sources: AjudaSource[] }) {
  if (!sources?.length) return null;
  return (
    <p data-testid="ajuda-fontes" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[15px] text-[var(--muted-text)]">
      <span>Fontes:</span>
      {sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" className="underline">{source.title}</a>)}
    </p>
  );
}

function Bubble({ message, large, stamp }: { message: AjudaMessage; large: boolean; stamp?: string }) {
  const mine = message.role === "user";
  const size = large ? "text-[20px] leading-snug" : "text-[16px] leading-snug";
  return (
    <li data-testid={mine ? "ajuda-pergunta" : "ajuda-resposta"} className={`rounded-2xl px-4 py-3 ${size} ${mine ? "ml-10 bg-[#f4f6f8] text-[var(--text)]" : "mr-4 bg-[var(--mist)] text-[var(--text)]"}`}>
      {stamp ? <p className="mb-1 text-[13px] text-[var(--steel)]">{stamp}</p> : null}
      {mine ? (
        <>
          {message.technician ? <p className="mb-1 text-[15px] font-semibold text-[var(--muted-text)]">{message.technician}</p> : null}
          {message.content ? <p className="whitespace-pre-wrap">{message.content}</p> : null}
          {message.images ? <p className="text-[15px] text-[var(--muted-text)]">📷 {message.images === 1 ? "1 foto" : `${message.images} fotos`}</p> : null}
        </>
      ) : (
        <>
          <RichText text={message.content} />
          <Sources sources={message.sources} />
        </>
      )}
    </li>
  );
}

/** The technician's chat on the tablet, per obra. */
export function AjudaChat({ orderId, orderLabel, technician, onClose, onActivity }: { orderId: string; orderLabel: string; technician: string; onClose: () => void; onActivity?: () => void }) {
  const [messages, setMessages] = useState<AjudaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [photos, setPhotos] = useState<AjudaImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void ajudaHistory(orderId).then((result) => {
      if (!alive) return;
      setLoading(false);
      if (result.error) setError(result.error);
      else setMessages(result.messages ?? []);
    });
    return () => { alive = false; };
  }, [orderId]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, busy]);

  async function addPhotos(files: FileList | null) {
    onActivity?.();
    if (!files?.length) return;
    const room = Math.max(0, 3 - photos.length);
    const picked: AjudaImage[] = [];
    for (const file of [...files].slice(0, room)) {
      try { picked.push(await compressPhoto(file)); } catch { setError("Não foi possível ler a foto."); }
    }
    setPhotos((current) => [...current, ...picked].slice(0, 3));
  }

  async function send() {
    onActivity?.();
    const text = draft.trim();
    if ((!text && !photos.length) || busy) return;
    setBusy(true);
    setError("");
    const pending: AjudaMessage = { id: `local-${Date.now()}`, role: "user", content: text, technician, images: photos.length, sources: [], model: "", created_at: new Date().toISOString() };
    setMessages((current) => [...current, pending]);
    setDraft("");
    const sent = photos;
    setPhotos([]);
    const result = await ajudaChat({ orderId, message: text, images: sent, technician });
    setBusy(false);
    onActivity?.();
    if (result.error || !result.messages?.length) {
      setMessages((current) => current.filter((item) => item.id !== pending.id));
      setDraft(text);
      setPhotos(sent);
      setError(result.error || "A ajuda técnica não respondeu. Tenta outra vez.");
      return;
    }
    setMessages((current) => [...current.filter((item) => item.id !== pending.id), ...result.messages!]);
  }

  return (
    <div data-testid="ajuda-chat" className="grid gap-3 rounded-2xl border-2 border-[var(--glow)] bg-[var(--card)] p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[24px] font-semibold">Ajuda técnica · {orderLabel}</p>
        <button type="button" className="h-12 rounded-xl border border-[var(--line)] px-4 text-[18px]" onClick={onClose}>Fechar</button>
      </div>
      <ul ref={listRef} className="grid max-h-[55vh] gap-3 overflow-auto">
        {loading ? <li className="text-[18px] text-[var(--muted-text)]">A abrir a conversa…</li> : null}
        {!loading && !messages.length ? (
          <li className="rounded-2xl bg-[var(--mist)] px-4 py-3 text-[20px]">Descreve a avaria: sintomas, códigos de erro, quando acontece (frio/quente, velocidade, sempre ou às vezes). Podes juntar fotos do ecrã da máquina, da peça ou da cablagem. Já sei a viatura e o que está na folha desta obra.</li>
        ) : null}
        {messages.map((message) => <Bubble key={message.id} message={message} large />)}
        {busy ? <li data-testid="ajuda-a-pensar" className="mr-4 rounded-2xl bg-[var(--mist)] px-4 py-3 text-[20px] text-[var(--muted-text)]">A analisar…</li> : null}
      </ul>
      {error ? <p data-testid="ajuda-erro" role="alert" className="rounded-xl bg-[#fdecea] px-4 py-3 text-[19px] text-[#8a1c12]">{error}</p> : null}
      {photos.length ? (
        <div className="flex flex-wrap gap-2">
          {photos.map((photo, index) => (
            <span key={index} className="relative">
              <img src={photo.preview} alt={`Foto ${index + 1}`} className="h-24 w-24 rounded-xl object-cover" />
              <button type="button" aria-label="Tirar foto" className="absolute -top-2 -right-2 grid size-9 place-items-center rounded-full bg-[var(--charcoal)] text-[18px] text-white" onClick={() => setPhotos((current) => current.filter((_, at) => at !== index))}>×</button>
            </span>
          ))}
        </div>
      ) : null}
      <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea
          data-testid="ajuda-texto"
          value={draft}
          onChange={(event) => { setDraft(event.target.value); onActivity?.(); }}
          rows={3}
          className="w-full rounded-xl border-2 border-[var(--line)] bg-white px-3 py-2 text-[20px] text-[#1f2328]"
          placeholder="Escreve a dúvida (sintomas, códigos, condições)…"
        />
        <div className="flex flex-wrap gap-2">
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(event) => { void addPhotos(event.target.files); event.target.value = ""; }} />
          <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { void addPhotos(event.target.files); event.target.value = ""; }} />
          <button type="button" className="h-14 rounded-xl border-2 border-[var(--glow)] px-4 text-[19px] font-semibold text-[var(--glow)]" disabled={busy || photos.length >= 3} onClick={() => cameraRef.current?.click()}>📷 Tirar foto</button>
          <button type="button" className="h-14 rounded-xl border-2 border-[var(--glow)] px-4 text-[19px] font-semibold text-[var(--glow)]" disabled={busy || photos.length >= 3} onClick={() => galleryRef.current?.click()}>Galeria</button>
          <button type="submit" data-testid="ajuda-enviar" className="h-14 flex-1 rounded-xl bg-[var(--glow)] px-6 text-[20px] font-semibold text-white disabled:opacity-60" disabled={busy || (!draft.trim() && !photos.length)}>{busy ? "A analisar…" : "Enviar"}</button>
        </div>
      </form>
    </div>
  );
}

/** Two short fields that feed the workshop's own knowledge base. */
export function CaseForm({ orderId, technician, initial, large = false, onDone, onActivity }: { orderId: string; technician: string; initial?: AjudaCase | null; large?: boolean; onDone?: (saved: AjudaCase | null) => void; onActivity?: () => void }) {
  const [fault, setFault] = useState(initial?.fault ?? "");
  const [fix, setFix] = useState(initial?.fix ?? "");
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  const [message, setMessage] = useState("");
  useEffect(() => { setFault(initial?.fault ?? ""); setFix(initial?.fix ?? ""); }, [initial?.fault, initial?.fix]);
  const text = large ? "text-[20px]" : "text-[16px]";
  return (
    <form
      data-testid="avaria-solucao"
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setState("saving");
        void ajudaSaveCase({ orderId, fault, fix, technician }).then((result) => {
          if (result.error) { setState("error"); setMessage(result.error); return; }
          setState("saved");
          setMessage("Guardado. Fica disponível para a ajuda técnica em casos parecidos.");
          onDone?.(result.case ?? null);
        });
      }}
    >
      <label className={`grid gap-1 font-semibold ${text}`}>Avaria (o que era)
        <textarea data-testid="avaria" value={fault} rows={2} onChange={(event) => { setFault(event.target.value); onActivity?.(); }} className={`rounded-xl border-2 border-[var(--line)] bg-white px-3 py-2 font-normal text-[#1f2328] ${text}`} placeholder="Ex.: P0401, EGR presa com carvão" />
      </label>
      <label className={`grid gap-1 font-semibold ${text}`}>Solução (o que resolveu)
        <textarea data-testid="solucao" value={fix} rows={2} onChange={(event) => { setFix(event.target.value); onActivity?.(); }} className={`rounded-xl border-2 border-[var(--line)] bg-white px-3 py-2 font-normal text-[#1f2328] ${text}`} placeholder="Ex.: limpeza da EGR e do coletor, apagar códigos, ensaio" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" data-testid="guardar-avaria" disabled={state === "saving"} className={`${large ? "h-14 px-6" : "h-10 px-4"} rounded-xl bg-[var(--glow)] font-semibold text-white ${text}`}>{state === "saving" ? "A guardar…" : "Guardar"}</button>
        {message ? <span className={`${text} ${state === "error" ? "text-[#b42318]" : "text-[var(--muted-text)]"}`}>{message}</span> : null}
      </div>
    </form>
  );
}

/** Gestão side of the obra: the Avaria/Solução record and the technicians' conversation (read-only). */
export function AjudaObraPanel({ orderId }: { orderId: string }) {
  const [messages, setMessages] = useState<AjudaMessage[] | null>(null);
  const [record, setRecord] = useState<AjudaCase | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void ajudaHistory(orderId).then((result) => {
      if (!alive) return;
      if (result.error) { setError(result.error); setMessages([]); return; }
      setMessages(result.messages ?? []);
      setRecord(result.case ?? null);
    });
    return () => { alive = false; };
  }, [orderId]);
  return (
    <div data-testid="ajuda-obra" className="grid gap-2 rounded border border-[#eaeaf2] bg-white p-2 text-[16px] text-[var(--charcoal)]">
      <details open={Boolean(record)}>
        <summary className="cursor-pointer font-semibold">Avaria / Solução{record ? " ✓" : ""}</summary>
        <div className="mt-2"><CaseForm orderId={orderId} technician="" initial={record} onDone={setRecord} /></div>
      </details>
      <details data-testid="ajuda-conversa-admin">
        <summary className="cursor-pointer font-semibold">Ajuda técnica{messages ? ` (${messages.filter((item) => item.role === "user").length} perguntas)` : ""}</summary>
        {error ? <p className="mt-1 text-[15px] text-[var(--muted-text)]">{error}</p> : null}
        {messages && !messages.length && !error ? <p className="mt-1 text-[15px] text-[var(--muted-text)]">Ainda ninguém pediu ajuda nesta obra.</p> : null}
        {messages?.length ? (
          <ul className="mt-2 grid max-h-[60vh] gap-2 overflow-auto">
            {messages.map((message) => (
              <Bubble
                key={message.id}
                message={message}
                large={false}
                stamp={new Date(message.created_at).toLocaleString("pt-PT", { timeZone: "Europe/Lisbon", dateStyle: "short", timeStyle: "short" })}
              />
            ))}
          </ul>
        ) : null}
      </details>
    </div>
  );
}

/** Messages used today by the workshop (Definições). */
export function AjudaUsageCard() {
  const [usage, setUsage] = useState<{ today?: number; limit?: number; error?: string } | null>(null);
  useEffect(() => { void ajudaUsage().then(setUsage); }, []);
  return (
    <div data-testid="ajuda-uso" className="mb-4 rounded-xl border border-[var(--line)] bg-white p-4 text-[18px]">
      <p className="font-semibold">Ajuda técnica (assistente de diagnóstico)</p>
      {usage === null ? <p className="text-[var(--muted-text)]">A contar…</p> : usage.error ? <p className="text-[var(--muted-text)]">{usage.error}</p> : (
        <p>Mensagens hoje: <strong data-testid="ajuda-uso-hoje">{usage.today ?? 0}</strong> de {usage.limit ?? 0} (limite diário gratuito da oficina).</p>
      )}
    </div>
  );
}
