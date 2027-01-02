"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiMetas, aCentavos, type CardView, type CardsResponse } from "@/lib/api.metas";
import { fechaCorta, mesNombre, plural, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { api } from "@/lib/api";
import { CompromisoEditor, PausaSheet, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { apiCuentas } from "@/lib/api.cuentas";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const mesCorto = (ym: string) => `${mesNombre(Number(ym.slice(5, 7)) - 1).slice(0, 3)} ${ym.slice(2, 4)}`;
const inicial = (c: CardView) => (c.account.bank || c.account.name).trim().charAt(0).toUpperCase();
const COLORES = ["#1AAB8A", "#5B4B9E", "#D9A520", "#2E6FD9", "#D9534F"];

export default function Tarjetas() {
  const q = useQuery(() => apiMetas.cards(), []);
  const [sel, setSel] = useState<string>("todas");
  const [alta, setAlta] = useState(false);
  const [pagar, setPagar] = useState<CardView | null>(null);
  const [ajustar, setAjustar] = useState<CardView | null>(null);
  const [ajustes, setAjustes] = useState<CardView | null>(null);
  const [toast, show] = useToast();
  const data = q.data;
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); };
  useEffect(() => { if (data && data.items.length === 1) setSel(data.items[0]!.account.id); }, [data]);
  const card = useMemo(() => data?.items.find((c) => c.account.id === sel) ?? null, [data, sel]);
  const proximo = useMemo(() => (data?.items ?? []).filter((c) => c.closed && c.closed.pending_cents > 0).sort((a, b) => (a.closed!.pay_date < b.closed!.pay_date ? -1 : 1))[0] ?? null, [data]);

  return (
    <div className="fade-up">
      <PageTitle extra={<button className="btn sm" onClick={() => setAlta(true)}>+ Agregar tarjeta</button>}>Tarjetas</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {q.loading && !data && <SkCard lines={4} />}
      {data && data.items.length === 0 && (
        <Empty icono="tarjetas" title="Sin tarjetas de crédito" example="Agrega tu tarjeta con su día de corte y de pago. LucaBot te dirá cuánto pagar cada mes, repartirá tus compras en cuotas y te avisará antes del vencimiento." action={<button className="btn sm" onClick={() => setAlta(true)}>Agregar mi tarjeta</button>} />
      )}
      {data && data.items.length > 0 && (
        <>
          <div className="mt-grid4" style={{ marginBottom: 10 }}>
            <div className="card"><div className="kpi mt-kpi"><small>Por pagar este mes</small><span style={{ color: data.total_por_pagar_cents ? "var(--warn-t)" : undefined }}>{soles(data.total_por_pagar_cents)}</span></div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Cuotas comprometidas</small>{soles(data.cuotas_mensuales_cents)} <small style={{ display: "inline", textTransform: "none", letterSpacing: 0 }}>/ mes</small></div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Próximo pago</small>{proximo ? <span style={{ fontSize: 15 }}>{proximo.account.name} · {fechaCorta(proximo.closed!.pay_date)}</span> : <span style={{ fontSize: 15, color: "var(--muted)" }}>nada pendiente</span>}</div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Con tarjeta este mes</small>{data.month.credit_pct} % <small style={{ display: "inline", textTransform: "none", letterSpacing: 0 }}>de {soles(data.month.expense_cents)}</small></div></div>
          </div>
          {data.items.length > 1 && (
            <div className="chips" style={{ marginBottom: 10 }}>
              <button aria-pressed={sel === "todas"} onClick={() => setSel("todas")}>Todas</button>
              {data.items.map((c, i) => <button key={c.account.id} aria-pressed={sel === c.account.id} onClick={() => setSel(c.account.id)}><Ini c={c} i={i} /> {c.account.name}</button>)}
            </div>
          )}
          {!card && <Todas data={data} onPick={setSel} />}
          {card && <Detalle c={card} month={data.month} onPagar={() => setPagar(card)} onAjustar={() => setAjustar(card)} onAjustes={() => setAjustes(card)} onCambio={(m) => { show(m); refresh(); }} />}
        </>
      )}
      <AltaSheet open={alta} onClose={() => setAlta(false)} onDone={(m) => { setAlta(false); show(m); refresh(); }} />
      <PagarSheet c={pagar} from={data?.pay_from ?? []} onClose={() => setPagar(null)} onDone={(m) => { setPagar(null); show(m); refresh(); }} />
      <AjustarDeudaSheet c={ajustar} onClose={() => setAjustar(null)} onDone={(m) => { setAjustar(null); show(m); refresh(); }} />
      <AjustesSheet c={ajustes} onClose={() => setAjustes(null)} onDone={(m) => { setAjustes(null); show(m); refresh(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function Ini({ c, i }: { c: CardView; i: number }) {
  return <span aria-hidden style={{ display: "inline-flex", width: 18, height: 18, borderRadius: 5, background: COLORES[i % COLORES.length], color: "#fff", fontSize: 11, fontWeight: 700, alignItems: "center", justifyContent: "center" }}>{inicial(c)}</span>;
}

function Todas({ data, onPick }: { data: CardsResponse; onPick: (id: string) => void }) {
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}>Todas tus tarjetas · ciclo actual</div>
      {data.items.map((c, i) => (
        <div className="row" key={c.account.id} style={{ cursor: "pointer" }} onClick={() => onPick(c.account.id)}>
          <span><Ini c={c} i={i} /> {c.account.name} <small className="muted">{c.cut_day ? `corte ${c.cut_day}` : ""}{c.pay_day ? ` · pago ${c.pay_day}` : ""}</small><br />
            <small className="muted">{c.closed && c.closed.pending_cents > 0 ? `a pagar ${soles(c.closed.pending_cents)} hasta el ${fechaCorta(c.closed.pay_date)}` : "nada pendiente del corte"}{c.installments.length ? ` · ${plural(c.installments.length, "compra")} en cuotas` : ""}</small>
          </span>
          <b className="tnum">{soles(c.debt_cents)} ›</b>
        </div>
      ))}
      {data.items.some((c) => c.by_person.length > 1) && data.items.map((c) => c.by_person.length > 1 ? <div key={`p-${c.account.id}`} style={{ fontSize: 11, color: "var(--muted)", padding: "2px 0 6px 24px" }}>{c.account.name} · ciclo actual: {c.by_person.map((p) => `${p.person === "yo" ? "🙋 tú" : `👤 ${p.person}`} ${soles(p.amount_cents).replace(`${sym()}\u00a0`, "")}`).join(" · ")}</div> : null)}
      <div className="row" style={{ border: 0, paddingTop: 8 }}><b>En tarjetas, por pagar este mes</b><b style={{ color: data.total_por_pagar_cents ? "var(--warn-t)" : undefined }}>{soles(data.total_por_pagar_cents)}</b></div>
      <div className="row" style={{ border: 0, padding: 0 }}><span>Cuotas ya comprometidas (todas)</span><b>{soles(data.cuotas_mensuales_cents)} al mes</b></div>
      {data.interes_estimado_cents > 0 && <div className="row" style={{ border: 0, padding: 0 }}><span>Interés estimado si no pagas el total</span><b style={{ color: "var(--bad)" }}>{soles(data.interes_estimado_cents)}</b></div>}
      <p className="hint">Una fila por tarjeta porque al banco le pagas una vez. Las adicionales son personas dentro de esa fila. Toca una para ver cuotas, mes a mes y pagar.</p>
    </div>
  );
}

/** Lo que se va a cobrar solo en esta tarjeta (suscripciones y otros compromisos): se ve, se edita y se pausa aquí, y también en Pagos fijos */
function CargosCard({ c, onDone }: { c: CardView; onDone: (m: string) => void }) {
  const todos = useQuery(() => apiMetas.compromisos(), []);
  const [editar, setEditar] = useState<{ t: EditTarget | null; period?: string } | null>(null);
  const [pausa, setPausa] = useState<EditTarget | null>(null);
  const [busy, setBusy] = useState("");
  const xs = c.charges ?? [];
  const de = (id: string) => todos.data?.items.find((k) => k.id === id);
  const pagos = [...new Set(xs.map((x) => x.pay_date))];
  const listo = (m: string) => { setEditar(null); setPausa(null); void todos.refetch(); onDone(m); };
  async function cobrado(x: (typeof xs)[number]) {
    setBusy(x.id);
    try { await api.payCommitment(x.id, x.due_date); listo(`Anotado: ${x.name} · ${soles(x.amount_cents)} en ${c.account.name}`); }
    catch (e) { onDone(e instanceof Error ? e.message : "No se pudo registrar"); } finally { setBusy(""); }
  }
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Cargos que vienen</span><b className="tnum">{soles(xs.reduce((s, x) => s + x.amount_cents, 0))}</b></div>
      {xs.map((x) => (
        <div className="row" key={`${x.id}-${x.due_date}`}>
          <span>{x.emoji} {x.name}<br /><small className="muted">se cobra el {fechaCorta(x.due_date)}{pagos.length > 1 && x.pay_date ? ` · lo pagas el ${fechaCorta(x.pay_date)}` : ""}</small></span>
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className="amt">{soles(x.amount_cents)}</span>
            <button className="btn sm ghost" title="Ya se cobró" aria-label={`${x.name}: ya se cobró`} disabled={busy === x.id} onClick={() => void cobrado(x)}>✓</button>
            <button className="btn sm ghost" title="Editar" aria-label={`Editar ${x.name}`} disabled={!de(x.id)} onClick={() => setEditar({ t: de(x.id)!, period: x.due_date })}><Icono n="editar" size={16} /></button>
            <button className="btn sm ghost" title="Pausar o terminar" aria-label={`Pausar ${x.name}`} disabled={!de(x.id)} onClick={() => setPausa(de(x.id)!)}><Icono n="pausar" size={16} /></button>
          </span>
        </div>
      ))}
      {xs.length === 0 && <p className="hint" style={{ margin: 0 }}>Aquí van tus membresías y suscripciones con esta tarjeta: el gimnasio, Netflix, Google One.</p>}
      <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setEditar({ t: null })}>+ Pago fijo con esta tarjeta</button>
      {c.line_alert && <p style={{ margin: "8px 0 0", padding: "8px 10px", borderRadius: 8, borderLeft: "3px solid var(--bad)", background: "var(--panel-2)", fontSize: 13 }}><Icono n="aviso" size={16} style={{ marginRight: 6 }} />Te quedan {soles(c.line_alert.available_cents)} de línea. El {fechaCorta(c.line_alert.due_date)} entra {c.line_alert.name} por {soles(c.line_alert.amount_cents)} y podría rechazarse.</p>}
      {xs.length > 0 && <p className="hint">{pagos.length === 1 && pagos[0] ? `Entran en tu pago del ${fechaCorta(pagos[0])}. ` : ""}No se restan de tu Libre: los pagas con la tarjeta. ✓ cuando ya te lo cobraron.</p>}
      <CompromisoEditor open={editar !== null} target={editar?.t ?? null} period={editar?.period} cuenta={c.account.id} onClose={() => setEditar(null)} onDone={listo} />
      <PausaSheet target={pausa} onClose={() => setPausa(null)} onDone={listo} />
    </div>
  );
}

function Detalle({ c, month, onPagar, onAjustar, onAjustes, onCambio }: { onCambio: (m: string) => void; c: CardView; month: CardsResponse["month"]; onPagar: () => void; onAjustar: () => void; onAjustes: () => void }) {
  const due = c.closed?.pending_cents ?? 0;
  const gastoMes = (c.current?.purchases_cents ?? 0);
  const enTarjeta = month.by_card[c.account.id] ?? 0;
  const salio = Math.max(0, month.expense_cents - month.credit_cents);
  const pctOf = (v: number) => (month.expense_cents > 0 ? Math.min(100, Math.round((v / month.expense_cents) * 100)) : 0);
  const [porPersona, setPorPersona] = useState(false);
  const personas = useMemo(() => { const set = new Set<string>(); for (const st of c.statements) for (const k of Object.keys(st.by_person)) if (k !== "yo") set.add(k); return [...set]; }, [c.statements]);
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl" style={{ margin: 0 }}><Icono n="tarjetas" size={16} style={{ marginRight: 6 }} />{c.account.name}{c.account.last4 ? ` · ${c.account.last4}` : ""}</span>{c.limit_cents ? <span className="chip c-line">línea {soles(c.limit_cents)}</span> : null}</div>
          <div className="mt-grid2">
            <div><small className="muted">Corte</small><br /><b>{c.current ? fechaCorta(c.current.cut) : c.cut_day ? `día ${c.cut_day}` : "—"}</b></div>
            <div><small className="muted">Pago</small><br /><b>{c.closed ? fechaCorta(c.closed.pay_date) : c.pay_day ? `día ${c.pay_day}` : "—"}</b></div>
            <div><small className="muted">Consumido del ciclo</small><br /><b>{soles(gastoMes)}</b></div>
            <div><small className="muted">Cuotas pendientes</small><br /><b>{c.installments.length ? `${c.installments.length} · ${soles(c.committed_monthly_cents)}/mes` : "ninguna"}</b></div>
          </div>
          {c.limit_cents ? (
            <>
              <div className="row" style={{ border: 0, padding: "10px 0 3px", fontSize: 12 }}><span>Deuda total</span><b>{soles(c.debt_cents)} de {soles(c.limit_cents)}</b></div>
              <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.min(100, Math.round((c.debt_cents / c.limit_cents) * 100))}%`, background: c.debt_cents / c.limit_cents > 0.7 ? "var(--bad)" : "var(--purple)" }} /></div>
              <p className="hint">Disponible en la línea: {soles(c.available_cents ?? 0)}. La deuda incluye el total de las compras en cuotas, aunque las pagues mes a mes.</p>
            </>
          ) : <p className="hint">Deuda total {soles(c.debt_cents)}. Agrega la línea de crédito al editar la cuenta para ver cuánto te queda.</p>}
          <div className="lbl" style={{ margin: "8px 0 2px" }}>Este mes</div>
          <div className="row" style={{ border: 0, padding: "3px 0" }}><span>Gastaste</span><b>{soles(month.expense_cents)}</b></div>
          <div className="bar" style={{ height: 10 }}><i style={{ width: `${month.expense_cents > 0 ? 100 : 0}%`, background: "var(--purple)" }} /></div>
          <div className="row" style={{ border: 0, padding: "3px 0" }}><span>Salió de tus cuentas</span><b>{soles(salio)}</b></div>
          <div className="bar" style={{ height: 10 }}><i style={{ width: `${pctOf(salio)}%` }} /></div>
          <div className="row" style={{ border: 0, padding: "3px 0" }}><span>En esta tarjeta{c.closed ? `, lo pagas el ${fechaCorta(c.current?.pay_date ?? c.closed.pay_date)}` : ""}</span><b>{soles(enTarjeta)}</b></div>
          <div className="bar" style={{ height: 10 }}><i style={{ width: `${pctOf(enTarjeta)}%`, background: "var(--warn)" }} /></div>
          {month.credit_cents > enTarjeta && <p className="hint" style={{ margin: "4px 0 0" }}>Con otras tarjetas: {soles(month.credit_cents - enTarjeta)}.</p>}
        </div>

        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl" style={{ margin: 0 }}>A pagar este mes{c.closed ? ` · vence ${fechaCorta(c.closed.pay_date)}` : ""}</span><b className="tnum" style={{ fontSize: 18 }}>{soles(due)}</b></div>
          {c.closed && (
            <>
              <div className="row"><span>Consumos del ciclo cerrado <small className="muted">(hasta el {fechaCorta(c.closed.cut)})</small></span><span className="amt">{soles(c.closed.purchases_cents)}</span></div>
              <div className="row"><span>Cuotas de este mes</span><span className="amt">{soles(c.closed.installments_cents)}</span></div>
              {c.closed.payments_cents > 0 && <div className="row"><span>Ya pagaste</span><span className="amt pos">−{soles(c.closed.payments_cents)}</span></div>}
              {c.closed.carried_cents > 0 && <div className="row"><span>Saldo que pasó del corte anterior</span><span className="amt">{soles(c.closed.carried_cents)}</span></div>}
              {c.closed.interest_cents > 0 && <div className="row"><span>Interés estimado (TEA {c.rates.tea_pct} %)</span><span className="amt" style={{ color: "var(--bad)" }}>{soles(c.closed.interest_cents)}</span></div>}
              {c.pay_in_days !== null && <p className="hint">{c.pay_in_days < 0 ? `Venció hace ${plural(-c.pay_in_days, "día")}: lo que no pagues genera intereses.` : c.pay_in_days === 0 ? "Vence hoy." : `Faltan ${plural(c.pay_in_days, "día")}. Pagar el total evita intereses.`}{due > 0 && c.closed.minimum_cents > 0 ? ` Mínimo ${soles(c.closed.minimum_cents)}.` : ""}</p>}
            </>
          )}
          <div className="mt-actions">
            <button className="btn sm" onClick={onPagar} disabled={due <= 0 && c.debt_cents <= 0}>Pagar</button>
            <button className="btn sm ghost" onClick={onAjustar}>Ajustar lo que debes</button>
          </div>
          <p className="hint" style={{ margin: "6px 0 0" }}>TEA {c.rates.tea_pct} % · mínimo {c.rates.min_pct} % de lo revolvente <button className="link" style={{ background: "none", border: 0, padding: 0, font: "inherit", cursor: "pointer" }} onClick={onAjustes}>cambiar</button></p>
          {c.last_reconciliation && <p className="hint">Último sincerado {fechaCorta(c.last_reconciliation.created_at)}: banco {soles(c.last_reconciliation.statement_cents)} · LucaBot {soles(c.last_reconciliation.computed_cents)} · ajuste {c.last_reconciliation.diff_cents >= 0 ? "+" : "−"}{soles(Math.abs(c.last_reconciliation.diff_cents))}.</p>}
        </div>

        <CargosCard c={c} onDone={onCambio} />
        {c.next_cycle && (c.next_cycle.partial || c.next_cycle.overdue) && (
          <div className="card" style={{ borderLeft: "4px solid var(--bad)" }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Lo que pasa al siguiente ciclo</div>
            <div className="row"><span>Saldo que no pagaste{c.next_cycle.overdue ? " (venció)" : ""}</span><b>{soles(c.next_cycle.carried_cents)}</b></div>
            <div className="row"><span>Interés de un mes · {c.next_cycle.monthly_rate_pct} % (TEA {c.rates.tea_pct} %)</span><b style={{ color: "var(--bad)" }}>+{soles(c.next_cycle.interest_cents)}</b></div>
            <div className="row" style={{ border: 0 }}><b>Será el {fechaCorta(c.next_cycle.pay_date)}</b><b className="tnum">{soles(c.next_cycle.total_cents)}</b></div>
            <p className="hint">Entra a tus Pagos fijos del mes como “Pago {c.account.name}” y el interés estimado se suma a tus Pasivos. Si pagas el resto antes del {fechaCorta(c.closed!.pay_date)}, no hay interés.</p>
            <button className="btn sm" onClick={onPagar}>Pagar el resto</button>
          </div>
        )}
        {(c.by_person.length > 1 || c.has_persons) && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 4 }}>Por persona · ciclo actual</div>
            {c.by_person.map((p) => <div className="row" key={p.person}><span>{p.person === "yo" ? "🙋 Tú" : `👤 ${p.person}`}</span><b>{soles(p.amount_cents)}</b></div>)}
            <div className="row" style={{ border: 0 }}><b>Total del ciclo</b><b>{soles(c.current?.purchases_cents ?? 0)}</b></div>
            <p className="hint">Lo de otras personas sale del consumo etiquetado (adicionales en Compartidos). Las cuotas no se parten: son tuyas.</p>
          </div>
        )}
        {c.installments.length > 0 && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 4 }}>Cuotas vigentes</div>
            {c.installments.map((i) => (
              <div className="row" key={i.transaction_id}>
                <span>{i.merchant}<br /><small className="muted">{soles(i.total_cents)} en {i.installments} cuotas · termina {mesCorto(i.last_cut.slice(0, 7))}</small></span>
                <span style={{ textAlign: "right" }}><span className="amt">{soles(i.cuota_cents)}/mes</span><br /><small className="muted">{i.paid_n}/{i.installments}</small></span>
              </div>
            ))}
            <p className="hint">Las cuotas salen solas de la compra registrada “en N cuotas” y entran a cada corte sin que las escribas.</p>
          </div>
        )}
      </div>

      <div style={{ display: "grid", gap: 10 }}>
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl" style={{ margin: 0 }}>Mes a mes · cuánto de cada mes ya está tomado</span>{personas.length > 0 && <label className="sw" style={{ fontSize: 12 }}><i className={porPersona ? "on" : ""} onClick={() => setPorPersona(!porPersona)} role="switch" aria-checked={porPersona} /> por persona</label>}</div>
          <div className="scrollx">
            <table className="mt-table">
              <thead><tr><th>Corte</th>{porPersona ? <><th>Tú</th>{personas.map((p) => <th key={p}>{p}</th>)}</> : <th>Consumos</th>}<th>Cuotas</th>{c.statements.some((s) => s.carried_cents > 0) && <th>Arrastre + int.</th>}<th>Total</th></tr></thead>
              <tbody>
                {c.statements.map((s) => (
                  <tr key={s.cut} className={c.closed && s.cut === c.closed.cut ? "actual" : ""}>
                    <td>{mesCorto(s.month)}{c.closed && s.cut === c.closed.cut ? <small className="muted"> · a pagar</small> : c.current && s.cut === c.current.cut ? <small className="muted"> · en curso</small> : ""}</td>
                    {porPersona ? <><td>{s.by_person.yo ? soles(s.by_person.yo) : "—"}</td>{personas.map((p) => <td key={p}>{s.by_person[p] ? soles(s.by_person[p]!) : "—"}</td>)}</>
                      : <td>{s.closed || (c.current && s.cut === c.current.cut) ? soles(s.purchases_cents) : <span className="muted">por venir</span>}</td>}
                    <td>{s.installments_cents ? soles(s.installments_cents) : "—"}</td>
                    {c.statements.some((x) => x.carried_cents > 0) && <td>{s.carried_cents ? soles(s.carried_cents + s.interest_cents) : "—"}</td>}
                    <td><b>{soles(s.total_cents)}</b>{!s.closed && s.installments_cents > 0 && (!c.current || s.cut !== c.current.cut) ? <small className="muted"> ya tomado</small> : ""}{s.closed && s.payments_cents >= s.total_cents && s.total_cents > 0 ? <small className="muted"> ✓</small> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">Los meses futuros ya tienen {soles(c.committed_monthly_cents)} de cada sueldo comprometidos en cuotas.</p>
        </div>
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Consumos del ciclo en curso{c.current ? ` · cierra ${fechaCorta(c.current.cut)}` : ""}</div>
          {c.cycle_txs.length === 0 ? <p className="hint" style={{ margin: 0 }}>Todavía no usas la tarjeta en este ciclo.</p> : c.cycle_txs.slice(0, 12).map((t) => (
            <div className="row" key={t.id}><span>{t.is_adjustment ? "🧾" : "💳"} {t.merchant}{t.installments ? <span className="chip c-pur" style={{ marginLeft: 6, fontSize: 10 }}>{t.installments} cuotas</span> : null}{t.person_tag ? <span className="chip c-line" style={{ marginLeft: 6, fontSize: 10 }}>{t.person_tag}</span> : null}<br /><small className="muted">{fechaCorta(t.occurred_at)}</small></span><span className="amt neg">−{soles(t.amount_cents)}</span></div>
          ))}
          <p className="hint">Ver todo en <Link href={`/transacciones`} className="link">Transacciones</Link>.</p>
        </div>
      </div>
    </div>
  );
}

function AltaSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const [bank, setBank] = useState("BBVA");
  const [name, setName] = useState("");
  const [linea, setLinea] = useState("");
  const [corte, setCorte] = useState("");
  const [pago, setPago] = useState("");
  const [last4, setLast4] = useState("");
  const [deuda, setDeuda] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setErr(null); setName(""); setLinea(""); setCorte(""); setPago(""); setLast4(""); setDeuda(""); } }, [open]);
  async function save() {
    const c = Number(corte), p = Number(pago);
    if (!(c >= 1 && c <= 31) || !(p >= 1 && p <= 31)) { setErr("Día de corte y de pago entre 1 y 31."); return; }
    const nombre = name.trim() || `Crédito ${bank}`;
    setBusy(true); setErr(null);
    try {
      await apiMetas.createCard({ name: nombre, bank, credit_limit_cents: aCentavos(linea), credit_cut_day: c, credit_pay_day: p, last4: last4.length === 4 ? last4 : null, opening_debt_cents: aCentavos(deuda) ?? 0 });
      onDone(`${nombre} agregada: corte el ${c}, pago el ${p}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Agregar tarjeta">
      <label className="lbl">Banco</label>
      <div className="chips" style={{ marginBottom: 10 }}>{["BBVA", "BCP", "Interbank", "Scotiabank", "Falabella", "Ripley", "Otro"].map((b) => <button key={b} aria-pressed={bank === b} onClick={() => setBank(b)}>{b}</button>)}</div>
      <label className="lbl">Nombre</label>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Crédito ${bank}`} maxLength={60} />
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Día de corte</label><input className="field" inputMode="numeric" value={corte} onChange={(e) => setCorte(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="28" /></div>
        <div><label className="lbl">Día de pago</label><input className="field" inputMode="numeric" value={pago} onChange={(e) => setPago(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="5" /></div>
      </div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Línea ({sym()})</label><input className="field" inputMode="decimal" value={linea} onChange={(e) => setLinea(e.target.value)} placeholder="8000" /></div>
        <div><label className="lbl">Últimos 4 dígitos</label><input className="field" inputMode="numeric" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="0931" /></div>
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Deuda actual ({sym()})</label>
      <input className="field" inputMode="decimal" value={deuda} onChange={(e) => setDeuda(e.target.value)} placeholder="0" />
      <p className="hint">Sin logos de bancos: la tarjeta se muestra con su inicial y un color. Si ya debes algo, ponlo aquí y luego usa “Ajustar lo que debes” cuando llegue el estado de cuenta.</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : "Agregar"}</button>
    </Sheet>
  );
}

function PagarSheet({ c, from, onClose, onDone }: { c: CardView | null; from: CardsResponse["pay_from"]; onClose: () => void; onDone: (m: string) => void }) {
  const due = c?.closed?.pending_cents ?? 0;
  const minimo = c?.closed?.minimum_cents ?? 0;
  const [modo, setModo] = useState<"total" | "minimo" | "otro">("total");
  const [monto, setMonto] = useState("");
  const [cuenta, setCuenta] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (c) { setModo("total"); setMonto(String((due > 0 ? due : c.debt_cents) / 100)); setCuenta((from.find((a) => /d[eé]bito|bcp|bbva|interbank|scotia/i.test(a.name)) ?? from[0])?.id ?? ""); setErr(null); } }, [c, due, from]);
  if (!c) return null;
  const rate = c.rates.monthly_rate;
  const proy = (pago: number) => { const carried = Math.max(0, due - pago); const interest = carried > 0 ? Math.ceil(carried * rate) : 0; return { carried, interest, total: carried + interest }; };
  const cents = modo === "total" ? (due > 0 ? due : c.debt_cents) : modo === "minimo" ? minimo : aCentavos(monto) ?? 0;
  const p = proy(cents);
  const pm = proy(minimo);
  const nextPay = c.next_cycle?.pay_date ?? null;
  async function pagar() {
    if (cents <= 0) { setErr("Monto mayor a 0."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await apiMetas.payCard(c!.account.id, cents, cuenta || undefined);
      onDone(r.full ? `Pago de ${soles(cents)} a ${c!.account.name} desde ${r.from.name}. Corte al día ✓` : `Pago parcial de ${soles(cents)} a ${c!.account.name}. Pasan ${soles(r.remaining_due_cents)} al siguiente ciclo${r.rollover ? ` (+${soles(r.rollover.interest_cents)} de interés estimado, ${soles(r.rollover.total_cents)}${r.next_pay_date ? ` el ${fechaCorta(r.next_pay_date)}` : ""})` : ""}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo registrar"); }
    finally { setBusy(false); }
  }
  const Opt = ({ k, title, value, text, bad }: { k: typeof modo; title: string; value: string; text: string; bad?: boolean }) => (
    <button type="button" className={`mt-opt ${modo === k ? "on" : ""}`} onClick={() => setModo(k)}>
      <div className="row" style={{ border: 0, padding: 0 }}><b>{modo === k ? "◉" : "○"} {title}</b><b>{value}</b></div>
      <small style={{ color: bad ? "var(--bad)" : "var(--muted)" }}>{text}</small>
    </button>
  );
  return (
    <Sheet open={!!c} onClose={onClose} title={`Pagar ${c.account.name}${c.closed ? ` · vence ${fechaCorta(c.closed.pay_date)}` : ""}`}>
      <div className="mt-sub">¿Cuánto pagas? · del corte: {soles(due)}{c.debt_cents > due ? ` · deuda total ${soles(c.debt_cents)}` : ""}</div>
      <Opt k="total" title={due > 0 ? "Total del corte" : "Toda la deuda"} value={soles(due > 0 ? due : c.debt_cents)} text={due > 0 ? "Sin intereses. Recomendado." : "No hay corte pendiente: adelantas lo que debes (cuotas y ciclo en curso)."} />
      {due > 0 && minimo > 0 && minimo < due && <Opt k="minimo" title="Mínimo" value={soles(minimo)} bad text={`El resto (${soles(pm.carried)}) pasa al siguiente ciclo con ${c.next_cycle?.monthly_rate_pct ?? Math.round(rate * 10000) / 100} % mensual: ≈ ${soles(pm.interest)} de interés${nextPay ? `, ${soles(pm.total)} el ${fechaCorta(nextPay)}` : ""}.`} />}
      <Opt k="otro" title="Otro monto" value={modo === "otro" && cents ? soles(cents) : `${sym()} ____`} bad text="Lo que no pagues genera interés sobre el saldo." />
      {modo === "otro" && <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="500" />}
      {modo === "otro" && cents > 0 && due > 0 && <p className="hint" style={{ color: p.carried > 0 ? "var(--warn-t)" : undefined }}>{p.carried > 0 ? `Pasan ${soles(p.carried)} al siguiente ciclo: ≈ ${soles(p.interest)} de interés, ${soles(p.total)}${nextPay ? ` el ${fechaCorta(nextPay)}` : ""}.` : "Cubre el corte completo ✓"}</p>}
      <label className="lbl" style={{ marginTop: 10 }}>Desde</label>
      <select className="field" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
        {from.map((a) => <option key={a.id} value={a.id}>{a.name} · {soles(a.balance_cents)}</option>)}
      </select>
      <p className="hint">Se registra como transferencia a la tarjeta. Si pagas menos del total, LucaBot te muestra el interés antes de confirmar, lo suma a tus Pasivos y deja el saldo como pago pendiente del mes. Interés estimado con TEA {c.rates.tea_pct} %; el real lo ajustas con “Ajustar lo que debes”.</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={pagar} disabled={busy || !from.length}>{busy ? "Registrando…" : `Registrar pago${cents > 0 ? ` · ${soles(cents)}` : ""}`}</button>
    </Sheet>
  );
}

function AjustesSheet({ c, onClose, onDone }: { c: CardView | null; onClose: () => void; onDone: (m: string) => void }) {
  const [tea, setTea] = useState("");
  const [min, setMin] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (c) { setTea(String(c.rates.tea_pct)); setMin(String(c.rates.min_pct)); setErr(null); } }, [c]);
  if (!c) return null;
  async function save() {
    const t = Number(tea), m = Number(min);
    if (!(t >= 0 && t <= 300) || !(m >= 0 && m <= 100)) { setErr("TEA entre 0 y 300 %, mínimo entre 0 y 100 %."); return; }
    setBusy(true); setErr(null);
    try { await apiMetas.cardSettings(c!.account.id, { tea_pct: t, min_pct: m }); onDone(`${c!.account.name}: TEA ${t} % y mínimo ${m} % guardados.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!c} onClose={onClose} title={`Tasas de ${c.account.name}`}>
      <p className="mt-sub">Están en tu contrato o en el estado de cuenta. Con ellas LucaBot estima el interés de lo que no pagues y el pago mínimo.</p>
      <div className="mt-grid2">
        <div><label className="lbl">TEA (%)</label><input className="field" inputMode="decimal" value={tea} onChange={(e) => setTea(e.target.value)} placeholder="45" /></div>
        <div><label className="lbl">Pago mínimo (% del revolvente)</label><input className="field" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="5" /></div>
      </div>
      <p className="hint">TEA {tea || 0} % ≈ {Math.round((Math.pow(1 + (Number(tea) || 0) / 100, 1 / 12) - 1) * 10000) / 100} % al mes. El mínimo suma las cuotas del mes completas más ese % del resto (piso {sym()} 50).</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
    </Sheet>
  );
}

/** Un solo camino para cuadrar la tarjeta: lo que debes hoy. La diferencia queda como ajuste, no como gasto. */
function AjustarDeudaSheet({ c, onClose, onDone }: { c: CardView | null; onClose: () => void; onDone: (m: string) => void }) {
  const [monto, setMonto] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (c) { setMonto(""); setErr(null); } }, [c]);
  if (!c) return null;
  const banco = aCentavos(monto); const diff = banco !== null ? banco - c.debt_cents : null;
  async function go() {
    if (banco === null || banco < 0) { setErr("Escribe lo que debes hoy según tu banco."); return; }
    setBusy(true); setErr(null);
    try { await apiCuentas.editarCuenta(c!.account.id, { balance_cents: -banco }); onDone(diff === 0 ? "Ya cuadraba: no hubo que ajustar nada." : `✅ ${c!.account.name}: debes ${soles(banco)}. La diferencia quedó como ajuste.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!c} onClose={onClose} title="Ajustar lo que debes">
      <p className="mt-sub">¿Cuánto debes en total hoy según la app de tu banco, con tus cuotas incluidas?</p>
      <label className="lbl">Deuda total ({sym()})</label>
      <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder={(c.debt_cents / 100).toFixed(2)} />
      <div className="card" style={{ marginTop: 10 }}>
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span>Según LucaBot</span><b>{soles(c.debt_cents)}</b></div>
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span>Diferencia</span><b>{diff === null ? "—" : diff === 0 ? "cuadra ✓" : `${diff > 0 ? "+" : "−"}${soles(Math.abs(diff))}`}</b></div>
      </div>
      <p className="hint">La diferencia queda en tu historial como ajuste. No es gasto ni ingreso, y luego puedes decir qué fue.</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={go} disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
    </Sheet>
  );
}
