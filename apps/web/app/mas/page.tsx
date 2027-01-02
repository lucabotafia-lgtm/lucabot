"use client";

import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, IS_DEMO } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Account, Commitment } from "@/lib/types";
import { Compromisos } from "@/components/Compromisos";
import { useQuery } from "@/components/useQuery";
import { useTheme, type Theme } from "@/components/Theme";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";
import { MODULES } from "@/lib/modules";
import { apiNotif, isModuleOn } from "@/lib/api.notificaciones";

const WA_NUMBER = (process.env.NEXT_PUBLIC_WA_NUMBER ?? "").replace(/[^\d]/g, "");

// Solo lo que de verdad falta (etapa 4): lo construido ya no se lista. Si un módulo con ese nombre aparece en MODULES, la fila se oculta sola.
const PRONTO: [string, string, string][] = [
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
