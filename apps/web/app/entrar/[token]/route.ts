import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, cookieOptions, isDemo, serverApiUrl } from "@/lib/session";

// GET /entrar/:token  → canjea el enlace de WhatsApp (GET /auth/link/:token) y fija la cookie.
// GET /entrar/dev?phone=51999000001 → POST /auth/dev (solo con DEV_LOGIN en el API) o demo.
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const nextParam = req.nextUrl.searchParams.get("next") ?? "/";
  const safeNext = /^\/(?!\/)[a-zA-Z0-9/_\-?=&.%,:]*$/.test(nextParam) ? nextParam : "/"; // permite ?t=…&q=… (asistente, PDF), nunca //otro-dominio
  const home = new URL(safeNext, req.url);
  const vencido = new URL("/entrar/vencido", req.url);

  if (token === "dev") {
    if (isDemo()) {
      const res = NextResponse.redirect(home);
      res.cookies.set(SESSION_COOKIE, "demo", cookieOptions());
      return res;
    }
    const phone = req.nextUrl.searchParams.get("phone") ?? "";
    try {
      const r = await fetch(`${serverApiUrl()}/auth/dev`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
        cache: "no-store",
      });
      if (!r.ok) throw new Error(String(r.status));
      const data = (await r.json()) as { session: string };
      const res = NextResponse.redirect(home);
      res.cookies.set(SESSION_COOKIE, data.session, cookieOptions());
      return res;
    } catch {
      vencido.searchParams.set("motivo", "dev");
      return NextResponse.redirect(vencido);
    }
  }

  if (isDemo()) {
    const res = NextResponse.redirect(home);
    res.cookies.set(SESSION_COOKIE, "demo", cookieOptions());
    return res;
  }

  try {
    const r = await fetch(`${serverApiUrl()}/auth/link/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const data = (await r.json()) as { session: string };
    if (!data.session) throw new Error("sin sesión");
    const res = NextResponse.redirect(home);
    res.cookies.set(SESSION_COOKIE, data.session, cookieOptions());
    return res;
  } catch {
    return NextResponse.redirect(vencido);
  }
}
