"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import { apiMetas, aCentavos, type LoanInput, type LoanPayment, type LoanView, type LoansReduction } from "@/lib/api.metas";
import { fechaCorta, plural, soles } from "@/lib/format";
import { CAT_COLORS } from "@/components/charts";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

type Tab = "me_deben" | "debo";
type View = "personas" | Tab;

export default function Prestamos() {
  const [view, setView] = useState<View>("personas");
  const tab: Tab = view === "debo" ? "debo" : "me_deben";
  const [persona, setPersona] = useState<string>("");
  const [verSaldados, setVerSaldados] = useState(false);
  const q = useQuery(() => apiMetas.loans({ estado: verSaldados ? undefined : "activo" }), [verSaldados]);
  const red = useQuery(() => apiMetas.loansReduction(), []);
  const [nuevo, setNuevo] = useState(false);
  const [ficha, setFicha] = useState<LoanView | null>(null);
  const [toast, show] = useToast();
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); void red.refetch(); };
  const data = q.data;

  const personas = useMemo(() => data?.summary.people ?? [], [data]);
  const items = useMemo(() => (data?.items ?? []).filter((l) => l.direction === tab && (!persona || l.person.toLowerCase() === persona.toLowerCase())), [data, tab, persona]);
  const total = tab === "me_deben" ? data?.summary.me_deben_cents ?? 0 : data?.summary.debo_cents ?? 0;
  // próxima cuota: la fecha más cercana entre cuotas de préstamos en cuotas y fechas pactadas
  const proxima = useMemo(() => (data?.items ?? []).filter((l) => l.status === "activo").map((l) => ({ l, d: l.next_installment_due ?? l.due_date })).filter((x): x is { l: LoanView; d: string } => !!x.d).sort((a, b) => (a.d < b.d ? -1 : 1))[0] ?? null, [data]);
  const porPersona = useMemo(() => {
    const map = new Map<string, { person: string; prestaste: number; te_presto: number; devuelto: number; pagado: number; saldo_me_deben: number; saldo_debo: number; tarjeta: string | null; loans: LoanView[] }>();
    for (const l of data?.items ?? []) {
      const k = l.person.toLowerCase();
      const p = map.get(k) ?? { person: l.person, prestaste: 0, te_presto: 0, devuelto: 0, pagado: 0, saldo_me_deben: 0, saldo_debo: 0, tarjeta: null, loans: [] };
      if (l.direction === "me_deben") { p.prestaste += l.amount_cents; p.devuelto += l.paid_cents; if (l.status === "activo") p.saldo_me_deben += l.balance_cents; } else { p.te_presto += l.amount_cents; p.pagado += l.paid_cents; if (l.status === "activo") p.saldo_debo += l.balance_cents; }
      if (l.space_loan_id && l.status === "activo") p.tarjeta = `${soles(l.balance_cents)} · me devuelve`;
      p.loans.push(l); map.set(k, p);
    }
    return [...map.values()].sort((a, b) => (b.saldo_me_deben + b.saldo_debo) - (a.saldo_me_deben + a.saldo_debo));
  }, [data]);

  return (
    <div className="fade-up">
      <PageTitle extra={<button className="btn sm" onClick={() => setNuevo(true)}>+ Nuevo</button>}>Préstamos</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {q.loading && !data && <SkCard lines={4} />}
      {data && (
        <>
          <div className="mt-grid4" style={{ marginBottom: 10 }}>
            <div className="card"><div className="kpi mt-kpi"><small>Me deben</small><span style={{ color: data.summary.me_deben_cents ? "var(--ok)" : undefined }}>{soles(data.summary.me_deben_cents)}</span></div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Debo</small><span style={{ color: data.summary.debo_cents ? "var(--bad)" : undefined }}>{soles(data.summary.debo_cents)}</span></div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Próxima cuota</small>{proxima ? <span style={{ fontSize: 15 }}>{proxima.l.person} · {fechaCorta(proxima.d)}</span> : <span style={{ fontSize: 15, color: "var(--muted)" }}>ninguna</span>}</div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Libre de deuda</small>{red.data ? (red.data.free_year ?? <span style={{ fontSize: 15, color: "var(--muted)" }}>sin fecha</span>) : "…"}</div></div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div className="seg" role="tablist">
              {(["personas", "debo", "me_deben"] as View[]).map((t) => <button key={t} role="tab" aria-selected={view === t} onClick={() => { setView(t); if (t === "personas") setPersona(""); }}>{t === "personas" ? <><Icono n="compartidos" size={16} style={{ marginRight: 6 }} />Por persona</> : t === "debo" ? <><Icono n="subir" size={16} style={{ marginRight: 6 }} />Debo</> : <><Icono n="bandeja" size={16} style={{ marginRight: 6 }} />Me deben</>}</button>)}
            </div>
            <label className="sw" style={{ fontSize: 12 }}><i className={verSaldados ? "on" : ""} onClick={() => setVerSaldados(!verSaldados)} role="switch" aria-checked={verSaldados} /> ver saldados</label>
          </div>
          {view === "personas" && (
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
              {porPersona.length === 0 ? <Empty icono="prestamos" title="Sin préstamos todavía" example="Anota lo que prestas o te prestan: “le presté 200 a Carlos”, “María me prestó 150”. Aquí verás a cada persona con su saldo." action={<button className="btn sm" onClick={() => setNuevo(true)}>Registrar</button>} /> : (
                <div className="card">
                  <div className="scrollx">
                    <table className="mt-table">
                      <thead><tr><th>Persona</th><th>Le prestaste / te prestó</th><th>Devuelto / pagado</th><th>Saldo</th><th>Con tu tarjeta</th></tr></thead>
                      <tbody>
                        {porPersona.map((p) => (
                          <tr key={p.person} style={{ cursor: "pointer" }} onClick={() => { if (p.loans.length === 1) setFicha(p.loans[0]!); else { setPersona(p.person); setView(p.saldo_debo > p.saldo_me_deben ? "debo" : "me_deben"); } }}>
                            <td><Icono n="persona" size={16} style={{ marginRight: 6 }} />{p.person}</td>
                            <td>{p.prestaste ? soles(p.prestaste) : ""}{p.prestaste && p.te_presto ? " / " : ""}{p.te_presto ? `te prestó ${soles(p.te_presto)}` : ""}{!p.prestaste && !p.te_presto ? "—" : ""}</td>
                            <td>{p.devuelto || p.pagado ? soles(p.devuelto + p.pagado) : "—"}</td>
                            <td>{p.saldo_me_deben > 0 ? <b style={{ color: "var(--ok)" }}>te debe {soles(p.saldo_me_deben)}</b> : p.saldo_debo > 0 ? <b style={{ color: "var(--bad)" }}>debes {soles(p.saldo_debo)}</b> : "al día ✓"}</td>
                            <td>{p.tarjeta ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="hint">Toca a una persona para ver su ficha e historial. Las tarjetas de crédito están en Tarjetas; “con tu tarjeta” son las adicionales de Compartidos que te devuelven.</p>
                </div>
              )}
              <Reduccion r={red.data ?? null} loading={red.loading} />
            </div>
          )}
          {view !== "personas" && personas.length > 0 && (
            <div className="chips" style={{ marginBottom: 10 }}>
              <button aria-pressed={!persona} onClick={() => setPersona("")}>Todas las personas</button>
              {personas.map((p) => <button key={p.person} aria-pressed={persona.toLowerCase() === p.person.toLowerCase()} onClick={() => setPersona(p.person)}><Icono n="persona" size={16} style={{ marginRight: 6 }} />{p.person}{p.me_deben_cents ? ` · +${soles(p.me_deben_cents)}` : ""}{p.debo_cents ? ` · −${soles(p.debo_cents)}` : ""}</button>)}
            </div>
          )}
          {view !== "personas" && (items.length === 0 ? (
            tab === "me_deben"
              ? <Empty icono="prestamos" title={persona ? `${persona} no te debe nada` : "Nadie te debe plata"} example="Cuando prestes, anótalo aquí o dile a LucaBot “le presté 200 a Carlos”. Sale de tu cuenta sin contar como gasto y te avisamos la fecha de devolución." action={<button className="btn sm" onClick={() => setNuevo(true)}>Registrar un préstamo</button>} />
              : <Empty icono="subir" title={persona ? `No le debes a ${persona}` : "No debes a nadie"} example="Si alguien te presta, anótalo: entra a tu cuenta sin contar como ingreso y cada pago que hagas se descuenta. Dile a LucaBot “María me prestó 150”." action={<button className="btn sm" onClick={() => setNuevo(true)}>Registrar una deuda</button>} />
          ) : (
            <div className="card">
              <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{tab === "me_deben" ? "Te deben" : "Debes"} · {plural(items.filter((l) => l.status === "activo").length, "préstamo")}</span><b className="tnum">{soles(persona ? items.reduce((s, l) => s + (l.status === "activo" ? l.balance_cents : 0), 0) : total)}</b></div>
              {items.map((l) => (
                <div className="row" key={l.id} style={{ cursor: "pointer" }} onClick={() => setFicha(l)}>
                  <span><Icono n="persona" size={16} style={{ marginRight: 6 }} />{l.person}{l.status === "saldado" ? " ✓" : ""}{l.space_name ? <span className="chip" style={{ marginLeft: 6, fontSize: 11 }}>{l.space_emoji ?? "👥"} {l.space_name}</span> : null}<br />
                    <small className="muted">{tab === "me_deben" ? "le prestaste" : "te prestó"} {soles(l.amount_cents)} el {fechaCorta(l.loan_date)}{l.paid_cents ? ` · ${tab === "me_deben" ? "devolvió" : "pagaste"} ${soles(l.paid_cents)}` : ""}{l.installment_cents ? ` · ${l.paid_installments}/${l.installments} cuotas de ${soles(l.installment_cents)}` : l.installments ? ` · ${l.installments} cuotas` : ""}</small>
                    {l.status === "activo" && l.next_installment_due && <><br /><small style={{ color: l.next_installment_due < new Date().toISOString().slice(0, 10) ? "var(--bad)" : "var(--muted)" }}>próxima cuota {fechaCorta(l.next_installment_due)}{l.ends ? ` · termina ${fechaCorta(l.ends)}` : ""}</small></>}
                    {l.due_date && l.status === "activo" && !l.next_installment_due && <><br /><small style={{ color: l.overdue ? "var(--bad)" : "var(--muted)" }}>{l.overdue ? `venció el ${fechaCorta(l.due_date)}` : l.days_to_due === 0 ? "vence hoy" : `vence el ${fechaCorta(l.due_date)} (${plural(l.days_to_due!, "día")})`}</small></>}
                  </span>
                  <span style={{ textAlign: "right" }}>
                    <span className={`amt ${l.status === "saldado" ? "muted" : tab === "me_deben" ? "pos" : "neg"}`}>{l.status === "saldado" ? "saldado" : soles(l.balance_cents)}</span>
                    {l.status === "activo" && (l.paid_cents > 0 || l.installment_cents) && <div className="bar" style={{ width: 80, marginTop: 4, marginLeft: "auto" }}><i style={{ width: `${l.pct}%`, background: "var(--purple)" }} /></div>}
                  </span>
                </div>
              ))}
              <p className="hint">Toca a una persona para ver su ficha, registrar un pago o copiar un recordatorio. Los préstamos no cuentan como gasto ni como ingreso real.</p>
            </div>
          ))}
          {view === "debo" && <div style={{ marginTop: 10 }}><Reduccion r={red.data ?? null} loading={red.loading} /></div>}
        </>
      )}
      <NuevoSheet open={nuevo} tab={tab} onClose={() => setNuevo(false)} onDone={(m) => { setNuevo(false); show(m); refresh(); }} />
      <FichaSheet loan={ficha} onClose={() => setFicha(null)} onChanged={(m) => { show(m); refresh(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function NuevoSheet({ open, tab, onClose, onDone }: { open: boolean; tab: Tab; onClose: () => void; onDone: (m: string) => void }) {
  const [dir, setDir] = useState<Tab>(tab);
  const [person, setPerson] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState("");
  const [vence, setVence] = useState("");
  const [cuotas, setCuotas] = useState("");
  const [nota, setNota] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setDir(tab); setPerson(""); setMonto(""); setFecha(""); setVence(""); setCuotas(""); setNota(""); setErr(null); } }, [open, tab]);
  async function save() {
    const c = aCentavos(monto);
    if (!person.trim()) { setErr("¿A quién?"); return; }
    if (!c || c <= 0) { setErr("El monto debe ser mayor a 0."); return; }
    const b: LoanInput = { person: person.trim(), direction: dir, amount_cents: c, loan_date: fecha || undefined, due_date: vence || null, installments: cuotas ? Number(cuotas) : null, note: nota || null };
    setBusy(true); setErr(null);
    try { await apiMetas.createLoan(b); onDone(dir === "me_deben" ? `Anotado: le prestaste ${soles(c)} a ${b.person}. Salió de tu cuenta sin contar como gasto.` : `Anotado: ${b.person} te prestó ${soles(c)}. Entró a tu cuenta sin contar como ingreso.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Nuevo préstamo">
      <div className="seg" role="radiogroup" style={{ width: "100%", marginBottom: 10 }}>
        <button aria-pressed={dir === "me_deben"} onClick={() => setDir("me_deben")}><Icono n="bandeja" size={16} style={{ marginRight: 6 }} />Yo presté</button>
        <button aria-pressed={dir === "debo"} onClick={() => setDir("debo")}><Icono n="subir" size={16} style={{ marginRight: 6 }} />Me prestaron</button>
      </div>
      <label className="lbl">{dir === "me_deben" ? "¿A quién?" : "¿Quién te prestó?"}</label>
      <input className="field" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Carlos" maxLength={60} />
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Monto ({sym()})</label><input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="200" /></div>
        <div><label className="lbl">Fecha</label><input className="field" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
      </div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">{dir === "me_deben" ? "Me devuelve el" : "Lo pago el"}</label><input className="field" type="date" value={vence} onChange={(e) => setVence(e.target.value)} /></div>
        <div><label className="lbl">Cuotas (opcional)</label><input className="field" inputMode="numeric" value={cuotas} onChange={(e) => setCuotas(e.target.value.replace(/\D/g, ""))} placeholder="1" /></div>
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Nota</label>
      <input className="field" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Para su matrícula" maxLength={200} />
      <p className="hint">{dir === "me_deben" ? "Se registra como “Préstamo otorgado” desde tu cuenta principal: baja tu disponible, no tu presupuesto. Cuando te devuelvan entra como “Préstamo recuperado”, que no es ingreso real." : "Entra como “Deuda contraída” (no suma a tu ingreso). Cada pago que hagas sale como “Deuda devuelta”, que no cuenta como gasto."}</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
    </Sheet>
  );
}

function FichaSheet({ loan, onClose, onChanged }: { loan: LoanView | null; onClose: () => void; onChanged: (m: string) => void }) {
  const [detalle, setDetalle] = useState<(LoanView & { payments: LoanPayment[] }) | null>(null);
  const [monto, setMonto] = useState("");
  const [copia, setCopia] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setDetalle(null); setCopia(null); setErr(null);
    if (loan) { setMonto(String(loan.balance_cents / 100)); apiMetas.loan(loan.id).then(setDetalle).catch(() => undefined); }
  }, [loan]);
  if (!loan) return null;
  const l = detalle ?? { ...loan, payments: [] as LoanPayment[] };
  const yo = l.direction === "me_deben";
  async function pagar() {
    const c = aCentavos(monto);
    if (!c || c <= 0) { setErr("Monto mayor a 0."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await apiMetas.payLoan(l.id, c);
      onChanged(r.loan.status === "saldado" ? `${l.person}: préstamo saldado 🎉` : `${yo ? `${l.person} te devolvió` : `Le pagaste a ${l.person}`} ${soles(c)}. ${yo ? "Te debe" : "Debes"} ${soles(r.loan.balance_cents)}.`);
      const d = await apiMetas.loan(l.id); setDetalle(d); setMonto(String(d.balance_cents / 100));
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  }
  async function saldar() {
    setBusy(true);
    try { await apiMetas.settleLoan(l.id); onChanged(`${l.person}: marcado como saldado (sin registrar más movimientos).`); onClose(); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  }
  async function recordar() {
    try {
      const r = await apiMetas.reminder(l.id);
      setCopia(r.text);
      try { await navigator.clipboard.writeText(r.text); onChanged("Texto copiado. Pégalo en WhatsApp: LucaBot no le escribe a nadie."); } catch { /* sin portapapeles: queda visible para copiar */ }
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
  }
  return (
    <Sheet open={!!loan} onClose={onClose} title={`👤 ${l.person}`}>
      <div className="card">
        <div className="mt-grid2">
          <div><small className="muted">{yo ? "Le prestaste" : "Te prestó"}</small><br /><b>{soles(l.amount_cents)}</b></div>
          <div><small className="muted">{yo ? "Te devolvió" : "Le pagaste"}</small><br /><b>{soles(l.paid_cents)}</b></div>
          <div><small className="muted">{yo ? "Te debe hoy" : "Le debes hoy"}</small><br /><b style={{ color: l.status === "saldado" ? "var(--muted)" : yo ? "var(--ok)" : "var(--bad)" }}>{l.status === "saldado" ? "saldado ✓" : soles(l.balance_cents)}</b></div>
          <div><small className="muted">{yo ? "Vence" : "Lo pagas"}</small><br /><b style={{ color: l.overdue ? "var(--bad)" : undefined }}>{l.due_date ? fechaCorta(l.due_date) : "sin fecha"}</b></div>
        </div>
        {l.note && <p className="hint"><Icono n="registro" size={16} style={{ marginRight: 6 }} />{l.note}</p>}
      </div>
      <div className="lbl" style={{ margin: "10px 0 4px" }}>Historial</div>
      <div className="card">
        <div className="row"><span>{fechaCorta(l.loan_date)} · {yo ? "le prestaste" : "te prestó"}</span><span className={`amt ${yo ? "neg" : "pos"}`}>{yo ? "−" : "+"}{soles(l.amount_cents)}</span></div>
        {l.payments.map((p) => <div className="row" key={p.id}><span>{fechaCorta(p.paid_at)} · {yo ? "te devolvió" : "le pagaste"}{p.note ? ` · ${p.note}` : ""}</span><span className={`amt ${yo ? "pos" : "neg"}`}>{yo ? "+" : "−"}{soles(p.amount_cents)}</span></div>)}
        {!detalle && <p className="hint">Cargando pagos…</p>}
      </div>
      {l.status === "activo" && (
        <>
          <label className="lbl" style={{ marginTop: 10 }}>{yo ? `Me devolvió (${sym()})` : `Le pagué (${sym()})`}</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
            <button className="btn" onClick={pagar} disabled={busy} style={{ whiteSpace: "nowrap" }}>Registrar</button>
          </div>
          <p className="hint">{yo ? "Entra a tu cuenta como “Préstamo recuperado”: no cuenta como ingreso real." : "Sale de tu cuenta como “Cuotas y deudas”."}</p>
          <div className="mt-actions">
            {yo && <button className="btn sm ghost" onClick={recordar}><Icono n="chat" size={16} style={{ marginRight: 6 }} />Recordar</button>}
            <button className="btn sm ghost" onClick={saldar} disabled={busy}><Icono n="hecho" size={16} style={{ marginRight: 6 }} />Marcar saldado</button>
          </div>
        </>
      )}
      {copia && <div style={{ marginTop: 10 }}><div className="lbl" style={{ marginBottom: 4 }}>Texto para WhatsApp</div><div className="mt-copy">{copia}</div></div>}
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
    </Sheet>
  );
}

/** Reducción de deudas · 12 meses atrás y proyección, por persona (A.10.6) */
function Reduccion({ r, loading }: { r: LoansReduction | null; loading: boolean }) {
  if (!r) return loading ? <SkCard lines={4} tall /> : null;
  const real = r.months.filter((m) => !m.forecast);
  const fc = r.months.filter((m) => m.forecast);
  if (real.every((m) => m.debo_cents === 0) && fc.length === 0) return (
    <div className="card"><div className="lbl" style={{ marginBottom: 4 }}>Reducción de deudas · 12 meses</div><p className="hint" style={{ margin: 0 }}>No debes nada en los últimos 12 meses. Cuando registres una deuda, aquí verás cómo baja mes a mes y cuándo quedas libre.</p></div>
  );
  const W = 360, H = 200, x0 = 44, x1 = W - 10, yTop = 14, yBot = H - 24;
  const all = r.months;
  const max = Math.max(1, ...all.map((m) => m.debo_cents)) * 1.05;
  const px = (i: number) => x0 + (i / Math.max(1, all.length - 1)) * (x1 - x0);
  const py = (c: number) => yBot - (c / max) * (yBot - yTop);
  const persons = r.persons.slice(0, 4);
  const otros = r.persons.slice(4);
  const serie = (get: (m: LoansReduction["months"][number]) => number, from: number, to: number) => all.slice(from, to + 1).map((m, i) => `${px(from + i)},${py(get(m))}`).join(" ");
  const fmtK = (v: number) => (v >= 100000 ? `${Math.round(v / 100000 * 10) / 10}k` : String(Math.round(v / 100)));
  const iToday = real.length - 1;
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}>Reducción de deudas · 12 meses</div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="cal-svg" style={{ display: "block", maxWidth: 520 }} role="img" aria-label="Cómo baja lo que debes mes a mes">
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={x0} x2={x1} y1={py(max / 1.05 * f)} y2={py(max / 1.05 * f)} stroke="var(--line)" /><text x={2} y={py(max / 1.05 * f) + 3}>{fmtK(max / 1.05 * f)}</text></g>)}
        {persons.map((p, k) => <polyline key={p} fill="none" stroke={CAT_COLORS[k % CAT_COLORS.length]} strokeWidth={2} points={serie((m) => m.by_person[p] ?? 0, 0, iToday)} />)}
        {otros.length > 0 && <polyline fill="none" stroke="#A0AEC0" strokeWidth={2} points={serie((m) => otros.reduce((s, p) => s + (m.by_person[p] ?? 0), 0), 0, iToday)} />}
        <polyline fill="none" stroke="var(--purple)" strokeWidth={3} points={serie((m) => m.debo_cents, 0, iToday)} />
        {fc.length > 0 && <polyline fill="none" stroke="var(--purple)" strokeWidth={2} strokeDasharray="5 4" points={serie((m) => m.debo_cents, iToday, all.length - 1)} />}
        <circle cx={px(iToday)} cy={py(real[iToday]!.debo_cents)} r={5} fill="var(--purple)" />
        {all.map((m, i) => (i % Math.ceil(all.length / 8) === 0 || i === iToday) ? <text key={m.month} x={px(i)} y={H - 8} textAnchor="middle" style={i === iToday ? { fill: "var(--purple)", fontWeight: 700 } : undefined}>{m.label}</text> : null)}
      </svg>
      <div className="mt-legend" style={{ flexWrap: "wrap", gap: 8 }}>
        <span><i style={{ display: "inline-block", width: 10, height: 3, background: "var(--purple)", verticalAlign: "middle" }} /> Total que debes · ┄ a tu ritmo</span>
        {persons.map((p, k) => <span key={p}><i style={{ display: "inline-block", width: 10, height: 3, background: CAT_COLORS[k % CAT_COLORS.length], verticalAlign: "middle" }} /> {p}</span>)}
        {otros.length > 0 && <span><i style={{ display: "inline-block", width: 10, height: 3, background: "#A0AEC0", verticalAlign: "middle" }} /> otros</span>}
      </div>
      <p className="mt-sub" style={{ marginTop: 6 }}>{r.free_date ? `Libre de deuda ${r.free_year === "hoy" ? "hoy" : `en ${fechaCorta(r.free_date)}`}` : "Sin fecha de cierre todavía"}{r.monthly_reduction_cents > 0 ? ` · bajas ≈ ${soles(r.monthly_reduction_cents)} al mes` : ""}.</p>
    </div>
  );
}
