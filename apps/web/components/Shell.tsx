"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Sheet } from "./Sheet";
import { NuevoGastoForm } from "./NuevoGastoForm";
import { IS_DEMO } from "@/lib/api";

const NAV = [
  { href: "/", icon: "🏠", label: "Home", short: "Home" },
  { href: "/transacciones", icon: "💰", label: "Transacciones", short: "Trans." },
  { href: "/flujo", icon: "📈", label: "Flujo de caja", short: "Flujo" },
  { href: "/presupuestos", icon: "🎯", label: "Presupuestos", short: "Presup." },
  { href: "/mas", icon: "👤", label: "Más", short: "Más" },
];
const MOBILE = ["/", "/transacciones", "/flujo", "/mas"];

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
  const sinShell = path.startsWith("/entrar") || path.startsWith("/bienvenida");
  if (sinShell) return <>{children}</>;

  return (
    <div className="app">
      <nav className="side" aria-label="Secciones">
        <div style={{ padding: "4px 10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span className="brandmark" style={{ fontSize: 18 }}>● LucaBot</span>
        </div>
        {NAV.map((n) => (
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

      <nav className="tabbar" aria-label="Secciones">
        {NAV.filter((n) => MOBILE.includes(n.href)).map((n) => {
          const on = activo(path, n.href) || (n.href === "/mas" && path.startsWith("/presupuestos"));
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
