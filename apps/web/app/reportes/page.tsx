"use client";

import { ReglaBarra } from "@/components/ReglaBarra";
import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { hoy } from "@/lib/api";
import { apiReportes, type Anual, type Hormiga, type HormigaPeriod, type RepLine, type RepPeriod, type Resumen, type TipoLine } from "@/lib/api.reportes";
import { capitalizar, mesNombre, num, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Bars, CAT_COLORS, Donut, type Bar } from "@/components/charts";
import { Empty, ErrorCard, PageTitle, SkCard, useIsPC } from "@/components/ui";

type Tab = "tipos" | "dondeva" | "hormiga" | "anual" | "medios" | "regla" | "semana";
type Seg = "gastos" | "ingresos" | "transferencias";
const ANIO = String(hoy().getFullYear());
// Pestañas del Preview (Tipos y categorías · Dónde se te va · Hormiga · Tu <año>) más las que ya existían
const TABS: [Tab, string][] = [["tipos", "Tipos y categorías"], ["dondeva", "Dónde se te va"], ["hormiga", "Hormiga"], ["anual", `Tu ${ANIO}`], ["medios", "Por dónde pagas"], ["regla", "50 / 30 / 20"], ["semana", "Día de la semana"]];
const ALIAS: Record<string, Tab> = { gastos: "tipos", ingresos: "tipos", transferencias: "tipos" };
const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];
const mesCorto = (m: string) => MES_CORTO[Number(m.slice(5, 7)) - 1] ?? m;

export default function Page() {
  return <Suspense fallback={<SkCard lines={6} />}><Reportes /></Suspense>;
}

/** Referencia del periodo: mes 'YYYY-MM' o año 'YYYY', movida `offset` pasos desde hoy */
function refDe(period: RepPeriod, offset: number): string {
  const h = hoy();
  if (period === "anio") return String(h.getFullYear() + offset);
  const d = new Date(h.getFullYear(), h.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function Reportes() {
  const sp = useSearchParams();
  const pc = useIsPC();
  const [period, setPeriod] = useState<RepPeriod>(sp.get("p") === "anio" ? "anio" : "mes");
  const [offset, setOffset] = useState(0);
  const [cuenta, setCuenta] = useState("");
  const t0 = sp.get("t") ?? "";
  const [tab, setTab] = useState<Tab>((TABS.find(([k]) => k === t0)?.[0] as Tab) ?? ALIAS[t0] ?? "tipos");
  const [seg, setSeg] = useState<Seg>(t0 === "ingresos" || t0 === "transferencias" ? (t0 as Seg) : "gastos");
  const ref = refDe(period, offset);
  const q = useQuery(() => apiReportes.resumen(period, ref, cuenta || undefined), [period, ref, cuenta]);
  const r = q.data;
  const label = period === "anio" ? ref : `${capitalizar(mesNombre(Number(ref.slice(5, 7)) - 1))} ${ref.slice(0, 4)}`;
  const csv = apiReportes.csvUrl(period, ref, seg === "ingresos" && tab !== "anual" ? "ingreso" : seg === "transferencias" && tab === "tipos" ? "transferencia" : "todo", cuenta || undefined);
  const pdf = apiReportes.pdfUrl(period === "mes" ? ref : `${ref}-${String(hoy().getMonth() + 1).padStart(2, "0")}`, cuenta || undefined);
  const [exp, setExp] = useState(false);

  return (
    <div className="fade-up">
      <PageTitle extra={
        <span style={{ position: "relative" }}>
          <button className="btn sm ghost" onClick={() => setExp((v) => !v)} aria-expanded={exp}><Icono n="importar" size={16} style={{ marginRight: 6 }} />Exportar · PDF · CSV</button>
          {exp && (
            <span className="card rp-exp" onMouseLeave={() => setExp(false)}>
              <a className="btn sm block" href={pdf} download onClick={() => setExp(false)}><Icono n="pdf" size={16} style={{ marginRight: 6 }} />PDF del mes{period === "mes" ? ` · ${label}` : ""}</a>
              <a className="btn sm ghost block" href={csv} download onClick={() => setExp(false)} style={{ marginTop: 6 }}><Icono n="grafico" size={16} style={{ marginRight: 6 }} />CSV {label} (Excel)</a>
              <small className="muted" style={{ display: "block", marginTop: 6 }}>El PDF es el resumen mensual; para el listado de movimientos usa el PDF de Transacciones.</small>
            </span>
          )}
        </span>
      }>Reportes</PageTitle>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div className="seg" role="tablist" aria-label="Periodo">
          <button role="tab" aria-selected={period === "anio"} onClick={() => { setPeriod("anio"); setOffset(0); }}>Año</button>
          <button role="tab" aria-selected={period === "mes"} onClick={() => { setPeriod("mes"); setOffset(0); }}>Mes</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button className="btn ghost sm" aria-label="Periodo anterior" onClick={() => setOffset(offset - 1)} style={{ minWidth: 40, padding: "6px 10px" }}>‹</button>
          <span style={{ fontWeight: 600, fontSize: 13, minWidth: 110, textAlign: "center" }}>{label}</span>
          <button className="btn ghost sm" aria-label="Periodo siguiente" onClick={() => setOffset(offset + 1)} disabled={offset >= 0} style={{ minWidth: 40, padding: "6px 10px" }}>›</button>
        </div>
      </div>
      <div className="chips" role="group" aria-label="Medio de pago" style={{ marginBottom: 10 }}>
        <button aria-pressed={cuenta === ""} onClick={() => setCuenta("")}>Todos los medios</button>
        {r?.accounts.map((a) => <button key={a.id} aria-pressed={cuenta === a.id} onClick={() => setCuenta(a.id)}>{a.name}</button>)}
      </div>
      <div className="chips rp-tabs" role="tablist" aria-label="Sección" style={{ marginBottom: 12 }}>
        {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>{t}</button>)}
      </div>

      {(tab === "tipos" || tab === "dondeva") && (
        <div className="seg" role="tablist" aria-label="Gastos, ingresos o transferencias" style={{ marginBottom: 10 }}>
          <button role="tab" aria-selected={seg === "gastos"} onClick={() => setSeg("gastos")}>Gastos</button>
          <button role="tab" aria-selected={seg === "ingresos"} onClick={() => setSeg("ingresos")}>Ingresos</button>
          {tab === "tipos" && <button role="tab" aria-selected={seg === "transferencias"} onClick={() => setSeg("transferencias")}>Transferencias</button>}
        </div>
      )}
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {!r && !q.error && tab !== "anual" && tab !== "hormiga" && <div style={{ display: "grid", gap: 10 }}><SkCard lines={2} /><SkCard lines={6} tall /></div>}
      {r && tab === "tipos" && seg === "gastos" && <Tipos r={r} pc={pc} />}
      {r && tab === "tipos" && seg === "ingresos" && <Ingresos r={r} />}
      {r && tab === "tipos" && seg === "transferencias" && <Transferencias r={r} />}
      {r && tab === "dondeva" && seg !== "ingresos" && <DondeVa r={r} pc={pc} />}
      {r && tab === "dondeva" && seg === "ingresos" && <DondeLlega r={r} pc={pc} />}
      {tab === "anual" && <TuAnio year={period === "anio" ? ref : ref.slice(0, 4)} pc={pc} />}
      {tab === "hormiga" && <HormigaTab cuenta={cuenta} pc={pc} />}
      {r && tab === "medios" && <Medios r={r} />}
      {r && tab === "regla" && <Regla r={r} />}
      {r && tab === "semana" && <Semana r={r} />}
    </div>
  );
}

/* ---------- tabla mes a mes con % y barras ---------- */

function heat(v: number, avg: number, invert = false): string {
  if (!v || !avg) return "";
  const up = v > avg * 1.15, down = v < avg * 0.85;
  if (invert) return up ? "rp-heat-ok" : down ? "rp-heat-bad" : "";
  return up ? "rp-heat-bad" : down ? "rp-heat-ok" : "";
}

function TablaMeses({ months, lines, totals, total, head, totalLabel, invert = false, extra, color = "var(--teal)" }: {
  months: string[]; lines: RepLine[]; totals: number[]; total: number; head: string; totalLabel: string; invert?: boolean; extra?: React.ReactNode; color?: string;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const anual = months.length > 1;
  const max = Math.max(1, ...lines.map((l) => l.total_cents));
  if (!lines.length) return <Empty icono="bandeja" title="Nada en este periodo" example="Cuando registres movimientos aquí aparecen agrupados mes a mes." />;
  const Row = ({ l, sub = false }: { l: RepLine; sub?: boolean }) => (
    <tr className={sub ? "rp-sub" : ""} onClick={() => l.children?.length && setOpen((o) => ({ ...o, [l.id]: !o[l.id] }))} style={{ cursor: l.children?.length ? "pointer" : "default" }}>
      <td style={{ whiteSpace: "nowrap", paddingLeft: sub ? 22 : 8 }}>{!sub && l.children?.length ? <span className="muted" style={{ display: "inline-block", width: 12 }}>{open[l.id] ? "▾" : "▸"}</span> : null}{l.emoji} {l.name}</td>
      {anual && l.by_month.map((v, i) => <td key={i} className={`tnum ${heat(v, l.avg_cents, invert)}`} style={{ textAlign: "right" }}>{v ? num(v) : "—"}</td>)}
      <td className="tnum" style={{ textAlign: "right", fontWeight: 600 }}>{anual ? (l.total_cents ? num(l.avg_cents) : "—") : num(l.total_cents)}</td>
      {anual && <td className="tnum" style={{ textAlign: "right", fontWeight: 700 }}>{num(l.total_cents)}</td>}
      <td style={{ minWidth: 110 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div className="bar" style={{ flex: 1 }}><i style={{ width: `${Math.round((l.total_cents / max) * 100)}%`, background: sub ? "var(--purple)" : color }} /></div>
          <small className="tnum" style={{ width: 34, textAlign: "right" }}>{l.pct} %</small>
        </div>
      </td>
    </tr>
  );
  return (
    <div className="card" style={{ padding: "8px 0 4px" }}>
      <div className="scrollx">
        <table className="mt rp-table" style={{ width: "100%", fontSize: 12 }}>
          <thead><tr><th>{head}</th>{anual && months.map((m) => <th key={m} style={{ textAlign: "right" }}>{mesCorto(m)}</th>)}<th style={{ textAlign: "right" }}>{anual ? "Prom." : "Total"}</th>{anual && <th style={{ textAlign: "right" }}>Total</th>}<th>% del total</th></tr></thead>
          <tbody>
            {lines.map((l) => <FragmentRow key={l.id} l={l} open={!!open[l.id]} Row={Row} />)}
            <tr className="rp-total"><td>{totalLabel}</td>{anual && totals.map((t, i) => <td key={i} className="tnum" style={{ textAlign: "right" }}>{t ? num(t) : "—"}</td>)}<td className="tnum" style={{ textAlign: "right" }}>{anual ? num(Math.round(total / Math.max(1, totals.filter((t) => t > 0).length))) : num(total)}</td>{anual && <td className="tnum" style={{ textAlign: "right" }}>{num(total)}</td>}<td /></tr>
          </tbody>
        </table>
      </div>
      {extra}
      <p className="hint" style={{ padding: "0 12px" }}>{anual ? (invert ? "Verde: 15 % arriba de su promedio · roja: 15 % abajo. " : "Roja: 15 % arriba de su promedio · verde: 15 % abajo. ") : ""}Toca una categoría para abrir sus subcategorías. Se filtra con el medio de pago.</p>
    </div>
  );
}

function FragmentRow({ l, open, Row }: { l: RepLine; open: boolean; Row: (p: { l: RepLine; sub?: boolean }) => React.ReactElement }) {
  return (
    <>
      <Row l={l} />
      {open && l.children?.map((c) => <Row key={c.id} l={c} sub />)}
    </>
  );
}

/* ---------- Tipos y categorías (Obligatorios / Necesarios / Membresías / Discrecionales / Ahorro · % del ingreso · Ingreso real · Tasa de ahorro) ---------- */

function Tipos({ r, pc }: { r: Resumen; pc: boolean }) {
  const t = r.tipos; const g = r.gastos;
  const months = t.range.months; const anual = months.length > 1;
  const [open, setOpen] = useState<Record<string, boolean>>({ necesarios: true });
  const bars: Bar[] = months.map((m, i) => ({ label: mesCorto(m), value: t.expense_by_month[i] ?? 0 }));
  const hasIncome = t.income_total_cents > 0;
  const fmtCell = (v: number) => (v ? `${v < 0 ? "−" : ""}${num(v)}` : "—"); // el ahorro puede bajar
  const Row = ({ l, sub = false }: { l: TipoLine; sub?: boolean }) => (
    <tr className={sub ? "rp-sub" : "rp-group"} onClick={() => !sub && l.children?.length && setOpen((o) => ({ ...o, [l.key]: !o[l.key] }))} style={{ cursor: !sub && l.children?.length ? "pointer" : "default" }}>
      <td style={{ whiteSpace: "nowrap", paddingLeft: sub ? 24 : 8 }}>
        {!sub && <span style={{ color: "var(--teal-d)", fontWeight: 700, marginRight: 4 }}>{open[l.key] ? "▾" : "▸"}</span>}
        {!sub && <i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: l.color, marginRight: 5 }} />}
        {sub ? <>{l.emoji} {l.name}</> : <b>{l.name}</b>}
      </td>
      {anual && l.by_month.map((v, i) => <td key={i} className={`tnum ${l.key === "ahorro" ? "" : heat(v, l.avg_cents)}`} style={{ textAlign: "right" }}>{sub ? fmtCell(v) : <b>{fmtCell(v)}</b>}</td>)}
      <td className="tnum" style={{ textAlign: "right", fontWeight: sub ? 500 : 700 }}>{anual ? fmtCell(l.avg_cents) : fmtCell(l.total_cents)}</td>
      {anual && <td className="tnum" style={{ textAlign: "right", fontWeight: 700 }}>{fmtCell(l.total_cents)}</td>}
      <td className="tnum" style={{ textAlign: "right", color: sub ? "var(--muted)" : undefined }}>{hasIncome ? `${l.pct_income} %` : `${l.pct} %`}</td>
    </tr>
  );
  const rate = (v: number | null) => (v === null ? "—" : `${v} %`);
  const rateColor = (v: number | null) => (v === null ? "var(--muted)" : v >= 20 ? "var(--ok)" : "var(--bad)");
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card" style={{ padding: "10px 12px" }}>
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gastaste · {g.range.label}</span><b style={{ fontSize: 18 }}>{soles(g.total_cents)}{hasIncome ? <small className="muted" style={{ fontWeight: 500 }}> · {t.expense_pct_income} % del ingreso</small> : null}</b></div>
        {g.top3.length ? (
          <div className={pc ? "rp-grid3" : "rp-grid3 rp-grid3-m"}>
            {g.top3.map((x, i) => <div key={x.name} className="tile"><small>Top {i + 1}</small><b>{x.emoji} {x.name}</b><div className="row" style={{ border: 0, padding: "2px 0 0", fontSize: 12 }}><span className="muted">{x.pct} %</span><b>{soles(x.total_cents)}</b></div></div>)}
          </div>
        ) : <small className="muted">Sin gastos en este periodo.</small>}
        {g.other_total_cents > 0 && <small className="muted">Además salieron {soles(g.other_total_cents)} que no son gasto (préstamo otorgado, deuda devuelta).</small>}
      </div>
      {hasIncome && g.total_cents > 0 && (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Tu 50 / 30 / 20 real</span><small className="muted">sobre {soles(t.income_total_cents)}</small></div>
          {([["Necesidades", 50, ["obligatorios", "necesarios"]], ["Gustos", 30, ["membresias", "discrecionales"]], ["Ahorro", 20, ["ahorro"]]] as const).map(([n, m, ks]) => (
            <ReglaBarra key={n} titulo={n} meta={m} base={t.income_total_cents} minimo={n === "Ahorro"} partes={ks.map((k) => ({ key: k, cents: Math.max(0, t.groups.find((x) => x.key === k)?.total_cents ?? 0) }))} />
          ))}
          <p className="hint" style={{ marginBottom: 0 }}>Oscuro: lo fijo. Claro: lo variable. La raya es la meta.</p>
        </div>
      )}
      {anual && g.total_cents > 0 && <div className="card"><div className="lbl" style={{ marginBottom: 4 }}>Mes a mes</div><Bars bars={bars} h={150} legend={[{ color: "var(--teal)", text: "gasto del mes" }]} /></div>}
      {!g.lines.length ? <Empty icono="reportes" title={`Tu primer reporte llega el 1 de ${mesNombre((hoy().getMonth() + 1) % 12)}`} example="Los reportes comparan meses; con pocos días de datos todavía no hay patrón. Mientras tanto, Flujo de caja te dice cómo vas." /> : (
        <div className="card" style={{ padding: "8px 0 4px" }}>
          <div className="scrollx">
            <table className="mt rp-table" style={{ width: "100%", fontSize: 12 }}>
              <thead><tr><th>Tipo › categoría</th>{anual && months.map((m) => <th key={m} style={{ textAlign: "right" }}>{mesCorto(m)}</th>)}<th style={{ textAlign: "right" }}>{anual ? "Prom." : "Total"}</th>{anual && <th style={{ textAlign: "right" }}>Total</th>}<th style={{ textAlign: "right" }}>{hasIncome ? "% ing." : "% gasto"}</th></tr></thead>
              <tbody>
                {t.groups.map((grp) => <FragmentTipo key={grp.key} l={grp} open={!!open[grp.key]} Row={Row} />)}
                <tr className="rp-total"><td>Gasto total</td>{anual && t.expense_by_month.map((v, i) => <td key={i} className="tnum" style={{ textAlign: "right" }}>{fmtCell(v)}</td>)}<td className="tnum" style={{ textAlign: "right" }}>{anual ? num(Math.round(g.total_cents / Math.max(1, t.expense_by_month.filter((v) => v > 0).length))) : num(g.total_cents)}</td>{anual && <td className="tnum" style={{ textAlign: "right" }}>{num(g.total_cents)}</td>}<td className="tnum" style={{ textAlign: "right" }}>{hasIncome ? `${t.expense_pct_income} %` : "100 %"}</td></tr>
                <tr><td>Ingreso real</td>{anual && t.income_by_month.map((v, i) => <td key={i} className="tnum" style={{ textAlign: "right" }}>{fmtCell(v)}</td>)}<td className="tnum" style={{ textAlign: "right" }}>{anual ? fmtCell(t.income_avg_cents) : fmtCell(t.income_total_cents)}</td>{anual && <td className="tnum" style={{ textAlign: "right" }}>{fmtCell(t.income_total_cents)}</td>}<td /></tr>
                <tr><td>Tasa de ahorro</td>{anual && t.saving_rate_by_month.map((v, i) => <td key={i} className="tnum" style={{ textAlign: "right", fontWeight: 600, color: rateColor(v) }}>{rate(v)}</td>)}<td className="tnum" style={{ textAlign: "right", fontWeight: 700, color: rateColor(t.saving_rate_pct) }}>{rate(t.saving_rate_pct)}</td>{anual && <td />}<td /></tr>
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ padding: "0 12px" }}>Toca un tipo para abrir sus categorías. {anual ? "Roja: 15 % arriba de su promedio · verde: 15 % abajo. " : ""}{hasIncome ? "% ing. = sobre tu ingreso real. " : ""}Ahorro = lo que pasaste a tus cuentas para guardar menos lo que retiraste. Se filtra con el medio de pago.{t.sin_tipo_cents > 0 ? ` Sin naturaleza: ${soles(t.sin_tipo_cents)} (se cuentan como Necesarios; clasifícalas en Categorías).` : ""}</p>
        </div>
      )}
      {g.other_lines.length > 0 && (
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Sale, no es gasto</div>
          {g.other_lines.map((l) => <div className="row" key={l.id}><span>{l.emoji} {l.name} <small className="muted">· {l.count} {l.count === 1 ? "vez" : "veces"}</small></span><span className="amt muted">{soles(l.total_cents)}</span></div>)}
        </div>
      )}
    </div>
  );
}

function FragmentTipo({ l, open, Row }: { l: TipoLine; open: boolean; Row: (p: { l: TipoLine; sub?: boolean }) => React.ReactElement }) {
  return <><Row l={l} />{open && l.children?.map((c) => <Row key={c.id} l={c} sub />)}</>;
}

/* ---------- Dónde se te va · De dónde te llega ---------- */

function Ranking({ titulo, color, rows }: { titulo: string; color: string; rows: { name: string; amount_cents: number; count: number; per_time_cents: number; emoji?: string }[] }) {
  const mx = Math.max(1, ...rows.map((x) => x.amount_cents));
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}>{titulo}</div>
      {rows.length === 0 && <small className="muted">Nada por aquí todavía.</small>}
      {rows.map((x, i) => (
        <div key={x.name} style={{ padding: "5px 0", borderBottom: "1px solid var(--line)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><span><span className="muted">{i + 1}.</span> {x.emoji ? `${x.emoji} ` : ""}{x.name}</span><b>{soles(x.amount_cents)}</b></div>
          <div className="bar" style={{ height: 5, margin: "3px 0" }}><i style={{ width: `${Math.round((x.amount_cents / mx) * 100)}%`, background: color }} /></div>
          <small className="muted">{x.count} {x.count === 1 ? "vez" : "veces"} · {soles(x.per_time_cents)} por vez</small>
        </div>
      ))}
    </div>
  );
}

function DondeVa({ r, pc }: { r: Resumen; pc: boolean }) {
  const d = r.donde_va;
  if (!d.total_cents) return <Empty icono="brujula" title="Sin gastos en el periodo" example="Cuando registres gastos verás tus top categorías y top comercios, con cuántas veces y cuánto por vez." />;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: pc ? "1fr 1fr" : "1fr", alignItems: "start" }}>
        <Ranking titulo={`Top categorías · ${d.label}`} color="var(--purple)" rows={d.categories.slice(0, pc ? 7 : 5)} />
        <Ranking titulo={`Dónde más gastas · ${d.label}`} color="#D9A520" rows={d.merchants.slice(0, pc ? 7 : 5)} />
      </div>
      <div className="card" style={{ padding: "10px 12px", borderLeft: "4px solid var(--teal)" }}><b>Lo que esto te dice:</b> {d.insight}{d.merchants.length === 0 ? " Si registras el comercio (“12 en Tambo”), aquí aparece el ranking de dónde caen." : ""}</div>
    </div>
  );
}

function DondeLlega({ r, pc }: { r: Resumen; pc: boolean }) {
  const g = r.ingresos;
  const rows = [...g.lines, ...g.other_lines].map((l) => ({ name: l.name, emoji: l.emoji, amount_cents: l.total_cents, count: l.count, per_time_cents: Math.round(l.total_cents / Math.max(1, l.count)), other: g.other_lines.includes(l) }));
  const mx = Math.max(1, ...rows.map((x) => x.amount_cents));
  if (!rows.length) return <Empty icono="efectivo" title="Sin ingresos en el periodo" example="Registra tu sueldo y lo que te llega: aquí verás de dónde viene, cuántas veces y cuánto por vez." />;
  return (
    <div className="card" style={{ maxWidth: pc ? 620 : undefined }}>
      <div className="lbl" style={{ marginBottom: 4 }}>De dónde te llega · {g.range.label} · {soles(g.total_cents)}</div>
      {rows.map((x) => (
        <div className="row" key={x.name} style={{ border: 0, padding: "4px 0" }}>
          <span style={{ flex: 1 }}>{x.emoji} {x.name}<br /><small className="muted">{x.count} {x.count === 1 ? "vez" : "veces"} · {x.other ? "entró, no es ingreso" : `${soles(x.per_time_cents)} por vez`}</small></span>
          <div className="bar" style={{ width: pc ? 180 : 90, height: 14, margin: "0 8px" }}><i style={{ width: `${Math.round((x.amount_cents / mx) * 100)}%`, background: x.other ? "var(--line-2, #cbd5d1)" : "var(--ok)" }} /></div>
          <b style={{ minWidth: 56, textAlign: "right" }}>{soles(x.amount_cents)}</b>
        </div>
      ))}
      <p className="hint">Las transferencias no entran: no son ingreso ni gasto.</p>
    </div>
  );
}

/* ---------- Tu <año> ---------- */

function TuAnio({ year, pc }: { year: string; pc: boolean }) {
  const q = useQuery(() => apiReportes.anual(year), [year]);
  const [ocultar, setOcultar] = useState(false);
  const a = q.data;
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!a) return <SkCard lines={6} tall />;
  if (!a.ready) return <Empty icono="regalo" title={`Tu ${year} se arma con tus movimientos`} example="Con el primer mes registrado ya aparecen los 9 números del año y las tarjetas para compartir." />;
  const mask = (v: string) => (ocultar ? v.replace(/(S\/\.|US\$|\$|€|₲|Bs)\s?[\d,.]+/g, "$1 ••••") : v);
  const compartir = () => {
    const txt = [`Mi ${a.year} con LucaBot`, ...a.kpis.map((k) => `${k.title}: ${mask(k.value)} (${k.detail})`)].join("\n");
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, "_blank", "noopener");
  };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className={pc ? "rp-grid3" : "rp-grid2"}>
        {a.kpis.map((k) => <div key={k.key} className="card" style={{ margin: 0 }}><div className="kpi" style={{ fontSize: pc ? 18 : 14 }}><small className="muted" style={{ display: "block", fontSize: 11 }}>{k.title}</small>{mask(k.value)}</div><small className="muted">{k.detail}</small></div>)}
      </div>
      {a.cards.length > 0 && (
        <div className="card">
          <div className="lbl" style={{ marginBottom: 6 }}>Tarjetas para compartir</div>
          <div className={pc ? "rp-grid3" : "rp-grid2"}>
            {a.cards.map((c) => <div key={c.title} className="rp-share"><div style={{ fontSize: 20 }}>{c.emoji}</div><b style={{ fontSize: 13 }}>{mask(c.title)}</b><div style={{ fontSize: 11, opacity: 0.85 }}>{c.subtitle}</div><div style={{ fontSize: 10, opacity: 0.7, marginTop: 6 }}>LucaBot · {ocultar ? "sin montos" : "con montos"}</div></div>)}
          </div>
          <div className="rp-grid2" style={{ marginTop: 8 }}>
            <button className="btn sm" onClick={compartir}>Mandar por WhatsApp</button>
            <button className="btn sm ghost" onClick={() => setOcultar((v) => !v)}>{ocultar ? "Mostrar montos" : "Ocultar montos"}</button>
          </div>
        </div>
      )}
      <p className="hint">Ahorro = lo que pasaste a tus cuentas para guardar menos lo que retiraste. Patrimonio compara la primera y la última foto mensual del año. {a.months_with_data} {a.months_with_data === 1 ? "mes" : "meses"} con datos.</p>
    </div>
  );
}

/* ---------- Ingresos ---------- */

function Ingresos({ r }: { r: Resumen }) {
  const g = r.ingresos;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card" style={{ padding: "10px 12px" }}>
        <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">Ingreso real · {g.range.label}</span><b style={{ fontSize: 18, color: "var(--ok)" }}>+{soles(g.total_cents)}</b></div>
        {g.other_total_cents > 0 && <small className="muted">Además entraron {soles(g.other_total_cents)} que no son ingreso (préstamo recuperado, deuda contraída).</small>}
      </div>
      <TablaMeses months={g.range.months} lines={g.lines} totals={g.totals_by_month} total={g.total_cents} head="Ingreso" totalLabel="Ingreso real" invert color="var(--ok)"
        extra={g.other_lines.length ? (
          <div style={{ padding: "6px 12px 0" }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Entra, no es ingreso</div>
            {g.other_lines.map((l) => <div className="row" key={l.id}><span>{l.emoji} {l.name} <small className="muted">· {l.count} {l.count === 1 ? "vez" : "veces"}</small></span><span className="amt muted">{soles(l.total_cents)}</span></div>)}
          </div>
        ) : undefined} />
    </div>
  );
}

/* ---------- Transferencias ---------- */

function Transferencias({ r }: { r: Resumen }) {
  const g = r.transferencias;
  const ahorro = g.lines.find((l) => l.kind === "ahorro");
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card" style={{ padding: "10px 12px" }}>
        <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">Movido entre cuentas · {g.range.label}</span><b style={{ fontSize: 18 }}>{soles(g.total_cents)}</b></div>
        <small className="muted">{ahorro ? <>A ahorro y metas: <b style={{ color: "var(--purple)" }}>{soles(ahorro.total_cents)}</b>. Esa fila es tu ahorro real.</> : "Sin colores: aquí más o menos no es mejor ni peor. La fila que importa es “A ahorro y metas”."}</small>
      </div>
      <TablaMeses months={g.range.months} lines={g.lines} totals={g.totals_by_month} total={g.total_cents} head="Transferencia" totalLabel="Total movido" color="var(--purple)" />
    </div>
  );
}

/* ---------- Hormiga ---------- */

const HP: [HormigaPeriod, string][] = [["hoy", "Día"], ["7dias", "Semana"], ["mes", "Mes"], ["anio", "Año"]];

function HormigaTab({ cuenta, pc }: { cuenta: string; pc: boolean }) {
  const [hp, setHp] = useState<HormigaPeriod>("7dias");
  const q = useQuery(() => apiReportes.hormiga(hp, cuenta || undefined), [hp, cuenta]);
  const h = q.data;
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="chips" role="group" aria-label="Periodo de hormiga">{HP.map(([k, t]) => <button key={k} aria-pressed={hp === k} onClick={() => setHp(k)}>{t}</button>)}</div>
      {!h && <SkCard lines={5} />}
      {h && <HormigaCards h={h} pc={pc} />}
    </div>
  );
}

function HormigaCards({ h, pc }: { h: Hormiga; pc: boolean }) {
  const mx = Math.max(1, ...h.groups.map((g) => g.amount_cents));
  const bars: Bar[] = h.series.map((s) => ({ label: s.label, value: s.amount_cents, color: "var(--warn)" }));
  const titulo = h.period === "hoy" ? "A lo largo del día" : h.period === "7dias" ? "Día a día" : h.period === "mes" ? "Semana a semana" : "Mes a mes";
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: pc ? "1.3fr 1fr" : "1fr", alignItems: "start" }}>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl"><Icono n="hormiga" size={16} style={{ marginRight: 6 }} />Hormiga · {h.label}</span><b style={{ fontSize: 18 }}>{soles(h.total_cents)}</b></div>
          {h.count === 0 ? <Empty icono="limpiar" title="Sin gastos hormiga" example={`Ningún gasto de ${soles(h.threshold_cents)} o menos en este periodo. Bien ahí.`} /> : (
            <>
              <small className="muted" style={{ display: "block", marginBottom: 8 }}>{h.count} gastos de {soles(h.threshold_cents)} o menos que juntos son el <b>{h.pct_of_expense} %</b> de lo que gastaste.</small>
              {h.groups.map((g) => (
                <div className="row" key={g.name} style={{ border: 0, padding: "4px 0" }}>
                  <span style={{ flex: 1 }}>{g.emoji} {g.name}<br /><small className="muted">{g.count} {g.count === 1 ? "vez" : "veces"} · {soles(g.avg_cents)} por vez</small></span>
                  <div className="bar" style={{ width: pc ? 110 : 80, height: 12, margin: "0 8px" }}><i style={{ width: `${Math.round((g.amount_cents / mx) * 100)}%`, background: "var(--warn)" }} /></div>
                  <b style={{ minWidth: 56, textAlign: "right" }}>{soles(g.amount_cents)}</b>
                </div>
              ))}
            </>
          )}
        </div>
        {h.series.length > 1 && <div className="card"><div className="lbl" style={{ marginBottom: 4 }}>{titulo}</div><Bars bars={bars} h={130} /></div>}
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <div className="lbl">Si sigues así</div>
          <div className="row" style={{ border: 0, padding: 0 }}><span>Al mes ≈</span><b style={{ color: "var(--teal-d)" }}>{soles(h.monthly_estimate_cents)}</b></div>
          <p className="hint" style={{ margin: "4px 0 0" }}>{h.tip}</p>
        </div>
        {h.by_merchant.length > 0 && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 4 }}>Dónde caen</div>
            {h.by_merchant.map((m, i) => <div className="row" key={m.name}><span><span className="muted">{i + 1}.</span> {m.name} <small className="muted">· {m.count}</small></span><span className="amt neg">−{soles(m.amount_cents)}</span></div>)}
          </div>
        )}
        <div className="card"><div className="lbl">También te llega solo</div><small className="muted">Las hormigas del día van en el cierre de la noche y las de la semana en el cierre del domingo, por WhatsApp.</small></div>
      </div>
    </div>
  );
}

/* ---------- Por dónde pagas ---------- */

function Medios({ r }: { r: Resumen }) {
  const m = r.medios;
  const colorDe = (k: number) => CAT_COLORS[k % CAT_COLORS.length] ?? "var(--teal)";
  const parts = m.items.map((i, k) => ({ pct: i.pct, color: colorDe(k) }));
  if (!m.items.length) return <Empty icono="tarjetas" title="Sin gastos en el periodo" example="Cuando registres gastos verás con qué medio pagaste cada uno." />;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Por dónde pagas · {r.gastos.range.label}</span><b>{soles(m.total_cents)}</b></div>
      <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <Donut parts={parts} size={120} center={`${m.credit_pct} % TC`} />
        <div style={{ flex: 1, minWidth: 200 }}>
          {m.items.map((i, k) => (
            <div className="row" key={i.account_id ?? "sin"}>
              <span><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: colorDe(k), marginRight: 6 }} />{i.name} <small className="muted">· {i.count} {i.count === 1 ? "pago" : "pagos"}</small></span>
              <span className="amt">{soles(i.amount_cents)} · {i.pct} %</span>
            </div>
          ))}
        </div>
      </div>
      <p className="hint">{m.tip}</p>
    </div>
  );
}

/* ---------- 50 / 30 / 20 ---------- */

function Regla({ r }: { r: Resumen }) {
  const g = r.regla;
  const col: Record<"necesidad" | "gusto" | "ahorro", string> = { necesidad: "var(--purple)", gusto: "var(--warn)", ahorro: "var(--teal)" };
  const bars: Bar[] = g.parts.map((p) => ({ label: p.name, value: Math.max(0, p.real_pct), goal: p.goal_pct, color: col[p.key] }));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">50 / 30 / 20 · {r.gastos.range.label}</span><small className="muted">sobre {soles(g.income_cents)}{g.months > 1 ? ` (${g.months} meses)` : ""}</small></div>
      {g.parts.map((p) => (
        <div key={p.key} style={{ margin: "4px 0 8px" }}>
          <div className="row" style={{ border: 0, padding: "0 0 2px" }}><span>{p.name} <small className="muted">meta {p.goal_pct} %</small></span><b style={{ color: p.ok ? "var(--ok)" : "var(--bad)" }}>{p.real_pct} % <small className="muted" style={{ fontWeight: 400 }}>· {soles(p.amount_cents)}</small></b></div>
          <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.max(0, Math.min(100, p.real_pct))}%`, background: col[p.key] }} /></div>
        </div>
      ))}
      <Bars bars={bars} h={130} fmt={(v) => `${v}`} unit="%" goalLabel="meta" />
      {g.unclassified_cents > 0 && <small className="muted">Sin naturaleza (por clasificar): {soles(g.unclassified_cents)}. Clasifícalos para que entren.</small>}
      <p className="hint">{g.tip}</p>
    </div>
  );
}

/* ---------- Patrón por día de la semana ---------- */

function Semana({ r }: { r: Resumen }) {
  const s = r.semana;
  const bars: Bar[] = s.items.map((i) => ({ label: i.label, value: i.avg_cents, color: i.dow === s.max_dow ? "var(--bad)" : i.dow === s.min_dow ? "var(--ok)" : "var(--teal)" }));
  const total = s.items.reduce((a, i) => a + i.amount_cents, 0);
  if (!total) return <Empty icono="calendario" title="Sin gastos en el periodo" example="Con unas semanas de registro verás qué día de la semana gastas más." />;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Promedio por día de la semana · {r.gastos.range.label}</span><b>{soles(total)}</b></div>
      <Bars bars={bars} h={160} legend={[{ color: "var(--bad)", text: "día más caro" }, { color: "var(--ok)", text: "día más tranquilo" }]} />
      <div className="scrollx" style={{ marginTop: 6 }}>
        <table className="mt" style={{ width: "100%", fontSize: 12 }}>
          <thead><tr><th>Día</th><th style={{ textAlign: "right" }}>Promedio</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "right" }}>Gastos</th></tr></thead>
          <tbody>{s.items.map((i) => <tr key={i.dow}><td>{i.label}</td><td className="tnum" style={{ textAlign: "right" }}>{i.days ? soles(i.avg_cents) : "—"}</td><td className="tnum" style={{ textAlign: "right" }}>{num(i.amount_cents)}</td><td className="tnum" style={{ textAlign: "right" }}>{i.count}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="hint">{s.tip} <Link href="/flujo?p=7dias" className="link">Ver la semana en Flujo ›</Link></p>
    </div>
  );
}

