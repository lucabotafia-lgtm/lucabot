import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";

// Sin sesión (y sin modo demo) todo redirige a la pantalla de enlace vencido.
export function middleware(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_DEMO === "1") return NextResponse.next();
  const has = req.cookies.has(SESSION_COOKIE);
  if (has) return NextResponse.next();
  const url = new URL("/entrar/vencido", req.url);
  url.searchParams.set("motivo", "sin_sesion");
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!entrar|api/proxy|salir|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|sw.js|icons/).*)"],
};
