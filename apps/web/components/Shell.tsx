"use client";

import { fijarMoneda, leerMoneda } from "@/lib/moneda";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Sheet } from "./Sheet";
import { NuevoGastoForm } from "./NuevoGastoForm";
import { IS_DEMO } from "@/lib/api";
import { MODULES } from "@/lib/modules";
import { NavBadge } from "./NavBadges";
import { OjoImportes } from "./OjoImportes";
import { apiNotif, isModuleOn } from "@/lib/api.notificaciones";
import { Icono } from "./Icono";
import { AsistenteBarra, AsistenteSheet } from "./Asistente";

/** Orden de la barra lateral según el Preview v39 (SIDE). null = separador. Las secciones de módulos solo salen si el módulo existe y está prendido. */
const SIDE: ({ href: string; icon: string; label: string; key?: string } | null)[] = [
  { href: "/", icon: "home", label: "Home" },
  { href: "/billetera", icon: "billetera", label: "Mi billetera" },
  { href: "/flujo", icon: "flujo", label: "Flujo de caja" },
  { href: "/transacciones", icon: "transacciones", label: "Transacciones" },
  { href: "/compromisos", icon: "compromisos", label: "Compromisos" },
  { href: "/reportes", icon: "reportes", label: "Reportes", key: "reportes" },
  { href: "/calendario", icon: "calendario", label: "Calendario", key: "calendario" },
  { href: "/compartidos", icon: "compartidos", label: "Compartidos", key: "compartidos" },
  null,
  { href: "/presupuestos", icon: "presupuestos", label: "Presupuestos" },
  { href: "/metas", icon: "metas", label: "Metas", key: "metas" },
  { href: "/tarjetas", icon: "tarjetas", label: "Tarjetas", key: "tarjetas" },
  { href: "/prestamos", icon: "prestamos", label: "Préstamos", key: "prestamos" },
  { href: "/patrimonio", icon: "patrimonio", label: "Patrimonio", key: "patrimonio" },
  { href: "/inversiones", icon: "inversiones", label: "Inversiones", key: "inversiones" },
  null,
  { href: "/asesor", icon: "asesor", label: "Asesor IA", key: "asesor" },
  { href: "/gamificacion", icon: "gamificacion", label: "Gamificación", key: "gamificacion" },
  null,
  { href: "/notificaciones", icon: "notificaciones", label: "Notificaciones", key: "notificaciones" },
  { href: "/configuracion", icon: "configuracion", label: "Configuración", key: "configuracion" },
];
/** Barra inferior del celular, igual al Preview: Home · Billetera · Flujo · Trans. · Más (Calendario va primero dentro de Más) */
const MOBILE: { href: string; icon: string; short: string; key?: string }[] = [
  { href: "/", icon: "home", short: "Home" },
  { href: "/billetera", icon: "billetera", short: "Billetera" },
  { href: "/flujo", icon: "flujo", short: "Flujo" },
  { href: "/transacciones", icon: "transacciones", short: "Trans." },
  { href: "/mas", icon: "mas", short: "Más" },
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
  const [preg, setPreg] = useState<string | undefined>(undefined);
  const [off, setOff] = useState<string[]>([]);
  const [cur, setCur] = useState("PEN"); // al cambiar, se vuelve a dibujar la pantalla con el símbolo nuevo
  useEffect(() => {
    const g = leerMoneda();
    if (g && fijarMoneda(g)) setCur(`${g.code}:${g.fx_usd}`);
    const cargar = () => apiNotif.config().then((c) => {
      setOff(c.settings.modules_off ?? []);
      const m = c.currencies?.find((x) => x.code === c.user.currency);
      if (m) { const n = { ...m, fx_usd: c.user.fx_usd ?? m.fx_usd }; if (fijarMoneda(n)) setCur(`${n.code}:${n.fx_usd}`); }
    }).catch(() => undefined);
    void cargar();
    window.addEventListener("lb:moneda", cargar);
    return () => window.removeEventListener("lb:moneda", cargar);
  }, []);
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
        <div className="side-list">
        {side.map((n, i) => n === null
          ? (side[i - 1] !== null && side[i + 1] !== null ? <hr key={`sep${i}`} className="side-sep" /> : null)
          : (
            <Link key={n.href} href={n.href} aria-current={activo(path, n.href) ? "page" : undefined}>
              <Icono n={n.icon} />
              <span>{n.label}</span><NavBadge href={n.href} />
            </Link>
          ))}
        </div>
        <div style={{ marginTop: "auto", padding: "8px 10px 0" }}>
          {IS_DEMO && <p className="hint" style={{ margin: "0 0 10px" }}>Modo demo: datos de ejemplo del 15 de abril.</p>}
          <button className="btn sm block" onClick={() => setNuevo(true)}>+ Nuevo gasto</button>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <span className="brandmark">● LucaBot</span>
          <AsistenteBarra onOpen={(t) => { setPreg(t); setAsk(true); }} />
          <OjoImportes />
        </header>
        <Fragment key={cur}>{children}</Fragment>
      </div>

      <nav className="tabbar" aria-label="Secciones" style={{ gridTemplateColumns: `repeat(${mobile.length + 1}, 1fr)` }}>
        {mobile.map((n) => {
          const on = activo(path, n.href) || (n.href === "/mas" && path !== "/" && !mobile.some((m) => m.href !== "/mas" && activo(path, m.href)));
          return (
            <Fragment key={n.href}>
            {n.href === "/transacciones" && <button type="button" className="tab-mas" aria-label="Nuevo gasto" onClick={() => setNuevo(true)}><span><Icono n="agregar" size={24} /></span></button>}
            <Link href={n.href} aria-current={on ? "page" : undefined}>
              <b aria-hidden><Icono n={n.icon} size={22} /></b>{n.short}<NavBadge href={n.href} />
            </Link>
            </Fragment>
          );
        })}
      </nav>


      <Sheet open={nuevo} onClose={() => setNuevo(false)} title="Nuevo gasto">
        <NuevoGastoForm compact onSaved={() => { setNuevo(false); router.refresh(); if (path === "/transacciones") window.dispatchEvent(new Event("lb:refresh")); }} />
      </Sheet>

      <AsistenteSheet open={ask} onClose={() => { setAsk(false); setPreg(undefined); }} inicial={preg} />
    </div>
  );
}
