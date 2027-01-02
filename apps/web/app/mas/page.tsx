"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { apiMetas } from "@/lib/api.metas";
import { Icono } from "@/components/Icono";
import { useBadges } from "@/components/NavBadges";
import { useQuery } from "@/components/useQuery";
import { PageTitle } from "@/components/ui";
import { MODULES } from "@/lib/modules";
import { apiNotif, isModuleOn } from "@/lib/api.notificaciones";

// Solo lo que de verdad falta (etapa 4): lo construido ya no se lista. Si un módulo con ese nombre aparece en MODULES, la fila se oculta sola.
const PRONTO: [string, string, string][] = [
  ["correo", "Conecta tu correo", "LucaBot lee las notificaciones de tu banco y anota los consumos solo."],
  ["app", "App nativa", "LucaBot en la tienda de tu celular, con avisos en la pantalla de bloqueo."],
];

/** Orden de la cuadrícula: de lo que más se usa a lo que menos. Lo que ya está en la barra de abajo no se repite. */
const ORDEN = ["flujo", "calendario", "reportes", "compromisos", "presupuestos", "metas", "tarjetas", "prestamos", "patrimonio", "inversiones", "asesor", "diagnostico", "gamificacion", "compartidos", "notificaciones"];
const CORTO: Record<string, string> = { notificaciones: "Avisos", diagnostico: "Salud financiera" };

export default function Mas() {
  const [modulesOff, setModulesOff] = useState<string[]>([]);
  const home = useQuery(() => api.home(), []);
  const resumen = useQuery(() => apiMetas.resumen(), []);
  const avisos = useBadges();
  const [salir, setSalir] = useState(false);
  useEffect(() => { apiNotif.config().then((c) => setModulesOff(c.settings.modules_off ?? [])).catch(() => undefined); }, []);
  useEffect(() => {
    // enlaces viejos: cada pestaña de Más tiene ahora su propia pantalla
    const a = ({ "#compromisos": "/compromisos", "#config": "/configuracion", "#cuentas": "/billetera", "#metas": "/metas" } as Record<string, string>)[window.location.hash];
    if (a) window.location.replace(a);
  }, []);
  const fijos = [{ key: "flujo", href: "/flujo", icon: "", label: "Flujo de caja" }, { key: "compromisos", href: "/compromisos", icon: "🧾", label: "Pagos fijos" }, { key: "presupuestos", href: "/presupuestos", icon: "🎯", label: "Presupuestos" }];
  const todos = [...fijos, ...MODULES.filter((m) => isModuleOn(modulesOff, m.key))];
  const tiles = ORDEN.map((k) => todos.find((m) => m.key === k)).filter((m): m is (typeof todos)[number] => !!m);
  const hay = (k: string) => todos.some((m) => m.key === k);
  const faltan = home.data ? home.data.commitments_total - home.data.commitments.filter((c) => c.paid).length : 0;
  const numero: Record<string, { n: string; ok?: boolean; t: string } | null> = {
    compromisos: faltan > 0 ? { n: String(faltan), ok: true, t: `${faltan} por pagar este mes` } : null,
    calendario: resumen.data && resumen.data.calendario.atrasados > 0 ? { n: String(resumen.data.calendario.atrasados), t: "pagos atrasados" } : null,
    tarjetas: (home.data?.pending.line_alerts?.length ?? 0) > 0 ? { n: "!", t: "a una tarjeta no le alcanza la línea" } : null,
    asesor: avisos?.asesor ? { n: String(avisos.asesor), t: "sugerencias nuevas" } : null,
    notificaciones: avisos?.mas ? { n: avisos.mas > 99 ? "99+" : String(avisos.mas), t: "avisos sin leer" } : null,
  };
  return (
    <div className="fade-up">
      <PageTitle extra={hay("configuracion") ? <Link href="/configuracion" className="link" style={{ minHeight: 40, display: "inline-flex", alignItems: "center" }}><Icono n="configuracion" size={16} style={{ marginRight: 6 }} />Configuración</Link> : undefined}>Más</PageTitle>
      <nav className="mas-grid" aria-label="Todo LucaBot">
        {tiles.map((m) => { const b = numero[m.key]; return (
          <Link key={m.key} href={m.href} className="mas-tile">
            <span aria-hidden className="mas-ico"><Icono n={m.key} size={24} /></span>
            <b>{CORTO[m.key] ?? m.label}</b>
            {b && <span className={`mas-n${b.ok ? " ok" : ""}`} aria-label={`${b.n} ${b.t}`} title={b.t}>{b.n}</span>}
          </Link>
        ); })}
      </nav>
      <div style={{ display: "flex", gap: "0 14px", justifyContent: "center", flexWrap: "wrap", padding: "10px 0 2px", fontSize: 12.5 }}>
        {hay("categorias") && <Link href="/categorias" className="muted mas-pie"><Icono n="categorias" size={16} style={{ marginRight: 6 }} />Categorías</Link>}
        {hay("importar") && <Link href="/importar" className="muted mas-pie"><Icono n="importar" size={16} style={{ marginRight: 6 }} />Importar</Link>}
        {hay("plan") && <Link href="/plan" className="muted mas-pie"><Icono n="plan" size={16} style={{ marginRight: 6 }} />Mi plan</Link>}
        {!salir ? <button type="button" className="muted mas-pie" onClick={() => setSalir(true)}><Icono n="salir" size={16} style={{ marginRight: 6 }} />Cerrar sesión</button>
          : <span style={{ display: "inline-flex", gap: 8 }}><button className="btn sm danger" onClick={() => api.logout()}>Sí, cerrar</button><button className="btn sm ghost" onClick={() => setSalir(false)}>No</button></span>}
      </div>

      {PRONTO.filter(([, t]) => !MODULES.some((m) => t.toLowerCase().includes((m.label.toLowerCase().split(" ")[0] ?? m.label.toLowerCase())))).length > 0 && <section style={{ marginTop: 18 }}>
        <div className="lbl" style={{ marginBottom: 8 }}>Pronto en LucaBot</div>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}>
          {PRONTO.filter(([, t]) => !MODULES.some((m) => t.toLowerCase().includes((m.label.toLowerCase().split(" ")[0] ?? m.label.toLowerCase())))).map(([i, t, d]) => (
            <div key={t} className="card" style={{ opacity: 0.72, padding: "10px 12px" }} aria-disabled>
              <div className="row" style={{ border: 0, padding: 0 }}><b><Icono n={i} size={16} style={{ marginRight: 6 }} />{t}</b><span className="chip c-pur">pronto</span></div>
              <small className="muted">{d}</small>
            </div>
          ))}
        </div>
      </section>}
    </div>
  );
}
