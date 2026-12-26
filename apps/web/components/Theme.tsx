"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Theme = "claro" | "oscuro" | "auto";
const KEY = "lb_theme";

const Ctx = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: "auto", setTheme: () => {} });

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", t === "oscuro" ? "dark" : "light");
}

/** Script inline para aplicar el tema guardado antes de pintar (evita el parpadeo). */
export const THEME_BOOT = `(function(){try{var t=localStorage.getItem("${KEY}");var q=new URLSearchParams(location.search).get("tema");if(q){t=q;localStorage.setItem("${KEY}",q)}if(t==="oscuro")document.documentElement.setAttribute("data-theme","dark");else if(t==="claro")document.documentElement.setAttribute("data-theme","light");}catch(e){}})();`;

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setT] = useState<Theme>("auto");
  useEffect(() => {
    const t = (localStorage.getItem(KEY) as Theme | null) ?? "auto";
    setT(t);
  }, []);
  const setTheme = useCallback((t: Theme) => {
    setT(t);
    localStorage.setItem(KEY, t);
    applyTheme(t);
  }, []);
  return <Ctx.Provider value={{ theme, setTheme }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
