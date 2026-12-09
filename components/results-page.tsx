"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { currentQuarter, quarterTotals, yearMonthTotals, type AnalysisPurchase, type AnalysisPurchaseLine } from "@/lib/financial-analysis";
import {
  change,
  chartBars,
  hoursByTechnician,
  MONTH_SHORT,
  periodFor,
  periodGoals,
  progress,
  purchasesIn,
  quotesIn,
  readLabourTarget,
  salesIn,
  shiftPeriod,
  todayLisbon,
  monthPeriod,
  type ChartBar,
  type FinOrder,
  type PeriodKind,
  type QuoteInput,
} from "@/lib/financial-periods";
import { formatEUR } from "@/lib/format";
import { readCompanySettings, subscribeCompanySettings } from "@/lib/company-settings";
import { readAssignments, readLogs, readPunches, subscribeOps } from "@/lib/workshop-ops";
import { readUsers, subscribeAccess } from "@/lib/user-settings";

/** An obra (or a credit note, sign −1) as the analysis needs it. Lines carry their kind (labour, part, service). */
export type ResultsOrder = FinOrder & { status: string };

const LABOUR_SHARE_TARGET = 40;
const KIND_LABEL: Record<PeriodKind, string> = { semana: "Semana", mes: "Mês", ano: "Ano" };

function hours(value: number) {
  return `${value.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h`;
}
function percent(value: number | null, digits = 0) {
  return value == null ? "—" : `${value.toLocaleString("pt-PT", { maximumFractionDigits: digits })}%`;
}
// "100%" only once the goal is really reached; just below it shows one decimal (99,8%).
function achieved(value: number | null) {
  return value != null && value >= 99.5 && value < 100 ? `${(Math.floor(value * 10) / 10).toLocaleString("pt-PT")}%` : percent(value);
}
function signedEUR(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatEUR(Math.abs(value))}`;
}
function signedNumber(value: number, unit: string, digits = 1) {
  const text = Math.abs(value).toLocaleString("pt-PT", { maximumFractionDigits: digits });
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${text}${unit}`;
}

export function ResultsPage({ orders, purchases, purchaseLines, quotes = [] }: { orders: ResultsOrder[]; purchases: AnalysisPurchase[]; purchaseLines: AnalysisPurchaseLine[]; quotes?: QuoteInput[] }) {
  const [kind, setKind] = useState<PeriodKind>("mes");
  const [anchor, setAnchor] = useState(() => todayLisbon());
  const company = useSyncExternalStore(subscribeCompanySettings, readCompanySettings, readCompanySettings);
  const logs = useSyncExternalStore(subscribeOps, readLogs, readLogs);
  const punches = useSyncExternalStore(subscribeOps, readPunches, readPunches);
  const assignments = useSyncExternalStore(subscribeOps, readAssignments, readAssignments);
  const users = useSyncExternalStore(subscribeAccess, readUsers, readUsers);

  const period = useMemo(() => periodFor(kind, anchor), [kind, anchor]);
  const previous = useMemo(() => shiftPeriod(period, -1), [period]);
  const labour = readLabourTarget(company.labourTarget);
  const targets = company.targets;
  const goals = periodGoals(period, targets, labour);

  const sales = useMemo(() => salesIn(orders, period.start, period.end), [orders, period]);
  const before = useMemo(() => salesIn(orders, previous.start, previous.end), [orders, previous]);
  const bought = useMemo(() => purchasesIn(purchases, purchaseLines, period.start, period.end), [purchases, purchaseLines, period]);
  const boughtBefore = useMemo(() => purchasesIn(purchases, purchaseLines, previous.start, previous.end), [purchases, purchaseLines, previous]);
  const quoted = quotesIn(quotes, period.start, period.end);
  const quotedBefore = quotesIn(quotes, previous.start, previous.end);
  const bars = useMemo(() => chartBars(period, orders, targets, labour), [period, orders, targets, labour.weekHours, labour.monthHours, labour.rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = useMemo(
    () => hoursByTechnician({ period, technicians: users.filter((user) => user.active && (user.technician || user.clocksIn)).map((user) => ({ id: user.id, name: user.name })), logs, punches, assignments, orders }),
    [period, users, logs, punches, assignments, orders],
  );

  const shift = (delta: number) => {
    const next = shiftPeriod(period, delta);
    const today = todayLisbon();
    // Coming back to the period that holds today keeps today as the anchor, so changing Semana/Mês/Ano afterwards stays on the current dates.
    setAnchor(today >= next.start && today < next.end ? today : next.start);
  };
  const isCurrent = periodFor(kind, todayLisbon()).start === period.start;

  return (
    <div data-testid="resultados" className="fa-page">
      <header className="fa-head">
        <div>
          <h1 className="fa-title">Análise financeira</h1>
          <p className="fa-sub">Valores sem IVA. Faturas pela data de emissão; as notas de crédito descontam.</p>
        </div>
        <div className="fa-controls">
          <div className="fa-seg" role="tablist" aria-label="Período" data-testid="periodo-tipo">
            {(["semana", "mes", "ano"] as PeriodKind[]).map((item) => (
              <button key={item} type="button" role="tab" data-testid={`periodo-${item}`} aria-selected={kind === item} onClick={() => setKind(item)}>{KIND_LABEL[item]}</button>
            ))}
          </div>
          <div className="fa-nav">
            <button type="button" aria-label="Período anterior" data-testid="periodo-anterior" onClick={() => shift(-1)}><ChevronLeft className="size-6" /></button>
            <span data-testid="periodo-nome" className="fa-period">{period.label}</span>
            <button type="button" aria-label="Período seguinte" data-testid="periodo-seguinte" onClick={() => shift(1)}><ChevronRight className="size-6" /></button>
            {!isCurrent ? <button type="button" data-testid="periodo-hoje" className="fa-today" onClick={() => setAnchor(todayLisbon())}>{kind === "semana" ? "Esta semana" : kind === "mes" ? "Este mês" : "Este ano"}</button> : null}
          </div>
        </div>
      </header>

      <section className="fa-kpis" aria-label="Objetivos">
        <GoalCard testId="kpi-faturacao" title="Faturação" actual={sales.base} goal={goals.revenue} format={formatEUR} diff={signedEUR} note={`${sales.invoices} ${sales.invoices === 1 ? "fatura" : "faturas"}${sales.creditNotes ? ` · ${sales.creditNotes} ${sales.creditNotes === 1 ? "nota de crédito" : "notas de crédito"}` : ""}`} />
        <GoalCard testId="kpi-margem" title="Margem bruta" actual={sales.marginPct} goal={goals.margin} format={(value) => percent(value, 1)} diff={(value) => signedNumber(value, " p.p.")} note={`${formatEUR(sales.margin)} de margem`} />
        <GoalCard testId="kpi-horas" title="Horas de MO faturadas" actual={sales.labourHours} goal={goals.hours} format={hours} diff={(value) => signedNumber(value, " h")} note={`Objetivo: ${hours(goals.hours)} a ${formatEUR(labour.rate)}/h`} />
        <GoalCard testId="kpi-valor-mo" title="Valor de mão de obra" actual={sales.labourBase} goal={goals.labourValue} format={formatEUR} diff={signedEUR} note={`Peso da MO nas vendas: ${percent(sales.labourShare, 1)}`} />
        <article className="fa-card" data-testid="kpi-fatura-media">
          <h2 className="fa-card-title">Fatura média</h2>
          <p className="fa-big">{formatEUR(sales.averageInvoice)}</p>
          <Delta value={change(sales.averageInvoice, before.averageInvoice)} label={`antes: ${formatEUR(before.averageInvoice)}`} />
        </article>
        <article className="fa-card" data-testid="kpi-orcamentos">
          <h2 className="fa-card-title">Orçamentos aceites</h2>
          <p className="fa-big">{quoted.accepted} <span className="fa-of">de {quoted.made}</span></p>
          <p className="fa-note">Taxa de aceitação: <strong>{percent(quoted.rate)}</strong>{quoted.refused ? ` · ${quoted.refused} não aprovado${quoted.refused === 1 ? "" : "s"}` : ""}{quoted.waiting ? ` · ${quoted.waiting} a aguardar` : ""}</p>
        </article>
      </section>

      <section className="fa-block" data-testid="comparacao">
        <h2 className="fa-block-title">Comparação com {kind === "semana" ? "a semana anterior" : kind === "mes" ? "o mês anterior" : "o ano anterior"} <span className="fa-muted">({previous.label})</span></h2>
        <table className="fa-table op-table-scale">
          <thead><tr><th>Indicador</th><th className="fa-num">{KIND_LABEL[kind]} atual</th><th className="fa-num">Anterior</th><th className="fa-num">Variação</th></tr></thead>
          <tbody>
            <CompareRow label="Faturação (sem IVA)" now={sales.base} then={before.base} format={formatEUR} />
            <CompareRow label="Margem bruta" now={sales.marginPct} then={before.marginPct} format={(value) => percent(value, 1)} points />
            <CompareRow label="Faturas emitidas" now={sales.invoices} then={before.invoices} format={(value) => String(value)} />
            <CompareRow label="Fatura média" now={sales.averageInvoice} then={before.averageInvoice} format={formatEUR} />
            <CompareRow label="Horas de MO faturadas" now={sales.labourHours} then={before.labourHours} format={hours} />
            <CompareRow label="Peso da mão de obra" now={sales.labourShare} then={before.labourShare} format={(value) => percent(value, 1)} points />
            <CompareRow label="Compras (sem IVA)" now={bought} then={boughtBefore} format={formatEUR} lowerIsBetter />
            <CompareRow label="Orçamentos aceites" now={quoted.accepted} then={quotedBefore.accepted} format={(value) => String(value)} />
          </tbody>
        </table>
      </section>

      <section className="fa-charts" data-testid="graficos">
        <BarChart testId="grafico-faturacao" title={`Faturação sem IVA ${kind === "semana" ? "das últimas 12 semanas" : `por mês em ${period.year}`} (mil €)`} bars={bars} value={(bar) => bar.revenue} goal={(bar) => bar.revenueGoal} format={formatEUR} short={(value) => (value / 1000).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} selected={period.start} />
        <BarChart testId="grafico-horas" title={`Horas de MO faturadas ${kind === "semana" ? "das últimas 12 semanas" : `por mês em ${period.year}`} (h)`} bars={bars} value={(bar) => bar.hours} goal={(bar) => bar.hoursGoal} format={hours} short={(value) => `${Math.round(value)}`} selected={period.start} />
      </section>

      <section className="fa-block" data-testid="horas-tecnicos">
        <h2 className="fa-block-title">Horas por técnico: registadas e faturadas</h2>
        <p className="fa-note">Registadas = o maior entre o ponto (entrada → saída) e o tempo em obras e serviços internos do Modo oficina. Faturadas = horas de MO das faturas, repartidas pelo tempo que cada técnico registou na obra (sem tempo registado, vão para o técnico atribuído). Eficiência = faturadas ÷ registadas.</p>
        <table className="fa-table op-table-scale">
          <thead><tr><th>Técnico</th><th className="fa-num">Ponto</th><th className="fa-num">Em obras</th><th className="fa-num">Serv. internos</th><th className="fa-num">Registadas</th><th className="fa-num">MO faturada</th><th className="fa-num">Eficiência</th></tr></thead>
          <tbody>
            {team.rows.length === 0 ? <tr><td colSpan={7} className="fa-muted">Sem técnicos com horas neste período.</td></tr> : null}
            {team.rows.map((row) => (
              <tr key={row.userId || "sem"} data-testid="horas-linha">
                <td className="fa-strong">{row.name}</td>
                <td className="fa-num">{hours(row.punched)}</td>
                <td className="fa-num">{hours(row.onObras)}</td>
                <td className="fa-num">{hours(row.internal)}</td>
                <td className="fa-num">{hours(row.clocked)}</td>
                <td className="fa-num fa-strong">{hours(row.billed)}</td>
                <td className="fa-num"><Efficiency value={row.efficiency} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr data-testid="horas-total">
              <td>Total</td>
              <td className="fa-num">{hours(team.total.punched)}</td>
              <td className="fa-num">{hours(team.total.onObras)}</td>
              <td className="fa-num">{hours(team.total.internal)}</td>
              <td className="fa-num">{hours(team.total.clocked)}</td>
              <td className="fa-num">{hours(team.total.billed)}</td>
              <td className="fa-num"><Efficiency value={team.total.efficiency} /></td>
            </tr>
          </tfoot>
        </table>
      </section>

      <LabourVsParts sales={sales} />

      {kind === "ano" ? <MonthTable year={period.year} orders={orders} purchases={purchases} purchaseLines={purchaseLines} targets={targets} onOpen={(month) => { setKind("mes"); setAnchor(monthPeriod(period.year, month).start); }} /> : null}

      <VatQuarter orders={orders} purchases={purchases} purchaseLines={purchaseLines} />
    </div>
  );
}

function GoalCard({ testId, title, actual, goal, format, diff, note }: { testId: string; title: string; actual: number; goal: number; format: (value: number) => string; diff: (value: number) => string; note?: string }) {
  const state = progress(actual, goal);
  const reached = state.percent != null && state.percent >= 100;
  const width = state.percent == null ? 0 : Math.max(0, Math.min(100, state.percent));
  return (
    <article className="fa-card" data-testid={testId}>
      <h2 className="fa-card-title">{title}</h2>
      <p className="fa-big">{format(actual)}</p>
      <dl className="fa-goal">
        <div><dt>Objetivo</dt><dd data-testid={`${testId}-objetivo`}>{format(goal)}</dd></div>
        <div><dt>Diferença</dt><dd className={state.difference < 0 ? "fa-bad" : "fa-good"}>{diff(state.difference)}</dd></div>
        <div><dt>Atingido</dt><dd data-testid={`${testId}-atingido`} className={reached ? "fa-good" : ""}>{achieved(state.percent)}</dd></div>
      </dl>
      <div className="fa-meter" aria-hidden><span className={reached ? "fa-meter-ok" : ""} style={{ width: `${width}%` }} /></div>
      {note ? <p className="fa-note">{note}</p> : null}
    </article>
  );
}

function Delta({ value, label, lowerIsBetter = false, points }: { value: number | null; label?: string; lowerIsBetter?: boolean; points?: number }) {
  if (points != null) {
    const good = lowerIsBetter ? points < 0 : points > 0;
    return <span className={`fa-delta ${points === 0 ? "" : good ? "fa-good" : "fa-bad"}`}>{signedNumber(points, " p.p.")}{label ? <span className="fa-muted"> · {label}</span> : null}</span>;
  }
  if (value == null) return <span className="fa-delta fa-muted">—{label ? ` · ${label}` : ""}</span>;
  const good = lowerIsBetter ? value < 0 : value > 0;
  return <span className={`fa-delta ${value === 0 ? "" : good ? "fa-good" : "fa-bad"}`}>{value > 0 ? "▲" : value < 0 ? "▼" : "="} {Math.abs(value).toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%{label ? <span className="fa-muted"> · {label}</span> : null}</span>;
}

function CompareRow({ label, now, then, format, points = false, lowerIsBetter = false }: { label: string; now: number; then: number; format: (value: number) => string; points?: boolean; lowerIsBetter?: boolean }) {
  return (
    <tr>
      <td>{label}</td>
      <td className="fa-num fa-strong">{format(now)}</td>
      <td className="fa-num">{format(then)}</td>
      <td className="fa-num">{points ? <Delta value={null} points={Math.round((now - then) * 10) / 10} lowerIsBetter={lowerIsBetter} /> : <Delta value={change(now, then)} lowerIsBetter={lowerIsBetter} />}</td>
    </tr>
  );
}

function Efficiency({ value }: { value: number | null }) {
  if (value == null) return <span className="fa-muted">—</span>;
  const tone = value >= 85 ? "fa-pill-good" : value >= 60 ? "fa-pill-warn" : "fa-pill-bad";
  return <span className={`fa-pill ${tone}`}>{percent(value)}</span>;
}

function BarChart({ testId, title, bars, value, goal, format, short, selected }: { testId: string; title: string; bars: ChartBar[]; value: (bar: ChartBar) => number; goal: (bar: ChartBar) => number; format: (value: number) => string; short: (value: number) => string; selected: string }) {
  const width = 640;
  const height = 300;
  const left = 8;
  const top = 30;
  const bottom = 34;
  const plot = height - top - bottom;
  const max = Math.max(1, ...bars.map((bar) => Math.max(value(bar), goal(bar)))) * 1.08;
  const slot = (width - left * 2) / bars.length;
  const y = (amount: number) => top + plot - (Math.max(0, amount) / max) * plot;
  const anyGoal = bars.some((bar) => goal(bar) > 0);
  return (
    <figure className="fa-card fa-chart" data-testid={testId}>
      <figcaption className="fa-card-title">{title}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        <line x1={left} x2={width - left} y1={top + plot} y2={top + plot} className="fa-axis" />
        {bars.map((bar, index) => {
          const amount = value(bar);
          const target = goal(bar);
          const x = left + index * slot;
          const barWidth = slot * 0.62;
          const reached = target > 0 && amount >= target;
          const isSelected = bar.period.start === selected;
          return (
            <g key={bar.period.start}>
              <title>{`${bar.period.label}: ${format(amount)}${target > 0 ? ` · objetivo ${format(target)}` : ""}`}</title>
              <rect x={x + (slot - barWidth) / 2} y={y(amount)} width={barWidth} height={Math.max(0, top + plot - y(amount))} rx={5} className={`fa-bar${reached ? " fa-bar-ok" : ""}${isSelected ? " fa-bar-sel" : ""}`} />
              {target > 0 ? <line x1={x + slot * 0.1} x2={x + slot * 0.9} y1={y(target)} y2={y(target)} className="fa-goal-line" /> : null}
              {amount > 0 ? <text x={x + slot / 2} y={y(amount) - 7} className="fa-bar-value">{short(amount)}</text> : null}
              <text x={x + slot / 2} y={height - 10} className={`fa-bar-label${isSelected ? " fa-bar-label-sel" : ""}`}>{bar.label}</text>
            </g>
          );
        })}
      </svg>
      <p className="fa-legend"><span className="fa-key fa-key-bar" /> Realizado <span className="fa-key fa-key-ok" /> Objetivo atingido {anyGoal ? <><span className="fa-key fa-key-goal" /> Objetivo</> : <span className="fa-muted">· sem objetivo definido (0 €)</span>}</p>
    </figure>
  );
}

function LabourVsParts({ sales }: { sales: ReturnType<typeof salesIn> }) {
  const [all, setAll] = useState(false);
  const total = sales.labourBase + sales.partsBase + sales.servicesBase;
  const share = (part: number) => (total > 0 ? (part / total) * 100 : 0);
  const okLabour = sales.labourShare >= LABOUR_SHARE_TARGET;
  const rows = all ? sales.products : sales.products.slice(0, 10);
  return (
    <section className="fa-block" data-testid="mo-pecas">
      <div className="fa-block-head">
        <h2 className="fa-block-title">Mão de obra vs peças</h2>
        <span data-testid="peso-mo" className={`fa-pill ${okLabour ? "fa-pill-good" : "fa-pill-warn"}`}>Peso da MO: {percent(sales.labourShare, 1)} · objetivo ≥ {LABOUR_SHARE_TARGET}%</span>
      </div>
      <div className="fa-stack" aria-hidden>
        <span className="fa-stack-mo" style={{ width: `${share(sales.labourBase)}%` }} />
        <span className="fa-stack-pecas" style={{ width: `${share(sales.partsBase)}%` }} />
        <span className="fa-stack-serv" style={{ width: `${share(sales.servicesBase)}%` }} />
        <i className="fa-stack-target" style={{ left: `${LABOUR_SHARE_TARGET}%` }} />
      </div>
      <dl className="fa-split">
        <div><dt><span className="fa-key fa-key-mo" />Mão de obra</dt><dd>{formatEUR(sales.labourBase)} <span className="fa-muted">· {percent(share(sales.labourBase), 1)} · {hours(sales.labourHours)}</span></dd></div>
        <div><dt><span className="fa-key fa-key-pecas" />Peças</dt><dd>{formatEUR(sales.partsBase)} <span className="fa-muted">· {percent(share(sales.partsBase), 1)}</span></dd></div>
        <div><dt><span className="fa-key fa-key-serv" />Serviços</dt><dd>{formatEUR(sales.servicesBase)} <span className="fa-muted">· {percent(share(sales.servicesBase), 1)}</span></dd></div>
      </dl>
      <h3 className="fa-sub-title">Produtos vendidos <span className="fa-muted">({sales.products.length})</span></h3>
      <p className="fa-note">Margem = valor vendido − custo de compra (o custo lançado na obra; sem custo lançado, a margem fica em branco).</p>
      <table className="fa-table op-table-scale" data-testid="produtos-vendidos">
        <thead><tr><th>Referência</th><th>Descrição</th><th className="fa-num">Qtd.</th><th className="fa-num">Valor</th><th className="fa-num">Custo</th><th className="fa-num">Margem</th></tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={6} className="fa-muted">Sem peças faturadas neste período.</td></tr> : null}
          {rows.map((row) => (
            <tr key={row.key} data-testid="produto-linha">
              <td className="fa-strong">{row.ref || "—"}</td>
              <td>{row.description}</td>
              <td className="fa-num">{row.quantity.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}</td>
              <td className="fa-num">{formatEUR(row.value)}</td>
              <td className="fa-num">{row.cost == null ? <span className="fa-muted">—</span> : formatEUR(row.cost)}</td>
              <td className="fa-num">{row.margin == null ? <span className="fa-muted">—</span> : <>{formatEUR(row.margin)}{row.costPartial ? <span className="fa-muted" title="Parte das vendas sem custo lançado"> *</span> : null}</>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sales.products.length > 10 ? <button type="button" className="fa-more" onClick={() => setAll(!all)}>{all ? "Mostrar só os 10 maiores" : `Mostrar todos (${sales.products.length})`}</button> : null}
      {sales.products.some((row) => row.costPartial && row.margin != null) ? <p className="fa-note">* Margem só das vendas com custo lançado.</p> : null}
    </section>
  );
}

function MonthTable({ year, orders, purchases, purchaseLines, targets, onOpen }: { year: number; orders: ResultsOrder[]; purchases: AnalysisPurchase[]; purchaseLines: AnalysisPurchaseLine[]; targets: ReturnType<typeof readCompanySettings>["targets"]; onOpen: (month: number) => void }) {
  const months = useMemo(() => yearMonthTotals(orders, purchases, purchaseLines, year), [orders, purchases, purchaseLines, year]);
  const target = targets?.[String(year)];
  const goalOf = (index: number) => Number(target?.months?.[index]?.revenue) || 0;
  const sumBase = months.reduce((sum, month) => sum + month.base, 0);
  const sumGoal = months.reduce((sum, _month, index) => sum + goalOf(index), 0);
  const sumPurchases = months.reduce((sum, month) => sum + month.purchaseBase, 0);
  return (
    <section className="fa-block" data-testid="mes-a-mes">
      <h2 className="fa-block-title">Mês a mês em {year} <span className="fa-muted">(tudo sem IVA)</span></h2>
      <table className="fa-table op-table-scale">
        <thead><tr><th>Mês</th><th className="fa-num">Faturação</th><th className="fa-num">Objetivo</th><th className="fa-num">Diferença</th><th className="fa-num">Atingido</th><th className="fa-num">Compras</th><th className="fa-num">Margem</th><th className="fa-num">Objetivo</th></tr></thead>
        <tbody>
          {months.map((month, index) => {
            const goal = goalOf(index);
            const state = progress(month.base, goal);
            return (
              <tr key={index} className="fa-click" onClick={() => onOpen(index)}>
                <td className="fa-strong">{MONTH_SHORT[index]}</td>
                <td className="fa-num fa-strong">{formatEUR(month.base)}</td>
                <td className="fa-num">{formatEUR(goal)}</td>
                <td className={`fa-num ${state.difference < 0 ? "fa-bad" : "fa-good"}`}>{signedEUR(state.difference)}</td>
                <td className="fa-num">{achieved(state.percent)}</td>
                <td className="fa-num">{formatEUR(month.purchaseBase)}</td>
                <td className="fa-num">{percent(month.marginPct, 1)}</td>
                <td className="fa-num">{percent(Number(target?.months?.[index]?.margin) || 0, 1)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="fa-num">{formatEUR(sumBase)}</td>
            <td className="fa-num">{formatEUR(sumGoal)}</td>
            <td className="fa-num">{signedEUR(sumBase - sumGoal)}</td>
            <td className="fa-num">{achieved(progress(sumBase, sumGoal).percent)}</td>
            <td className="fa-num">{formatEUR(sumPurchases)}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function VatQuarter({ orders, purchases, purchaseLines }: { orders: ResultsOrder[]; purchases: AnalysisPurchase[]; purchaseLines: AnalysisPurchaseLine[] }) {
  const now = currentQuarter();
  const [year, setYear] = useState(now.year);
  const [quarter, setQuarter] = useState(now.quarter);
  const totals = useMemo(() => quarterTotals(orders, purchases, purchaseLines, year, quarter), [orders, purchases, purchaseLines, year, quarter]);
  const row = (label: ReactNode, value: number, testId: string, strong = false) => (
    <tr className={strong ? "fa-total-row" : ""}><td>{label}</td><td data-testid={testId} className="fa-num fa-strong">{formatEUR(value)}</td></tr>
  );
  return (
    <section className="fa-block" data-testid="iva-trimestre">
      <div className="fa-block-head">
        <div>
          <h2 className="fa-block-title">IVA do trimestre</h2>
          <p className="fa-note">Estimativa. O valor oficial é o da declaração do contabilista.</p>
        </div>
        <div className="flex gap-3">
          <label className="fa-field">Ano
            <input data-testid="resultado-ano" type="number" value={year} onChange={(event) => setYear(Number(event.target.value) || year)} />
          </label>
          <label className="fa-field">Trimestre
            <select data-testid="resultado-trimestre" value={quarter} onChange={(event) => setQuarter(Number(event.target.value))}>
              {[1, 2, 3, 4].map((item) => <option key={item} value={item}>{item}.º trimestre</option>)}
            </select>
          </label>
        </div>
      </div>
      <table className="fa-table op-table-scale">
        <tbody>
          {row("Faturação (sem IVA)", totals.salesBase, "faturacao-base")}
          {row("Faturação (com IVA)", totals.salesTotal, "faturacao-total")}
          {row("Compras lançadas (sem IVA)", totals.purchaseBase, "compras-base")}
          {row("Compras lançadas (com IVA)", totals.purchaseTotal, "compras-total")}
          {row("IVA liquidado nas faturas", totals.salesVat, "iva-liquidado")}
          {row("IVA dedutível nas compras", totals.purchaseVat, "iva-dedutivel")}
          {row(<strong>IVA a pagar (estimativa)</strong>, totals.due, "iva-pagar", true)}
        </tbody>
      </table>
      <p data-testid="iva-formula" className="fa-note">
        IVA a pagar = IVA das vendas − IVA das compras. Entram as faturas emitidas e as compras lançadas (incluindo documentos que não movimentam stock); as guias de remessa não entram. As compras anuladas e as notas de crédito são descontadas.
      </p>
    </section>
  );
}

