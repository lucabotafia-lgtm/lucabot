import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, isDemo, serverApiUrl } from "@/lib/session";

export async function POST(req: NextRequest) {
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  if (session && !isDemo()) {
    try {
      await fetch(`${serverApiUrl()}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${session}` }, cache: "no-store" });
    } catch { /* igual se borra la cookie */ }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
