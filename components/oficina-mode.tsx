"use client";

import { useEffect, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { AjudaChat, CaseForm } from "@/components/ajuda-chat";
import { ProductBackButton } from "@/components/product-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { PicagensPanel } from "@/components/picagens-panel";
import { VacationMap } from "@/components/vacation-map";
import { readTheme, subscribeTheme } from "@/lib/theme";
import { pinMatches, readUsers, subscribeAccess } from "@/lib/user-settings";
import { readSession } from "@/browser/src/shims/auth";
import { recordPath } from "@/lib/nav-history";
import { runningTimeClass } from "@/lib/running-time";
import { readSymptoms, subscribeSymptoms, writeSymptoms } from "@/lib/browser-cache";
import { toggleSymptomDone } from "@/lib/symptom-checks";
import {
  assignTechnician,
  finishWork,
  formatClock,
  openLog,
  reorderAssignments,
  personMs,
  punch,
  readAssignments,
  readPunches,
  readLogs,
  readServices,
  startWork,
  subscribeOps,
  waitingOf,
  workedMs,
} from "@/lib/workshop-ops";
import { technicianQueue } from "@/lib/technician-queue";
import { markServiceDone } from "@/lib/service-done";
import { readRoadTester, subscribeRoadTester } from "@/lib/road-test";

/** Text of the «Serviço terminado?» confirmation: where the obra goes next. */
function serviceDoneText(number: string, inRoadTest: boolean, roadTesterName: string) {
  if (inRoadTest) return `Teste de estrada concluído: a obra ${number} passa para «Aguarda verificação» no Painel e sai do teu nome.`;
  return `A obra ${number} sai do teu nome e passa para «Teste de estrada»${roadTesterName ? `, com ${roadTesterName}` : ""}.`;
}
import { visibleTechnicians } from "@/lib/attendance";

export type OficinaOrder = {
  id: string;
  number: string;
  plate: string;
  vehicle: string;
  clientName: string;
  tasks: string[];
  serviceHours: number | null;
  status: string;
  invoiceNumber?: string | null;
};

export function OficinaMode({ orders, admin = false }: { orders: OficinaOrder[]; admin?: boolean }) {
  useSyncExternalStore(subscribeOps, readPunches, readPunches);
  const allUsers = useSyncExternalStore(subscribeAccess, readUsers, readUsers);
  const allTechnicians = allUsers.filter((user) => user.active && user.technician);
  // Modo oficina (tablet): a technician who uses «Picar o ponto» is listed only while clocked in. The admin «Técnicos» page is unchanged.
  const users = admin ? allTechnicians : visibleTechnicians(allTechnicians, readPunches());
  const services = useSyncExternalStore(subscribeOps, readServices, readServices).filter((service) => service.active);
  useSyncExternalStore(subscribeOps, readLogs, readLogs);
  useSyncExternalStore(subscribeOps, readAssignments, readAssignments);
  const [techId, setTechId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [pinFor, setPinFor] = useState("");
  const [reorder, setReorder] = useState(false);
  const [chat, setChat] = useState(false);
  // Obra whose «Avaria / Solução» the technician is asked for, right after «Terminar».
  const [caseFor, setCaseFor] = useState("");
  const [confirmDone, setConfirmDone] = useState(false);
  const [adminTab, setAdminTab] = useState<"equipa" | "picagens" | "ferias">("equipa");
  const [doneMsg, setDoneMsg] = useState("");
  const [touched, setTouched] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [ponto, setPonto] = useState("");
  const [pontoMsg, setPontoMsg] = useState("");
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light" as const);
  const [serviceId, setServiceId] = useState("");
  useEffect(() => { if (!admin) recordPath("/modo-oficina"); }, [admin]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (admin || chat || caseFor || (!techId && !serviceId)) return;
    const timer = window.setInterval(() => {
      if (Date.now() - touched > 15000) {
        setTechId("");
        setOrderId("");
        setChat(false);
        setCaseFor("");
        setServiceId("");
        setReorder(false);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [admin, chat, caseFor, techId, serviceId, touched]);

  const tech = users.find((user) => user.id === techId);
  const roadTesterId = useSyncExternalStore(subscribeRoadTester, readRoadTester, () => "");
  const roadTesterName = allUsers.find((user) => user.id === roadTesterId)?.name ?? "";
  const running = techId ? openLog(techId) : null;
  const queue = technicianQueue(readAssignments(), techId, orders, running?.kind === "obra" ? running.targetId : "");
  const order = orders.find((item) => item.id === orderId);

  function identify(id: string) {
    setTechId(id);
    setServiceId("");
    setOrderId("");
    setChat(false);
  }

  function touch() {
    setTouched(Date.now());
  }

  function startDrag(event: ReactPointerEvent, userId: string, orderId: string) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const ids = readAssignments().filter((item) => item.userId === userId).sort((a, b) => a.position - b.position).map((item) => item.orderId);
    const move = (ev: PointerEvent) => {
      const target = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest("[data-order-id]")?.getAttribute("data-order-id");
      if (!target || target === orderId) return;
      const from = ids.indexOf(orderId);
      const to = ids.indexOf(target);
      if (from < 0 || to < 0 || from === to) return;
      ids.splice(from, 1);
      ids.splice(to, 0, orderId);
      reorderAssignments(userId, ids);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  }

  return (
    <div data-testid={admin ? "pagina-tecnicos" : "modo-oficina"} data-theme={admin ? undefined : theme} className={admin ? "min-h-[70vh] bg-[var(--card)] p-3 text-[var(--text)]" : "min-h-screen bg-[var(--card)] p-4 text-[var(--text)]"} onPointerDown={touch}>
      {admin ? null : (
        <div className="mb-4 flex justify-center">
          <button type="button" data-testid="picar-ponto" className="h-16 min-w-72 rounded-2xl bg-[var(--charcoal)] px-8 ring-1 ring-[var(--line)] text-[28px] font-semibold text-white" onClick={() => { setPonto(""); setPontoMsg(""); setPinFor("ponto"); }}>Picar o ponto</button>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          {admin ? <h1 className="text-[28px] font-semibold">Técnicos</h1> : <div className="w-52"><ProductBackButton workshopLogo onBeforeBack={() => { if (orderId) { setOrderId(""); setChat(false); setCaseFor(""); return true; } if (techId) { setTechId(""); setChat(false); setCaseFor(""); return true; } return Boolean(readSession()?.role === "mecanico"); }} /></div>}
          {admin ? (
            <div className="flex items-center gap-2" role="tablist" aria-label="Secções de Técnicos">
              <button
                type="button"
                role="tab"
                data-testid="tab-equipa"
                aria-selected={adminTab === "equipa"}
                onClick={() => setAdminTab("equipa")}
                className={`h-10 rounded-full px-4 text-[16px] font-semibold transition ${adminTab === "equipa" ? "bg-[var(--charcoal)] text-white" : "bg-white text-[var(--charcoal)] ring-1 ring-[#d8dce2] hover:bg-[var(--mist)]"}`}
              >
                Equipa e obras
              </button>
              <button
                type="button"
                role="tab"
                data-testid="tab-picagens"
                aria-selected={adminTab === "picagens"}
                onClick={() => { setAdminTab("picagens"); setTechId(""); setOrderId(""); }}
                className={`h-10 rounded-full px-4 text-[16px] font-semibold transition ${adminTab === "picagens" ? "bg-[var(--charcoal)] text-white" : "bg-white text-[var(--charcoal)] ring-1 ring-[#d8dce2] hover:bg-[var(--mist)]"}`}
              >
                Picagens
              </button>
              <button
                type="button"
                role="tab"
                data-testid="tab-mapa-ferias"
                aria-selected={adminTab === "ferias"}
                onClick={() => { setAdminTab("ferias"); setTechId(""); setOrderId(""); }}
                className={`h-10 rounded-full px-4 text-[16px] font-semibold transition ${adminTab === "ferias" ? "bg-[var(--charcoal)] text-white" : "bg-white text-[var(--charcoal)] ring-1 ring-[#d8dce2] hover:bg-[var(--mist)]"}`}
              >
                Mapa de Férias
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {admin ? null : <ThemeToggle />}
          {tech && (!admin || adminTab === "equipa") ? <button type="button" data-testid="tecnico-atual" className="h-12 rounded-xl border border-[var(--line)] bg-[var(--mist)] px-4 text-[18px] font-semibold text-[var(--text)]" onClick={() => { setTechId(""); setOrderId(""); setChat(false); setCaseFor(""); }}>{tech.name}</button> : <h1 className="text-[28px] font-semibold">{admin ? "" : "Modo oficina"}</h1>}
        </div>
      </div>
      {admin && adminTab === "picagens" ? (
        <PicagensPanel orders={orders} />
      ) : admin && adminTab === "ferias" ? (
        <VacationMap />
      ) : !tech ? (
        <div className="grid gap-4 pb-4">
          <div className="flex flex-wrap gap-2">
            {users.map((user) => (
              <button key={user.id} type="button" data-testid="tecnico-nome" className="h-12 rounded-xl bg-[var(--glow-deep)] px-4 text-[18px] font-semibold text-white" onClick={() => identify(user.id)}>{user.name}</button>
            ))}
          </div>
          {admin ? null : <TechnicianTable users={users} orders={orders} services={services} now={now} />}
        </div>
      ) : order ? (
        <div className="grid gap-3">
          <button type="button" className="h-12 w-fit rounded-xl border px-4 text-[18px]" onClick={() => { setOrderId(""); setChat(false); setCaseFor(""); }}>Voltar às obras</button>
          <h2 className="text-[26px] font-semibold">{order.number} · {order.plate}</h2>
          <p className="text-[18px] text-[var(--muted-text)]">{order.vehicle}</p>
          <ul className="grid gap-2">
            {order.tasks.length ? order.tasks.map((task) => <li key={task} data-testid="tarefa" className="rounded-xl bg-[#f4f6f8] px-4 py-3 text-[20px]">{task}</li>) : <li className="text-[18px] text-[var(--steel)]">Sem tarefas de serviço nesta obra.</li>}
          </ul>
          <TechnicianRequirements orderId={order.id} />
          <p data-testid="relogio-tecnico" className="text-[42px] font-semibold tabular-nums text-[var(--glow)]">{formatClock(personMs(tech.id, "obra", order.id, now))}</p>
          <p className="text-[15px] text-[var(--muted-text)]">Tempo acumulado. Se retomares a tarefa, continua daqui.</p>
          <TimerButtons userId={tech.id} kind="obra" targetId={order.id} running={running?.kind === "obra" && running.targetId === order.id} onFinished={() => setCaseFor(order.id)} />
          {doneMsg ? <p data-testid="servico-terminado-ok" className="rounded-xl bg-[#e1f2e8] px-4 py-3 text-[18px] font-semibold text-[#1d7a45]">{doneMsg}</p> : null}
          <button type="button" data-testid="servico-terminado" className="h-14 rounded-2xl border-2 border-[#1d7a45] bg-white text-[20px] font-semibold text-[#1d7a45]" onClick={() => { setConfirmDone(true); touch(); }}>Serviço terminado</button>
          {confirmDone ? (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="servico-terminado-titulo">
              <div data-testid="servico-terminado-confirmar" className="w-full max-w-lg rounded-2xl bg-white p-6 text-[var(--text)]">
                <h2 id="servico-terminado-titulo" className="text-[26px] font-semibold">Serviço terminado?</h2>
                <p className="mt-2 text-[19px]">{serviceDoneText(order.number, waitingOf(order.id) === "estrada", roadTesterName)}{running?.kind === "obra" && running.targetId === order.id ? " O tempo a decorrer nesta obra é parado agora." : ""}</p>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <button type="button" data-testid="servico-terminado-cancelar" className="h-14 rounded-xl border text-[20px] font-semibold" onClick={() => { setConfirmDone(false); touch(); }}>Cancelar</button>
                  <button type="button" data-testid="servico-terminado-sim" className="h-14 rounded-xl bg-[#1d7a45] text-[20px] font-semibold text-white" onClick={() => {
                    const { stopped, to, assignedTo } = markServiceDone(tech.id, order.id);
                    setConfirmDone(false);
                    const who = allUsers.find((user) => user.id === assignedTo)?.name ?? "";
                    setDoneMsg(to === "estrada"
                      ? `Obra ${order.number} enviada para «Teste de estrada»${who ? `, com ${who}` : ""}.${stopped ? " Tempo parado." : ""}`
                      : `Obra ${order.number} enviada para «Aguarda verificação».${stopped ? " Tempo parado." : ""}`);
                    touch();
                  }}>Sim, serviço terminado</button>
                </div>
              </div>
            </div>
          ) : null}
          {caseFor === order.id ? (
            <div data-testid="pedido-avaria" className="grid gap-2 rounded-2xl border-2 border-[var(--glow)] p-3">
              <p className="text-[22px] font-semibold">Obra terminada. Queres registar a avaria e a solução?</p>
              <p className="text-[17px] text-[var(--muted-text)]">É opcional e curto. Ajuda os colegas em casos parecidos.</p>
              <CaseForm orderId={order.id} technician={tech.name} large onActivity={touch} onDone={() => window.setTimeout(() => setCaseFor(""), 1500)} />
              <button type="button" className="h-12 w-fit rounded-xl border px-4 text-[18px]" onClick={() => setCaseFor("")}>Agora não</button>
            </div>
          ) : null}
          {chat ? (
            <AjudaChat orderId={order.id} orderLabel={`${order.number}${order.plate ? ` · ${order.plate}` : ""}`} technician={tech.name} onActivity={touch} onClose={() => setChat(false)} />
          ) : (
            <button type="button" data-testid="ajuda-tecnica" className="h-14 rounded-2xl border-2 border-[var(--glow)] text-[20px] font-semibold text-[var(--glow)]" onClick={() => setChat(true)}>Ajuda técnica</button>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[22px] font-semibold">Obras de {tech.name}</h2>
            <span className="flex items-center gap-2">
              <button
                type="button"
                data-testid="reordenar"
                title={reorder ? "Concluir ordenação" : "Editar ordem das obras"}
                aria-label={reorder ? "Concluir ordenação" : "Editar ordem das obras"}
                aria-pressed={reorder}
                onClick={() => setReorder((value) => !value)}
                className={`grid size-12 place-items-center rounded-xl text-[22px] ${reorder ? "bg-[var(--glow)] text-white" : "border border-[var(--line)] text-[var(--charcoal)]"}`}
              >
                ✎
              </button>
              {reorder ? (
                <button type="button" data-testid="concluir-ordem" onClick={() => setReorder(false)} className="h-12 rounded-xl border border-[var(--glow)] bg-white px-4 text-[18px] font-semibold text-[var(--glow)]">
                  Concluir
                </button>
              ) : null}
            </span>
          </div>
          <div className="grid gap-2">
            {queue.map((item) => {
              const card = orders.find((orderItem) => orderItem.id === item.orderId);
              if (!card) return null;
              const active = running?.kind === "obra" && running.targetId === card.id;
              return (
                <div key={card.id} data-testid="obra-tecnico" data-order-id={card.id} className="flex items-center gap-2">
                  {reorder ? <span data-testid="drag-handle" aria-label="Arrastar obra" className="grid h-20 w-10 cursor-grab touch-none place-items-center rounded-xl bg-[#e1e2e5] text-[22px] select-none active:cursor-grabbing" onPointerDown={(event) => startDrag(event, tech.id, card.id)}>≡</span> : null}
                  <button type="button" className={`h-20 flex-1 rounded-2xl px-4 text-left text-[22px] font-semibold ${active ? "bg-[#1f9d55] text-white" : "bg-[var(--mist)]"}`} onClick={() => { if (!reorder) setOrderId(card.id); }}>
                    {card.number} · {card.plate}
                    <span className="mt-1 block text-[16px] font-normal">{card.vehicle}</span>
                  </button>
                </div>
              );
            })}
          </div>
          <label className="grid gap-1 text-[22px] font-semibold" data-testid="servicos-internos">Serviços internos
            <select data-testid="servicos-internos-lista" value={serviceId} onChange={(event) => setServiceId(event.target.value)} className="h-14 rounded-2xl border-2 border-[var(--charcoal)] bg-white px-3 text-[20px] font-semibold">
              <option value="">Escolher…</option>
              {services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
            </select>
          </label>
          {serviceId ? (
            <div data-testid="servico-oficina" className="flex items-center justify-between gap-2 rounded-2xl bg-[#f4f6f8] px-4 py-3">
              <div>
                <p className="text-[20px] font-semibold">{services.find((service) => service.id === serviceId)?.name}</p>
                <p data-testid="relogio-interno" className="text-[28px] font-semibold tabular-nums text-[var(--glow)]">{formatClock(personMs(tech.id, "interno", serviceId, now))}</p>
              </div>
              <TimerButtons userId={tech.id} kind="interno" targetId={serviceId} running={running?.kind === "interno" && running.targetId === serviceId} />
            </div>
          ) : null}
        </div>
      )}
      {pinFor === "ponto" ? (
        <form data-testid="ponto-teclado" className="fixed inset-0 z-[80] grid place-items-center bg-black/40 p-4" onSubmit={(event) => {
          event.preventDefault();
          if (!/^\d{4}$/.test(ponto)) { setPontoMsg("O PIN tem de ter 4 dígitos."); return; }
          const user = readUsers().find((item) => item.active && item.clocksIn && pinMatches(item.id, ponto));
          if (!user) { setPontoMsg("PIN incorreto."); return; }
          const hadOpen = readPunches().some((item) => item.userId === user.id && !item.outAt);
          const hadWork = hadOpen && Boolean(openLog(user.id));
          punch(user.id);
          const row = readPunches().filter((item) => item.userId === user.id).at(-1);
          const stamp = new Date(hadOpen ? row?.outAt ?? Date.now() : row?.inAt ?? Date.now());
          const clock = `${String(stamp.getHours()).padStart(2, "0")}:${String(stamp.getMinutes()).padStart(2, "0")}`;
          const ended = hadWork ? " A obra ou o serviço interno em curso foi terminado." : "";
          setPontoMsg(`${user.name}: ${hadOpen ? "saída" : "entrada"} registada às ${clock}.${ended}`);
          setPonto("");
          window.setTimeout(() => { setPinFor(""); setPontoMsg(""); }, 2200);
        }}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6">
            <h2 className="text-[32px] font-semibold">Picar o ponto</h2>
            <p data-testid="ponto-pin" className="mt-4 text-center text-[40px] tracking-[0.35em]">{(ponto || "").padEnd(4, "·").slice(0, 4)}</p>
            {pontoMsg ? <p data-testid="ponto-confirmacao" className="mt-3 text-center text-[22px] font-semibold">{pontoMsg}</p> : null}
            <div className="mt-4 grid grid-cols-3 gap-2">
              {["1","2","3","4","5","6","7","8","9","←","0","OK"].map((key) => (
                <button key={key} type={key === "OK" ? "submit" : "button"} className="h-20 rounded-xl bg-[var(--mist)] text-[28px] font-semibold" onClick={() => { if (key === "←") setPonto((value) => value.slice(0, -1)); else if (key !== "OK") setPonto((value) => (value + key).slice(0, 4)); }}>{key}</button>
              ))}
            </div>
            <button type="button" className="mt-3 h-14 w-full rounded-xl border text-[20px]" onClick={() => { setPinFor(""); setPontoMsg(""); }}>Fechar</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}


function TechnicianTable({ users, orders, services, now }: { users: Array<{ id: string; name: string }>; orders: OficinaOrder[]; services: Array<{ id: string; name: string }>; now: number }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
      <table data-testid="oficina-tabela" className="w-full min-w-[760px] text-left text-[18px]">
        <thead>
          <tr className="text-[14px] text-[var(--muted-text)]">
            <th className="px-3 py-2 font-semibold">Nome</th>
            <th className="px-3 py-2 font-semibold">Marca e modelo</th>
            <th className="px-3 py-2 font-semibold">Nº obra</th>
            <th className="px-3 py-2 font-semibold">Tempo decorrido</th>
            <th className="px-3 py-2 font-semibold">Tempo estipulado</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const open = openLog(user.id);
            const order = open?.kind === "obra" ? orders.find((item) => item.id === open.targetId) : null;
            const service = open?.kind === "interno" ? services.find((item) => item.id === open.targetId) : null;
            const elapsed = open ? personMs(user.id, open.kind, open.targetId, now) : 0;
            const hours = order?.serviceHours ?? null;
            return (
              <tr key={user.id} data-testid="linha-tecnico" className="border-t border-[var(--line)]">
                <td className="px-3 py-3 font-semibold">{user.name}</td>
                <td className="px-3 py-3">{order?.vehicle || service?.name || "Livre"}</td>
                <td className="px-3 py-3">{order?.number ?? "—"}</td>
                <td data-testid="linha-decorrido" className={`px-3 py-3 font-semibold tabular-nums ${open ? runningTimeClass(elapsed, open.kind === "obra" ? hours : null) : ""}`}>{open ? formatClock(elapsed) : "—"}</td>
                <td className="px-3 py-3 tabular-nums">{hours ? formatClock(hours * 3_600_000) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** «Sintomas/Requisitos do Cliente» of the obra, for the technician: large checkboxes, tick and untick only. Same `done` flag as the obra sheet. */
function TechnicianRequirements({ orderId }: { orderId: string }) {
  const items = useSyncExternalStore(subscribeSymptoms, () => readSymptoms(orderId), () => readSymptoms(""));
  return (
    <section data-testid="requisitos-tecnico" className="grid gap-2 rounded-2xl border border-[var(--line)] p-3">
      <h3 className="text-[22px] font-semibold">Sintomas/Requisitos do Cliente</h3>
      {items.length ? (
        <ul className="grid gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <label data-testid="requisito-tecnico" className="flex min-h-14 cursor-pointer items-center gap-4 rounded-xl bg-[#f4f6f8] px-4 py-2">
                <input
                  type="checkbox"
                  checked={item.done}
                  onChange={() => writeSymptoms(orderId, toggleSymptomDone(readSymptoms(orderId), item.id))}
                  className="size-9 shrink-0 accent-[#1f9d55]"
                />
                <span className={`text-[22px] leading-snug ${item.done ? "text-[var(--steel)] line-through" : ""}`}>{item.text}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : <p data-testid="requisitos-vazio" className="text-[20px] text-[var(--steel)]">Sem requisitos</p>}
    </section>
  );
}

function TimerButtons({ userId, kind, targetId, running, onFinished }: { userId: string; kind: "obra" | "interno"; targetId: string; running: boolean; onFinished?: () => void }) {
  return running ? (
    <button type="button" data-testid="terminar" className="h-14 rounded-xl bg-[#d64545] px-4 text-[18px] font-semibold text-white" onClick={() => { finishWork(userId); onFinished?.(); }}>Terminar</button>
  ) : (
    <button type="button" data-testid="comecar" className="h-14 rounded-xl bg-[#1f9d55] px-4 text-[18px] font-semibold text-white" onClick={() => startWork(userId, kind, targetId)}>Começar</button>
  );
}

export function TechnicianStatus({ orders }: { orders: OficinaOrder[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useSyncExternalStore(subscribeOps, readLogs, readLogs);
  useSyncExternalStore(subscribeOps, readPunches, readPunches);
  const techs = useSyncExternalStore(subscribeAccess, readUsers, readUsers).filter((user) => user.active && user.technician);
  const services = readServices();
  return (
    <aside data-testid="tecnicos-agora" className="h-fit rounded-2xl border border-[var(--line)] bg-white p-4">
      <h2 className="text-[20px] font-semibold">Técnicos agora</h2>
      <ul className="mt-3 grid gap-3">
        {techs.map((tech) => {
          const open = openLog(tech.id);
          if (!open) return <li key={tech.id} data-testid="tecnico-livre" className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-[17px] text-[var(--text)]"><span className="font-semibold">{tech.name}</span> · Livre</li>;
          const elapsedMs = personMs(tech.id, open.kind, open.targetId, now);
          const elapsed = formatClock(elapsedMs);
          const order = open.kind === "obra" ? orders.find((item) => item.id === open.targetId) : null;
          const place = open.kind === "interno"
            ? services.find((service) => service.id === open.targetId)?.name ?? "Serviço interno"
            : order;
          const label = typeof place === "string" || !place
            ? place || "Serviço"
            : [place.vehicle, place.number].filter(Boolean).join(" · ") || place.plate;
          // Estimated time = labour hours of the obra (same source as «Tempo estipulado» in Modo oficina).
          const hours = order?.serviceHours ?? null;
          const pace = runningTimeClass(elapsedMs, order ? hours : null);
          return (
            <li key={tech.id} data-testid="tecnico-ocupado" className="rounded-xl bg-[var(--mist)] px-3 py-2 text-[17px] text-[var(--text)]">
              <span className="font-semibold">{tech.name}</span>
              <span className="mt-1 block">{label}</span>
              <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span data-testid="tecnico-decorrido" className={`text-[22px] font-semibold ${pace}`}>{elapsed}</span>
                {order && hours ? <span data-testid="tecnico-estipulado" className="text-[17px] text-[var(--steel)]">/ {formatClock(hours * 3_600_000)}<span className="sr-only"> tempo estipulado</span></span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export function workedLabel(orderId: string) {
  return formatClock(workedMs(orderId));
}

export { assignTechnician };
