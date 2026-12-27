"use client";

import { useEffect, useState } from "react";
import { apiNotif } from "@/lib/api.notificaciones";

/** Bolita roja con los avisos no leídos (N2). Se usa en el menú Más y en la cabecera de Notificaciones. */
export function NotifBadge({ className = "" }: { className?: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => apiNotif.badge().then((r) => { if (alive) setN(r.unread); }).catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    window.addEventListener("lb:notif", load);
    return () => { alive = false; clearInterval(t); window.removeEventListener("lb:notif", load); };
  }, []);
  if (!n) return null;
  return <span className={`nt-bdg ${className}`} aria-label={`${n} avisos sin leer`}>{n > 99 ? "99+" : n}</span>;
}
