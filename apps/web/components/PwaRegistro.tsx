"use client";

import { useEffect } from "react";

/** Registra el service worker mínimo (X1 v2). No cachea el API; solo permite instalar la web como app. */
export function PwaRegistro() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return null;
}
