import type { ModuleEntry } from "../modules";
// Módulo "cuentas": agrega aquí las entradas del menú Más de este módulo. Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "categorias", href: "/categorias", icon: "🏷️", label: "Categorías", description: "Tus categorías, subcategorías y las reglas que LucaBot aprendió", order: 110 },
  { key: "cuentas", href: "/cuentas", icon: "🏦", label: "Cuentas", description: "Saldos, Yape ligado a tu banco, varias cuentas del mismo banco", order: 115 },
];
