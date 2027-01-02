"use client";

import { useEffect, useState } from "react";
import { Icono } from "./Icono";
import { fijarAjuste, leerAjuste } from "@/lib/api.notificaciones";

/**
 * R7.1 · Ojo "Ocultar importes" de un toque. Usa el mismo ajuste local que Configuración › Apariencia (atributo data-ocultar en <html>,
 * recordado en localStorage), así que los dos interruptores siempre coinciden.
 * Uso en Shell: junto al botón Pregúntale de la barra superior (celular) y al lado del buscador (web): <OjoImportes />
 */
export function OjoImportes({ className = "" }: { className?: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(leerAjuste("ocultar") === "1");
    sync();
    window.addEventListener("lb:ajustes", sync);
    return () => window.removeEventListener("lb:ajustes", sync);
  }, []);
  return (
    <button type="button" className={`hm-ojo ${className}`} aria-pressed={on} aria-label={on ? "Mostrar importes" : "Ocultar importes"} title={on ? "Mostrar importes" : "Ocultar importes"}
      onClick={() => fijarAjuste("ocultar", on ? null : "1")}>
      <Icono n={on ? "ocultar" : "ver"} />
    </button>
  );
}
