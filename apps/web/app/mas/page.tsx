"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, IS_DEMO } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Commitment } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { useTheme, type Theme } from "@/components/Theme";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const WA_NUMBER = (process.env.NEXT_PUBLIC_WA_NUMBER ?? "").replace(/[^\d]/g, "");

const PRONTO: [string, string, string][] = [
  ["📋", "Reportes", "Resumen mensual y anual: en qué se fue la plata, comparado con meses anteriores."],
  ["💳", "Préstamos y tarjetas", "Cuotas, fechas de pago, cuánto te deben y cuánto debes, con aviso antes de vencer."],
  ["🧠", "Asesor IA", "Preguntas como “¿me alcanza para Cusco en julio?” con respuesta sobre tus números."],
  ["🏆", "Gamificación", "Rachas, niveles y puntos por cumplir tu presupuesto y registrar a diario."],
  ["👥", "Compartidos", "Gastos de pareja o familia en un espacio aparte, cada uno con su parte."],
  ["🔔", "Notificaciones", "Cierre del día a las 21:00, avisos de pagos y de topes al 70 % y 90 %."],
];

export default function Mas() {
  const [tab, setTab] = useState<"compromisos" | "cuentas" | "metas" | "config">("compromisos");
  useEffect(() => {
    const h = (window.location.hash.replace("#", "") || "compromisos") as typeof tab;
    if (["compromisos", "cuentas", "metas", "config"].includes(h)) setTab(h);
  }, []);
  const go = (t: typeof tab) => { setTab(t); history.replaceState(null, "", `#${t}`); };

  return (
    <div className="fade-up">
      <PageTitle>Más</PageTitle>
      <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
        {([["compromisos", "📅 Compromisos"], ["cuentas", "🏦 Cuentas"], ["metas", "🏁 Metas"], ["config", "⚙️ Configuración"]] as const).map(([k, t]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{t}</button>
        ))}
        <Link href="/presupuestos" className="chip c-line" style={{ minHeight: 36, padding: "7px 13px", fontWeight: 500, fontSize: 13 }}>🎯 Presupuestos ›</Link>
      </div>

      {tab === "compromisos" && <Compromisos />}
      {tab === "cuentas" && <Cuentas />}
      {tab === "metas" && <Metas />}
      {tab === "config" && <Config />}

      <section style={{ marginTop: 18 }}>
        <div className="lbl" style={{ marginBottom: 8 }}>Pronto en LucaBot</div>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}>
          {PRONTO.map(([i, t, d]) => (
            <div key={t} className="card" style={{ opacity: 0.72, padding: "10px 12px" }} aria-disabled>
              <div className="row" style={{ border: 0, padding: 0 }}><b>{i} {t}</b><span className="chip c-pur">pronto</span></div>
              <small className="muted">{d}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Compromisos() {
  const { data, loading, error, refetch, setData } = useQuery(() => api.commitments(), []);
  const [sel, setSel] = useState<Commitment | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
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
  return (
    <div id="compromisos">
      {pend.length === 0 ? (
        <Empty emoji="🧾" title="Nada pendiente de pagar" example="Ej.: Alquiler S/. 1,400 cada 21. Dile a LucaBot “compromiso alquiler 1400 el 21” y se descuenta de tu Libre." />
      ) : (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Pendientes · {pend.length}</span><b className="tnum">{soles(total)}</b></div>
          {pend.map((k) => (
            <div className="row" key={`${k.id}-${k.due_date}`}>
              <span>{k.emoji} {k.name}<br /><small className="muted">vence el {fechaCorta(k.due_date)}</small></span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="amt neg">−{soles(k.amount_cents)}</span>
                <button className="btn sm ghost" onClick={() => setSel(k)}>Pagar</button>
              </span>
            </div>
          ))}
          <p className="hint">Estos montos ya están descontados de tu Libre para gastar.</p>
        </div>
      )}
      {pagados.length > 0 && (
        <div className="card" style={{ marginTop: 10, opacity: 0.85 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Pagados este mes</div>
          {pagados.map((k) => <div className="row" key={`${k.id}-${k.due_date}`}><span>✅ {k.emoji} {k.name} · {fechaCorta(k.due_date)}</span><span className="amt muted">{soles(k.amount_cents)}</span></div>)}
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
      <Toast msg={toast} />
    </div>
  );
}

function Cuentas() {
  const { data, loading, error, refetch } = useQuery(() => api.accounts(), []);
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={4} />;
  const gastar = data.items.filter((a) => a.purpose === "gastar" && a.type !== "credito");
  const guardar = data.items.filter((a) => a.purpose === "guardar");
  const credito = data.items.filter((a) => a.type === "credito");
  const sum = (xs: typeof data.items) => xs.reduce((s, a) => s + a.balance_cents, 0);
  if (data.items.length === 0) return <Empty emoji="🏦" title="Aún no tienes cuentas" example="Ej.: Yape, Débito BCP, Efectivo. Dile a LucaBot “tengo 230 en yape” y la crea." />;
  const Bloque = ({ t, xs, chip }: { t: string; xs: typeof data.items; chip: string }) => xs.length ? (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{t}</span><b className="tnum">{soles(sum(xs))}</b></div>
      {xs.map((a) => (
        <div className="row" key={a.id}>
          <span>{a.emoji} {a.name}{a.bank && a.bank !== a.name ? <small className="muted"> · {a.bank}</small> : null} <span className={`chip ${chip}`} style={{ marginLeft: 4 }}>{a.type === "credito" ? "crédito" : a.purpose}</span></span>
          <span className={`amt ${a.balance_cents < 0 ? "neg" : ""}`}>{a.balance_cents < 0 ? `debes ${soles(-a.balance_cents)}` : soles(a.balance_cents)}</span>
        </div>
      ))}
    </div>
  ) : null;
  return (
    <div id="cuentas">
      <Bloque t="Para gastar · Disponible" xs={gastar} chip="c-teal" />
      <Bloque t="Para guardar · Ahorrado" xs={guardar} chip="c-pur" />
      <Bloque t="Tarjetas de crédito" xs={credito} chip="c-warn" />
      <p className="hint">Disponible + Ahorrado = tu Total. La tarjeta de crédito no suma: lo que debes aparece en Compromisos cuando toca pagarla.</p>
    </div>
  );
}

function Metas() {
  const { data, loading, error, refetch } = useQuery(() => api.goals(), []);
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={4} />;
  if (data.items.length === 0) return <Empty emoji="🏁" title="Sin metas todavía" example="Ej.: Viaje a Cusco S/. 2,000 para julio. Dile a LucaBot “meta cusco 2000 julio”." />;
  return (
    <div id="metas" style={{ display: "grid", gap: 10 }}>
      {[...data.items].sort((a, b) => a.priority - b.priority).map((g) => {
        const pct = Math.min(100, Math.round((g.saved_cents / g.target_cents) * 100));
        return (
          <div className="card" key={g.id} style={g.priority === 1 ? { borderColor: "var(--teal)" } : undefined}>
            <div className="row" style={{ border: 0, padding: "0 0 6px" }}><b>{g.emoji} {g.name}</b><span className="chip c-pur">prioridad {g.priority}</span></div>
            <div className="bar"><i style={{ width: `${pct}%` }} /></div>
            <div className="row" style={{ border: 0, padding: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
              <span>{soles(g.saved_cents)} / {soles(g.target_cents)}</span><span>{pct} %</span>
            </div>
            {g.monthly_cents > 0 && <div className="row" style={{ border: 0, padding: "4px 0 0", fontSize: 12 }}><span>🔁 {soles(g.monthly_cents)} al mes{g.next_date ? ` · próximo ${fechaCorta(g.next_date)}` : ""}</span><small className="muted">se descuenta de tu Libre</small></div>}
          </div>
        );
      })}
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
