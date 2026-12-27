"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Sheet } from "./Sheet";
import { NuevoGastoForm } from "./NuevoGastoForm";
import { IS_DEMO } from "@/lib/api";
import { MODULES } from "@/lib/modules";
import { apiNotif, isModuleOn } from "@/lib/api.notificaciones";

/** Orden de la barra lateral según el Preview v39 (SIDE). null = separador. Las secciones de módulos solo salen si el módulo existe y está prendido. */
const SIDE: ({ href: string; icon: string; label: string; key?: string } | null)[] = [
  { href: "/", icon: "🏠", label: "Home" },
  { href: "/flujo", icon: "📈", label: "Flujo de caja" },
  { href: "/transacciones", icon: "💰", label: "Transacciones" },
  { href: "/reportes", icon: "📋", label: "Reportes", key: "reportes" },
  { href: "/calendario", icon: "📅", label: "Calendario", key: "calendario" },
  { href: "/compartidos", icon: "👥", label: "Compartidos", key: "compartidos" },
  null,
  { href: "/presupuestos", icon: "🎯", label: "Presupuestos" },
  { href: "/metas", icon: "🏁", label: "Metas", key: "metas" },
  { href: "/tarjetas", icon: "💳", label: "Tarjetas", key: "tarjetas" },
  { href: "/prestamos", icon: "🤝", label: "Préstamos", key: "prestamos" },
  { href: "/patrimonio", icon: "💎", label: "Patrimonio", key: "patrimonio" },
  null,
  { href: "/asesor", icon: "🧠", label: "Asesor IA", key: "asesor" },
  { href: "/gamificacion", icon: "🏆", label: "Gamificación", key: "gamificacion" },
  null,
  { href: "/notificaciones", icon: "🔔", label: "Notificaciones", key: "notificaciones" },
  { href: "/configuracion", icon: "⚙️", label: "Configuración", key: "configuracion" },
  { href: "/mas", icon: "👤", label: "Más" },
];
/** Barra inferior del celular, igual al Preview: Home · Flujo · Trans. · Calend. · Más */
const MOBILE = [
  { href: "/", icon: "🏠", short: "Home" },
  { href: "/flujo", icon: "📈", short: "Flujo" },
  { href: "/transacciones", icon: "💰", short: "Trans." },
  { href: "/calendario", icon: "📅", short: "Calend.", key: "calendario" },
  { href: "/mas", icon: "👤", short: "Más" },
];
const HAVE = new Set(MODULES.map((m) => m.key));

function activo(path: string, href: string) {
  if (href === "/") return path === "/";
  if (href === "/mas") return path.startsWith("/mas");
  return path.startsWith(href);
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [nuevo, setNuevo] = useState(false);
  const [preg, setPreg] = useState("");
  const [off, setOff] = useState<string[]>([]);
  useEffect(() => { apiNotif.config().then((c) => setOff(c.settings.modules_off ?? [])).catch(() => undefined); }, []);
  const sinShell = path.startsWith("/entrar") || path.startsWith("/bienvenida");
  if (sinShell) return <>{children}</>;
  const visible = (key?: string) => !key || (HAVE.has(key) && isModuleOn(off, key));
  const side = SIDE.filter((n) => n === null || visible(n.key));
  const mobile = MOBILE.filter((n) => visible(n.key));

  return (
    <div className="app">
      <nav className="side" aria-label="Secciones">
        <div style={{ padding: "4px 10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span className="brandmark" style={{ fontSize: 18 }}>● LucaBot</span>
        </div>
        {side.map((n, i) => n === null
          ? (side[i - 1] !== null && side[i + 1] !== null ? <hr key={`sep${i}`} className="side-sep" /> : null)
          : (
            <Link key={n.href} href={n.href} aria-current={activo(path, n.href) ? "page" : undefined}>
              <span aria-hidden style={{ width: 20, textAlign: "center" }}>{n.icon}</span>
              <span>{n.label}</span>
            </Link>
          ))}
        <div style={{ marginTop: "auto", padding: "8px 10px" }}>
          {IS_DEMO && <p className="hint" style={{ margin: "0 0 10px" }}>Modo demo: datos de ejemplo del 15 de abril.</p>}
          <button className="btn sm block" onClick={() => setNuevo(true)}>+ Nuevo gasto</button>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <span className="brandmark">● LucaBot</span>
          <button className="askbtn" onClick={() => setAsk(true)}>🎙️ Pregúntale</button>
        </header>
        {children}
      </div>

      <nav className="tabbar" aria-label="Secciones" style={{ gridTemplateColumns: `repeat(${mobile.length}, 1fr)` }}>
        {mobile.map((n) => {
          const on = activo(path, n.href) || (n.href === "/mas" && path !== "/" && !mobile.some((m) => m.href !== "/mas" && activo(path, m.href)));
          return (
            <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined}>
              <b aria-hidden>{n.icon}</b>{n.short}
            </Link>
          );
        })}
      </nav>

      {!path.startsWith("/nuevo") && (
        <button className="fab" aria-label="Nuevo gasto" onClick={() => setNuevo(true)}>+</button>
      )}

      <Sheet open={nuevo} onClose={() => setNuevo(false)} title="Nuevo gasto">
        <NuevoGastoForm compact onSaved={() => { setNuevo(false); router.refresh(); if (path === "/transacciones") window.dispatchEvent(new Event("lb:refresh")); }} />
      </Sheet>

      <Sheet open={ask} onClose={() => setAsk(false)} title="🎙️ Pregúntale a LucaBot">
        <div className="card" style={{ background: "var(--purple-s)", border: 0, padding: "10px 12px", fontSize: 13 }}>
          Pronto: pregúntale aquí. Mientras, escríbele por WhatsApp: <b>/dia</b>, <b>/mes</b>, <b>/saldo</b> o "¿cuánto gasté hoy?".
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <input className="field" placeholder="Ej.: dame el flujo del mes" value={preg} onChange={(e) => setPreg(e.target.value)} aria-label="Pregunta" />
          <button className="btn" aria-label="Enviar" disabled title="Pronto">➤</button>
        </div>
        <div className="lbl" style={{ margin: "14px 0 8px" }}>Atajos</div>
        <div style={{ display: "grid", gap: 8 }}>
          {[
            ["📈", "Flujo del mes", "/flujo?p=mes"],
            ["☀️", "¿Cuánto gasté hoy?", "/flujo?p=hoy"],
            ["💰", "Transacciones", "/transacciones"],
          ].map(([i, t, h]) => (
            <Link key={h} href={h as string} className="card" style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 14px", minHeight: 44 }} onClick={() => setAsk(false)}>
              <span style={{ fontSize: 18 }}>{i}</span><b style={{ fontSize: 14 }}>{t}</b><span className="link" style={{ marginLeft: "auto" }}>›</span>
            </Link>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
