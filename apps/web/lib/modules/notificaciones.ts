import { createElement } from "react";
import type { ModuleEntry } from "../modules";
import { NotifBadge } from "@/components/NotifBadge";
// Módulo "notificaciones": entradas del menú Más (Gamificación 80, Notificaciones 100 con bolita de no leídos, Configuración 120, Mi plan 140).
export const entries: ModuleEntry[] = [
  { key: "gamificacion", href: "/gamificacion", icon: "🏆", label: "Gamificación", description: "Puntos LUCA, liga, racha, medallas y retos.", order: 80 },
  { key: "notificaciones", href: "/notificaciones", icon: "🔔", label: "Notificaciones", description: "Cierre del día, pagos, topes y tus preferencias.", order: 100, badge: () => createElement(NotifBadge) },
  { key: "configuracion", href: "/configuracion", icon: "⚙️", label: "Configuración", description: "Perfil, módulos, apariencia, seguridad y exportar.", order: 120 },
  { key: "plan", href: "/plan", icon: "💎", label: "Mi plan", description: "Free, Pro y Ultra: qué incluye cada uno.", order: 140 }
];
