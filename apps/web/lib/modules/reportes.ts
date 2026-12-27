import type { ModuleEntry } from "../modules";
// Módulo "reportes": agrega aquí las entradas del menú Más de este módulo. Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "patrimonio", href: "/patrimonio", icon: "💎", label: "Patrimonio", description: "Activos, pasivos y tu neto mes a mes, con forecast.", order: 50 },
  { key: "reportes", href: "/reportes", icon: "📋", label: "Reportes", description: "Gastos por categoría, ingresos, hormiga, por dónde pagas y 50/30/20.", order: 60 },
  { key: "asesor", href: "/asesor", icon: "🧠", label: "Asesor IA", description: "Sugerencias, “¿Me alcanza?” y preguntas sobre tus números.", order: 70 },
  { key: "diagnostico", href: "/diagnostico", icon: "🩺", label: "Tu salud financiera", description: "8 preguntas, rueda de 8 áreas y 3 acciones.", order: 75 },
];
