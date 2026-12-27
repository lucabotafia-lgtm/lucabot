"use client";

import { useEffect, useMemo, useState } from "react";
import { apiMetas, aCentavos, type LoanInput, type LoanPayment, type LoanView } from "@/lib/api.metas";
import { fechaCorta, plural, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

type Tab = "me_deben" | "debo";

export default function Prestamos() {
  const [tab, setTab] = useState<Tab>("me_deben");
  const [persona, setPersona] = useState<string>("");
  const [verSaldados, setVerSaldados] = useState(false);
  const q = useQuery(() => apiMetas.loans({ estado: verSaldados ? undefined : "activo" }), [verSaldados]);
  const [nuevo, setNuevo] = useState(false);
  const [ficha, setFicha] = useState<LoanView | null>(null);
  const [toast, show] = useToast();
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); };
  const data = q.data;

  const personas = useMemo(() => data?.summary.people ?? [], [data]);
  const items = useMemo(() => (data?.items ?? []).filter((l) => l.direction === tab && (!persona || l.person.toLowerCase() === persona.toLowerCase())), [data, tab, persona]);
  const total = tab === "me_deben" ? data?.summary.me_deben_cents ?? 0 : data?.summary.debo_cents ?? 0;
  const proxima = useMemo(() => (data?.items ?? []).filter((l) => l.status === "activo" && l.due_date).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1))[0] ?? null, [data]);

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
            <div className="card"><div className="kpi mt-kpi"><small>Próxima fecha</small>{proxima ? <span style={{ fontSize: 15 }}>{proxima.person} · {fechaCorta(proxima.due_date!)}</span> : <span style={{ fontSize: 15, color: "var(--muted)" }}>ninguna</span>}</div></div>
            <div className="card"><div className="kpi mt-kpi"><small>Personas</small>{personas.length}</div></div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div className="seg" role="tablist">
              {(["me_deben", "debo"] as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "me_deben" ? "📥 Me deben" : "📤 Debo"}</button>)}
            </div>
            <label className="sw" style={{ fontSize: 12 }}><i className={verSaldados ? "on" : ""} onClick={() => setVerSaldados(!verSaldados)} role="switch" aria-checked={verSaldados} /> ver saldados</label>
          </div>
          {personas.length > 0 && (
            <div className="chips" style={{ marginBottom: 10 }}>
              <button aria-pressed={!persona} onClick={() => setPersona("")}>Todas las personas</button>
              {personas.map((p) => <button key={p.person} aria-pressed={persona.toLowerCase() === p.person.toLowerCase()} onClick={() => setPersona(p.person)}>👤 {p.person}{p.me_deben_cents ? ` · +${soles(p.me_deben_cents)}` : ""}{p.debo_cents ? ` · −${soles(p.debo_cents)}` : ""}</button>)}
            </div>
          )}
          {items.length === 0 ? (
            tab === "me_deben"
              ? <Empty emoji="🤝" title={persona ? `${persona} no te debe nada` : "Nadie te debe plata"} example="Cuando prestes, anótalo aquí o dile a LucaBot “le presté 200 a Carlos”. Sale de tu cuenta sin contar como gasto y te avisamos la fecha de devolución." action={<button className="btn sm" onClick={() => setNuevo(true)}>Registrar un préstamo</button>} />
              : <Empty emoji="📤" title={persona ? `No le debes a ${persona}` : "No debes a nadie"} example="Si alguien te presta, anótalo: entra a tu cuenta sin contar como ingreso y cada pago que hagas se descuenta. Dile a LucaBot “María me prestó 150”." action={<button className="btn sm" onClick={() => setNuevo(true)}>Registrar una deuda</button>} />
          ) : (
            <div className="card">
              <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{tab === "me_deben" ? "Te deben" : "Debes"} · {plural(items.filter((l) => l.status === "activo").length, "préstamo")}</span><b className="tnum">{soles(persona ? items.reduce((s, l) => s + (l.status === "activo" ? l.balance_cents : 0), 0) : total)}</b></div>
              {items.map((l) => (
                <div className="row" key={l.id} style={{ cursor: "pointer" }} onClick={() => setFicha(l)}>
                  <span>👤 {l.person}{l.status === "saldado" ? " ✓" : ""}{l.space_name ? <span className="chip" style={{ marginLeft: 6, fontSize: 11 }}>{l.space_emoji ?? "👥"} {l.space_name}</span> : null}<br />
                    <small className="muted">{tab === "me_deben" ? "le prestaste" : "te prestó"} {soles(l.amount_cents)} el {fechaCorta(l.loan_date)}{l.paid_cents ? ` · ${tab === "me_deben" ? "devolvió" : "pagaste"} ${soles(l.paid_cents)}` : ""}{l.installments ? ` · ${l.installments} cuotas` : ""}</small>
                    {l.due_date && l.status === "activo" && <><br /><small style={{ color: l.overdue ? "var(--bad)" : "var(--muted)" }}>{l.overdue ? `venció el ${fechaCorta(l.due_date)}` : l.days_to_due === 0 ? "vence hoy" : `vence el ${fechaCorta(l.due_date)} (${plural(l.days_to_due!, "día")})`}</small></>}
                  </span>
                  <span style={{ textAlign: "right" }}>
                    <span className={`amt ${l.status === "saldado" ? "muted" : tab === "me_deben" ? "pos" : "neg"}`}>{l.status === "saldado" ? "saldado" : soles(l.balance_cents)}</span>
                    {l.status === "activo" && l.paid_cents > 0 && <div className="bar" style={{ width: 80, marginTop: 4, marginLeft: "auto" }}><i style={{ width: `${l.pct}%`, background: "var(--purple)" }} /></div>}
                  </span>
                </div>
              ))}
              <p className="hint">Toca a una persona para ver su ficha, registrar un pago o copiar un recordatorio. Los préstamos no cuentan como gasto ni como ingreso real.</p>
            </div>
          )}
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
        <button aria-pressed={dir === "me_deben"} onClick={() => setDir("me_deben")}>📥 Yo presté</button>
        <button aria-pressed={dir === "debo"} onClick={() => setDir("debo")}>📤 Me prestaron</button>
      </div>
      <label className="lbl">{dir === "me_deben" ? "¿A quién?" : "¿Quién te prestó?"}</label>
      <input className="field" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Carlos" maxLength={60} />
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Monto (S/.)</label><input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="200" /></div>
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
        {l.note && <p className="hint">📝 {l.note}</p>}
      </div>
      <div className="lbl" style={{ margin: "10px 0 4px" }}>Historial</div>
      <div className="card">
        <div className="row"><span>{fechaCorta(l.loan_date)} · {yo ? "le prestaste" : "te prestó"}</span><span className={`amt ${yo ? "neg" : "pos"}`}>{yo ? "−" : "+"}{soles(l.amount_cents)}</span></div>
        {l.payments.map((p) => <div className="row" key={p.id}><span>{fechaCorta(p.paid_at)} · {yo ? "te devolvió" : "le pagaste"}{p.note ? ` · ${p.note}` : ""}</span><span className={`amt ${yo ? "pos" : "neg"}`}>{yo ? "+" : "−"}{soles(p.amount_cents)}</span></div>)}
        {!detalle && <p className="hint">Cargando pagos…</p>}
      </div>
      {l.status === "activo" && (
        <>
          <label className="lbl" style={{ marginTop: 10 }}>{yo ? "Me devolvió (S/.)" : "Le pagué (S/.)"}</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
            <button className="btn" onClick={pagar} disabled={busy} style={{ whiteSpace: "nowrap" }}>Registrar</button>
          </div>
          <p className="hint">{yo ? "Entra a tu cuenta como “Préstamo recuperado”: no cuenta como ingreso real." : "Sale de tu cuenta como “Cuotas y deudas”."}</p>
          <div className="mt-actions">
            {yo && <button className="btn sm ghost" onClick={recordar}>💬 Recordar</button>}
            <button className="btn sm ghost" onClick={saldar} disabled={busy}>✅ Marcar saldado</button>
          </div>
        </>
      )}
      {copia && <div style={{ marginTop: 10 }}><div className="lbl" style={{ marginBottom: 4 }}>Texto para WhatsApp</div><div className="mt-copy">{copia}</div></div>}
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
    </Sheet>
  );
}
