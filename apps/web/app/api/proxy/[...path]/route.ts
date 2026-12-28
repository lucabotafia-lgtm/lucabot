import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, serverApiUrl } from "@/lib/session";

// Reenvía /api/proxy/<ruta> → <API_URL>/<ruta> con Authorization: Bearer <cookie>.
async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  if (!session) {
    return NextResponse.json({ error: { code: "sin_sesion", message: "Tu sesión venció. Pide otro enlace con /web." } }, { status: 401 });
  }
  const url = `${serverApiUrl()}/${path.join("/")}${req.nextUrl.search}`;
  // Fastify responde 400 si llega Content-Type: application/json con cuerpo vacío (p. ej. DELETE), así que solo se reenvía el tipo cuando hay cuerpo
  const body = ["GET", "HEAD"].includes(req.method) ? undefined : await req.text();
  const hasBody = !!body;
  const upstream = await fetch(url, {
    method: req.method,
    headers: {
      Authorization: `Bearer ${session}`,
      ...(hasBody ? { "Content-Type": req.headers.get("content-type") ?? "application/json" } : {}),
    },
    body: hasBody ? body : undefined,
    cache: "no-store",
  });
  // binarios (PDF) pasan tal cual, con su nombre de archivo; lo demás como texto
  const ct = upstream.headers.get("content-type") ?? "application/json";
  const out = /^(application\/pdf|application\/octet-stream|image\/)/.test(ct) ? await upstream.arrayBuffer() : await upstream.text();
  const headers: Record<string, string> = { "Content-Type": ct };
  const cd = upstream.headers.get("content-disposition");
  if (cd) headers["Content-Disposition"] = cd;
  return new NextResponse(out, { status: upstream.status, headers });
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
