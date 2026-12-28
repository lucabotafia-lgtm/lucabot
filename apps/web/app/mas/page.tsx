"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, IS_DEMO } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Account, Commitment } from "@/lib/types";
import { apiMetas, type Compromiso } from "@/lib/api.metas";
import { CompromisoEditor, PausaSheet, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { useQuery } from "@/components/useQuery";
import { useTheme, type Theme } from "@/components/Theme";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";
import { MODULES } from "@/lib/modules";
import { apiNotif, isModuleOn } from "@/lib/api.notificaciones";

const WA_NUMBER = (process.env.NEXT_PUBLIC_WA_NUMBER ?? "").replace(/[^\d]/g, "");

// Solo lo que de verdad falta (etapa 4): lo construido ya no se lista. Si un módulo con ese nombre aparece en MODULES, la fila se oculta sola.
const PRONTO: [string, string, string][] = [
  ["📈", "Inversiones", "Fondos, depósitos y acciones dentro de tu patrimonio, con rendimiento mes a mes."],
  ["📧", "Conecta tu correo", "LucaBot lee las notificaciones de tu banco y anota los consumos solo."],
  ["📲", "App nativa", "LucaBot en la tienda de tu celular, con avisos en la pantalla de bloqueo."],
];

export default function Mas() {
  const [tab, setTab] = useState<"compromisos" | "cuentas" | "metas" | "config">("compromisos");
  const [modulesOff, setModulesOff] = useState<string[]>([]);
  useEffect(() => { apiNotif.config().then((c) => setModulesOff(c.settings.modules_off ?? [])).catch(() => undefined); }, []);
  const visibles = MODULES.filter((m) => isModuleOn(modulesOff, m.key));
  useEffect(() => {
    const h = (window.location.hash.replace("#", "") || "compromisos") as typeof tab;
    if (h === "cuentas") { window.location.replace("/billetera"); return; }
    if (h === "metas") { window.location.replace("/metas"); return; } // la pestaña vieja vive ahora en /metas (módulo metas) // la pestaña vieja vive ahora en /cuentas (módulo cuentas)
    if (["compromisos", "config"].includes(h)) setTab(h);
  }, []);
  const go = (t: typeof tab) => { setTab(t); history.replaceState(null, "", `#${t}`); };

  return (
    <div className="fade-up">
      <PageTitle>Más</PageTitle>
      <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
        {([["compromisos", "📅 Compromisos"], ["config", "⚙️ Configuración"]] as const).map(([k, t]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{t}</button>
        ))}
        <Link href="/calendario" className="chip c-line" style={{ minHeight: 36, padding: "7px 13px", fontWeight: 500, fontSize: 13 }}>📅 Calendario ›</Link>
        <Link href="/billetera" className="chip c-line" style={{ minHeight: 36, padding: "7px 13px", fontWeight: 500, fontSize: 13 }}>👛 Mi billetera ›</Link>
        <Link href="/metas" className="chip c-line" style={{ minHeight: 36, padding: "7px 13px", fontWeight: 500, fontSize: 13 }}>🏁 Metas ›</Link>
        <Link href="/presupuestos" className="chip c-line" style={{ minHeight: 36, padding: "7px 13px", fontWeight: 500, fontSize: 13 }}>🎯 Presupuestos ›</Link>
      </div>

      {tab === "compromisos" && <Compromisos />}
      {tab === "config" && <Config />}

      {visibles.length > 0 && (
        <section style={{ marginTop: 18 }}>
          <div className="lbl" style={{ marginBottom: 8 }}>Todo LucaBot</div>
          <div className="card menu" style={{ padding: "4px 12px" }}>
            {visibles.map((m) => (
              <Link key={m.key} href={m.href} className="row" style={{ textDecoration: "none", color: "inherit", minHeight: 48 }}>
                <span><span aria-hidden style={{ marginRight: 8 }}>{m.icon}</span><b style={{ fontWeight: 600 }}>{m.label}</b>{m.description && <><br /><small className="muted">{m.description}</small></>}</span>
                <span className="muted" style={{ whiteSpace: "nowrap" }}>{m.badge ? m.badge() : null}{m.plan && m.plan !== "free" ? <span className="chip c-pur" style={{ marginLeft: 6 }}>{m.plan === "pro" ? "Pro" : "Ultra"}</span> : null} ›</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {PRONTO.filter(([, t]) => !MODULES.some((m) => t.toLowerCase().includes((m.label.toLowerCase().split(" ")[0] ?? m.label.toLowerCase())))).length > 0 && <section style={{ marginTop: 18 }}>
        <div className="lbl" style={{ marginBottom: 8 }}>Pronto en LucaBot</div>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}>
          {PRONTO.filter(([, t]) => !MODULES.some((m) => t.toLowerCase().includes((m.label.toLowerCase().split(" ")[0] ?? m.label.toLowerCase())))).map(([i, t, d]) => (
            <div key={t} className="card" style={{ opacity: 0.72, padding: "10px 12px" }} aria-disabled>
              <div className="row" style={{ border: 0, padding: 0 }}><b>{i} {t}</b><span className="chip c-pur">pronto</span></div>
              <small className="muted">{d}</small>
            </div>
          ))}
        </div>
      </section>}
    </div>
  );
}

function Compromisos() {
  const { data, loading, error, refetch, setData } = useQuery(() => api.commitments(), []);
  const todos = useQuery(() => apiMetas.compromisos(), []);
  const [sel, setSel] = useState<Commitment | null>(null);
  const [editar, setEditar] = useState<{ t: EditTarget | null; period?: string } | "nuevo" | null>(null);
  const [pausa, setPausa] = useState<EditTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const refreshAll = () => { apiMetas.invalidate(); void refetch(); void todos.refetch(); };
  const byId = (id: string): Compromiso | undefined => todos.data?.items.find((c) => c.id === id);
  async function pagar() {
    if (!sel) return;
    setBusy(true);
    try {
      await api.payCommitment(sel.id, sel.due_date);
      show(`Pagado: ${sel.name} · ${soles(sel.amount_cents)}. Ya no descuenta de tu Libre.`);
      setData((d) => d ? { items: d.items.map((k) => (k.id === sel.id && k.due_date === sel.due_date ? { ...k, paid: true } : k)) } : d);
      setSel(null);
      void refetch();
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo registrar"); }
    finally { setBusy(false); }
  }
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={4} />;
  const pend = data.items.filter((k) => !k.paid).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  const pagados = data.items.filter((k) => k.paid);
  const total = pend.reduce((s, k) => s + k.amount_cents, 0);
  const esTarjeta = (k: Commitment) => k.account?.type === "credito" && !k.category && (byId(k.id)?.amount_cents ?? 1) === 0;
  const activos = (todos.data?.items ?? []).filter((c) => !c.paused);
  const pausados = (todos.data?.items ?? []).filter((c) => c.paused);
  const FREQ = { mensual: "mensual", semanal: "semanal", unico: "una vez" } as const;
  return (
    <div id="compromisos">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
        <span className="hint" style={{ margin: 0 }}>Lo que pagas sí o sí: alquiler, suscripciones, cuotas. Se descuenta de tu Libre antes de gastar.</span>
        <button className="btn sm" onClick={() => setEditar("nuevo")}>+ Compromiso</button>
      </div>
      {pend.length === 0 ? (
        <Empty emoji="🧾" title="Nada pendiente de pagar" example="Ej.: Alquiler S/. 1,400 cada 21. Tócalo en “+ Compromiso” o dile a LucaBot “compromiso alquiler 1400 el 21” y se descuenta de tu Libre." />
      ) : (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Pendientes · {pend.length}</span><b className="tnum">{soles(total)}</b></div>
          {pend.map((k) => (
            <div className="row" key={`${k.id}-${k.due_date}`}>
              <span>{k.emoji} {k.name}<br /><small className="muted">vence el {fechaCorta(k.due_date)}{byId(k.id)?.frequency ? ` · ${FREQ[byId(k.id)!.frequency]}` : ""}</small></span>
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="amt neg">−{soles(k.amount_cents)}</span>
                {esTarjeta(k) ? <Link href="/tarjetas" className="btn sm ghost">Pagar</Link> : <button className="btn sm ghost" onClick={() => setSel(k)}>Pagar</button>}
                <button className="btn sm ghost" aria-label="Editar" title="Editar (solo este · siguientes · todos)" onClick={() => setEditar({ t: byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", due_date: k.due_date, account_id: k.account?.id ?? null, category_id: k.category?.id ?? null }, period: k.due_date })}>✏️</button>
                <button className="btn sm ghost" aria-label="Pausar" title="Pausar o terminar" onClick={() => setPausa(byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", paused: false, current_period: k.due_date })}>⏸</button>
              </span>
            </div>
          ))}
          <p className="hint">Estos montos ya están descontados de tu Libre para gastar. ✏️ cambia el monto solo este mes, desde ahora o en todos; ⏸ pausa o termina.</p>
        </div>
      )}
      {pagados.length > 0 && (
        <div className="card" style={{ marginTop: 10, opacity: 0.85 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Pagados este mes</div>
          {pagados.map((k) => <div className="row" key={`${k.id}-${k.due_date}`}><span>✅ {k.emoji} {k.name} · {fechaCorta(k.due_date)}</span><span className="amt muted">{soles(k.amount_cents)}</span></div>)}
        </div>
      )}
      {todos.data && (activos.length > 0 || pausados.length > 0) && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Todos tus compromisos · {todos.data.items.length}</span><Link href="/calendario" className="link">Calendario ›</Link></div>
          {[...activos, ...pausados].map((c) => (
            <div className="row" key={c.id} style={{ opacity: c.paused ? 0.6 : 1 }}>
              <span>{c.emoji} {c.name}{c.paused ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>en pausa</span> : null}<br />
                <small className="muted">{c.frequency === "mensual" ? `cada ${c.due_day}` : c.frequency === "semanal" ? "semanal" : c.due_date ? `el ${fechaCorta(c.due_date)}` : "una vez"} · {soles(c.amount_cents)}{c.frequency !== "unico" ? ` · ${soles(c.yearly_cents)} al año` : ""}{c.remaining ? ` · quedan ${c.remaining}` : ""}</small></span>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="btn sm ghost" aria-label="Editar" onClick={() => setEditar({ t: c })}>✏️</button>
                <button className="btn sm ghost" aria-label={c.paused ? "Reanudar" : "Pausar"} onClick={() => setPausa(c)}>{c.paused ? "▶" : "⏸"}</button>
              </span>
            </div>
          ))}
          <p className="hint">Los recurrentes con su estimado anual también están en Calendario › Suscripciones y recurrentes.</p>
        </div>
      )}
      <Sheet open={!!sel} onClose={() => setSel(null)} title="Registrar pago">
        {sel && (
          <>
            <div className="card" style={{ textAlign: "center" }}>
              <div style={{ fontSize: 30 }}>{sel.emoji}</div>
              <b>{sel.name}</b>
              <div className="kpi" style={{ fontSize: 28, marginTop: 4 }}>{soles(sel.amount_cents)}</div>
              <small className="muted">vence el {fechaCorta(sel.due_date)} · se registra como {sel.account?.type === "credito" && !sel.category ? "pago de tarjeta" : "gasto"}{sel.account ? ` desde ${sel.account.name}` : ""}</small>
            </div>
            <button className="btn block" style={{ marginTop: 12 }} onClick={pagar} disabled={busy}>{busy ? "Registrando…" : "✅ Sí, ya lo pagué"}</button>
            <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => setSel(null)}>Todavía no</button>
          </>
        )}
      </Sheet>
      <CompromisoEditor open={editar !== null} target={editar && editar !== "nuevo" ? editar.t : null} period={editar && editar !== "nuevo" ? editar.period : undefined} onClose={() => setEditar(null)} onDone={(m) => { setEditar(null); show(m); refreshAll(); }} />
      <PausaSheet target={pausa} onClose={() => setPausa(null)} onDone={(m) => { setPausa(null); show(m); refreshAll(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function Config() {
  const { data } = useQuery(() => api.me(), []);
  const { theme, setTheme } = useTheme();
  const [salir, setSalir] = useState(false);
  return (
    <div id="config" style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}>Tu cuenta</div>
        <div className="row"><span>Nombre</span><b>{data?.name ?? "…"}</b></div>
        <div className="row"><span>WhatsApp</span><b>{data?.phone ?? "…"}</b></div>
        <div className="row"><span>Plan</span><span className="chip c-teal">{data?.plan ? data.plan[0]?.toUpperCase() + data.plan.slice(1) : "…"}</span></div>
        <div className="row"><span>Moneda · zona horaria</span><b>{data ? `${data.currency} · ${data.timezone}` : "…"}</b></div>
        <div className="row"><span>Versión</span><b>beta 0.1 · 26 dic 2026</b></div>
        <p className="hint">Para cambiar tu nombre o número, escríbele a LucaBot por WhatsApp.</p>
        {WA_NUMBER && (
          <a className="btn sm ghost" style={{ marginTop: 10 }} href={`https://wa.me/${WA_NUMBER}`} target="_blank" rel="noopener noreferrer">💬 Escríbele a LucaBot por WhatsApp</a>
        )}
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}>Tema</div>
        <div className="seg" role="radiogroup" aria-label="Tema" style={{ width: "100%" }}>
          {(["claro", "oscuro", "auto"] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} aria-pressed={theme === t} onClick={() => setTheme(t)} style={{ flex: 1 }}>{t === "claro" ? "☀️ Claro" : t === "oscuro" ? "🌙 Oscuro" : "🖥️ Auto"}</button>
          ))}
        </div>
        <p className="hint">Auto sigue el modo de tu celular o PC.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}>Sesión</div>
        <small className="muted">Tu sesión dura 30 días. Para volver a entrar, escríbele /web a LucaBot.</small>
        {!salir ? (
          <button className="btn ghost block" style={{ marginTop: 10, color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => setSalir(true)}>Cerrar sesión</button>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}>
            <button className="btn sm ghost" onClick={() => setSalir(false)}>Quedarme</button>
            <button className="btn sm danger" onClick={() => api.logout()}>Sí, cerrar</button>
          </div>
        )}
        {IS_DEMO && <p className="hint">Modo demo: al cerrar sesión vuelves a entrar con /entrar/dev.</p>}
      </div>
    </div>
  );
}
