import type { ModuleEntry } from "../modules";
// Módulo "compartidos": agrega aquí las entradas del menú Más de este módulo. Solo este módulo edita este archivo.
export const entries: ModuleEntry[] = [
  { key: "compartidos", href: "/compartidos", icon: "👥", label: "Compartidos", description: "Gastos de pareja o familia en un espacio aparte, cada uno con su parte.", order: 90 },
  { key: "importar", href: "/importar", icon: "📥", label: "Importar", description: "Trae tu historial: chat de WhatsApp, Excel o estado de cuenta del banco.", order: 130 },
];
