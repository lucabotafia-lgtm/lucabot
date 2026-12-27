import { createElement } from "react";
import type { ModuleEntry } from "../modules";
import { MetasBadge } from "@/app/metas/Badge";
// Módulo "metas": Metas · Calendario · Préstamos · Tarjetas (orden 10 · 20 · 30 · 40 del menú Más). Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "metas", href: "/metas", icon: "🏁", label: "Metas", description: "Lo que estás juntando, a tu ritmo: el aporte se descuenta antes de gastar.", order: 10, badge: () => createElement(MetasBadge, { k: "metas" }) },
  { key: "calendario", href: "/calendario", icon: "📅", label: "Calendario", description: "Tus días en verde, amarillo y rojo, los pagos que vienen y los atrasados.", order: 20, badge: () => createElement(MetasBadge, { k: "calendario" }) },
  { key: "prestamos", href: "/prestamos", icon: "🤝", label: "Préstamos", description: "Quién te debe y a quién le debes, por persona.", order: 30, badge: () => createElement(MetasBadge, { k: "prestamos" }) },
  { key: "tarjetas", href: "/tarjetas", icon: "💳", label: "Tarjetas", description: "Corte, pago, cuotas y cuánto de cada mes ya está tomado.", order: 40, badge: () => createElement(MetasBadge, { k: "tarjetas" }) },
];
