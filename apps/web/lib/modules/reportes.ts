import type { ModuleEntry } from "../modules";
// Módulo "reportes": agrega aquí las entradas del menú Más de este módulo. Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "patrimonio", href: "/patrimonio", icon: "💎", label: "Patrimonio", description: "Activos, pasivos y tu neto mes a mes, con forecast.", order: 50 },
  { key: "inversiones", href: "/inversiones", icon: "📈", label: "Inversiones", description: "Cuánto valen, cuánto pusiste y cuánto ganaste, mes a mes.", order: 55 },
  { key: "reportes", href: "/reportes", icon: "📋", label: "Reportes", description: "Tipos y categorías, dónde se te va, hormiga, tu año y PDF del mes.", order: 60 },
  { key: "asesor", href: "/asesor", icon: "🧠", label: "Asesor IA", description: "Sugerencias, “¿Me alcanza?” y preguntas sobre tus números.", order: 70 },
  { key: "diagnostico", href: "/diagnostico", icon: "🩺", label: "Tu salud financiera", description: "8 preguntas, rueda de 8 áreas y 3 acciones.", order: 75 },
];
