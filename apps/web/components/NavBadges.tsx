"use client";

import { useEffect, useState } from "react";
import { apiHome, type Badges } from "@/lib/api.home";

/**
 * Bolitas (N2) para la barra inferior del celular y la barra lateral de la web.
 * Uso en Shell: <NavBadge href={n.href} /> dentro de cada <Link> de la barra; el componente decide qué contador va por ruta:
 *   /transacciones → por confirmar + por clasificar · /mas → avisos sin leer · /asesor → sugerencias nuevas.
 * Se recarga cada 60 s y con los eventos lb:refresh, lb:home y lb:notif.
 */
let cache: Badges | null = null;
const listeners = new Set<(b: Badges) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
function load() { apiHome.badges().then((b) => { cache = b; listeners.forEach((l) => l(b)); }).catch(() => undefined); }
function subscribe(l: (b: Badges) => void) {
  listeners.add(l);
  if (cache) l(cache);
  if (listeners.size === 1) {
    load();
    timer = setInterval(load, 60_000);
    for (const ev of ["lb:refresh", "lb:home", "lb:notif"]) window.addEventListener(ev, load);
  }
  return () => {
    listeners.delete(l);
    if (!listeners.size) { if (timer) clearInterval(timer); timer = null; for (const ev of ["lb:refresh", "lb:home", "lb:notif"]) window.removeEventListener(ev, load); }
  };
}

export function useBadges(): Badges | null {
  const [b, setB] = useState<Badges | null>(cache);
  useEffect(() => subscribe(setB), []);
  return b;
}

const POR_RUTA: Record<string, keyof Badges> = { "/transacciones": "trans", "/mas": "mas", "/notificaciones": "mas", "/asesor": "asesor" };

export function NavBadge({ href, className = "" }: { href: string; className?: string }) {
  const b = useBadges();
  const k = POR_RUTA[href];
  const n = k && b ? b[k] : 0;
  if (!n) return null;
  const label = k === "trans" ? `${n} por revisar` : k === "mas" ? `${n} avisos sin leer` : `${n} sugerencias nuevas`;
  return <span className={`hm-bdg ${className}`} aria-label={label} title={label}>{n > 99 ? "99+" : n}</span>;
}
