// Registro de módulos de la web. Cada módulo agrega SU entrada en su propio archivo bajo lib/modules/<modulo>.ts
// y la importa aquí en UNA línea. Así varios módulos avanzan en paralelo sin pisarse.
import type { ReactNode } from "react";

export interface ModuleEntry {
  key: string;            // slug único: "metas", "calendario", "reportes"…
  href: string;           // ruta de la pantalla principal del módulo: "/metas"
  icon: string;           // emoji
  label: string;          // "Metas"
  description?: string;   // una línea para el menú Más
  order: number;          // orden en el menú Más (ver docs/RONDA_FINAL.md)
  plan?: "free" | "pro" | "ultra"; // plan mínimo; undefined = todos
  badge?: () => ReactNode; // opcional: contador o estado corto
}

import { entries as metasEntries } from "./modules/metas";
import { entries as cuentasEntries } from "./modules/cuentas";
import { entries as reportesEntries } from "./modules/reportes";
import { entries as notifEntries } from "./modules/notificaciones";
import { entries as compartidosEntries } from "./modules/compartidos";
import { entries as onboardingEntries } from "./modules/onboarding";

export const MODULES: ModuleEntry[] = [
  ...onboardingEntries,
  ...cuentasEntries,
  ...metasEntries,
  ...reportesEntries,
  ...notifEntries,
  ...compartidosEntries
].sort((a, b) => a.order - b.order);
