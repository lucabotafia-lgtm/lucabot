"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { hoy } from "@/lib/api";
import { apiReportes, type Hormiga, type HormigaPeriod, type RepLine, type RepPeriod, type Resumen } from "@/lib/api.reportes";
import { capitalizar, mesNombre, num, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Bars, CAT_COLORS, Donut, type Bar } from "@/components/charts";
import { Empty, ErrorCard, PageTitle, SkCard, useIsPC } from "@/components/ui";

type Tab = "gastos" | "ingresos" | "transferencias" | "hormiga" | "medios" | "regla" | "semana";
const TABS: [Tab, string][] = [["gastos", "Gastos"], ["ingresos", "Ingresos"], ["transferencias", "Transferencias"], ["hormiga", "🐜 Hormiga"], ["medios", "Por dónde pagas"], ["regla", "50 / 30 / 20"], ["semana", "Día de la semana"]];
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
  const [tab, setTab] = useState<Tab>((TABS.find(([k]) => k === sp.get("t"))?.[0] as Tab) ?? "gastos");
  const ref = refDe(period, offset);
  const q = useQuery(() => apiReportes.resumen(period, ref, cuenta || undefined), [period, ref, cuenta]);
  const r = q.data;
  const label = period === "anio" ? ref : `${capitalizar(mesNombre(Number(ref.slice(5, 7)) - 1))} ${ref.slice(0, 4)}`;
  const csv = apiReportes.csvUrl(period, ref, tab === "ingresos" ? "ingreso" : tab === "transferencias" ? "transferencia" : tab === "gastos" || tab === "hormiga" || tab === "medios" || tab === "semana" ? "gasto" : "todo", cuenta || undefined);

  return (
    <div className="fade-up">
      <PageTitle extra={<a className="btn sm ghost" href={csv} download>⬇️ CSV {label}</a>}>Reportes</PageTitle>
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

      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {!r && !q.error && <div style={{ display: "grid", gap: 10 }}><SkCard lines={2} /><SkCard lines={6} tall /></div>}
      {r && tab === "gastos" && <Gastos r={r} pc={pc} />}
      {r && tab === "ingresos" && <Ingresos r={r} />}
      {r && tab === "transferencias" && <Transferencias r={r} />}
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
  if (!lines.length) return <Empty emoji="📭" title="Nada en este periodo" example="Cuando registres movimientos aquí aparecen agrupados mes a mes." />;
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

/* ---------- Gastos ---------- */

function Gastos({ r, pc }: { r: Resumen; pc: boolean }) {
  const g = r.gastos;
  const bars: Bar[] = g.range.months.map((m, i) => ({ label: mesCorto(m), value: g.totals_by_month[i] ?? 0 }));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card" style={{ padding: "10px 12px" }}>
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gastaste · {g.range.label}</span><b style={{ fontSize: 18 }}>{soles(g.total_cents)}</b></div>
        {g.top3.length ? (
          <div className={pc ? "rp-grid3" : "rp-grid3 rp-grid3-m"}>
            {g.top3.map((t, i) => (
              <div key={t.name} className="tile"><small>Top {i + 1}</small><b>{t.emoji} {t.name}</b><div className="row" style={{ border: 0, padding: "2px 0 0", fontSize: 12 }}><span className="muted">{t.pct} %</span><b>{soles(t.total_cents)}</b></div></div>
            ))}
          </div>
        ) : <small className="muted">Sin gastos en este periodo.</small>}
        {g.other_total_cents > 0 && <small className="muted">Además salieron {soles(g.other_total_cents)} que no son gasto (préstamo otorgado, deuda devuelta).</small>}
      </div>
      {g.range.months.length > 1 && g.total_cents > 0 && (
        <div className="card"><div className="lbl" style={{ marginBottom: 4 }}>Mes a mes</div><Bars bars={bars} h={150} legend={[{ color: "var(--teal)", text: "gasto del mes" }]} /></div>
      )}
      <TablaMeses months={g.range.months} lines={g.lines} totals={g.totals_by_month} total={g.total_cents} head="Categoría" totalLabel="Total gastado" />
      {g.other_lines.length > 0 && (
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Sale, no es gasto</div>
          {g.other_lines.map((l) => <div className="row" key={l.id}><span>{l.emoji} {l.name} <small className="muted">· {l.count} {l.count === 1 ? "vez" : "veces"}</small></span><span className="amt muted">{soles(l.total_cents)}</span></div>)}
        </div>
      )}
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

const HP: [HormigaPeriod, string][] = [["hoy", "Hoy"], ["7dias", "7 días"], ["mes", "Mes"], ["anio", "Año"]];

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
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">🐜 Hormiga · {h.label}</span><b style={{ fontSize: 18 }}>{soles(h.total_cents)}</b></div>
          {h.count === 0 ? <Empty emoji="🧹" title="Sin gastos hormiga" example={`Ningún gasto de ${soles(h.threshold_cents)} o menos en este periodo. Bien ahí.`} /> : (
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
  if (!m.items.length) return <Empty emoji="💳" title="Sin gastos en el periodo" example="Cuando registres gastos verás con qué medio pagaste cada uno." />;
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
  const bars: Bar[] = g.parts.map((p) => ({ label: p.name, value: p.real_pct, goal: p.goal_pct, color: col[p.key] }));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">50 / 30 / 20 · {r.gastos.range.label}</span><small className="muted">sobre {soles(g.income_cents)}{g.months > 1 ? ` (${g.months} meses)` : ""}</small></div>
      {g.parts.map((p) => (
        <div key={p.key} style={{ margin: "4px 0 8px" }}>
          <div className="row" style={{ border: 0, padding: "0 0 2px" }}><span>{p.name} <small className="muted">meta {p.goal_pct} %</small></span><b style={{ color: p.ok ? "var(--ok)" : "var(--bad)" }}>{p.real_pct} % <small className="muted" style={{ fontWeight: 400 }}>· {soles(p.amount_cents)}</small></b></div>
          <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.min(100, p.real_pct)}%`, background: col[p.key] }} /></div>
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
  if (!total) return <Empty emoji="📅" title="Sin gastos en el periodo" example="Con unas semanas de registro verás qué día de la semana gastas más." />;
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

