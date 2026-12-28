import type { ModuleEntry } from "../modules";
// Módulo "cuentas": agrega aquí las entradas del menú Más de este módulo. Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "categorias", href: "/categorias", icon: "🏷️", label: "Categorías", description: "Tus categorías, subcategorías y las reglas que LucaBot aprendió", order: 110 },
  { key: "cuentas", href: "/billetera", icon: "👛", label: "Mi billetera", description: "Tus tarjetas y, adentro, sus cuentas y saldos", order: 115 },
];
