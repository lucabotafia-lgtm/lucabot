import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, serverApiUrl } from "@/lib/session";

// Subida de archivos de Importar: reenvía el multipart tal cual (binario) a POST <API_URL>/api/importar/subir con la sesión de la cookie.
// El proxy general (/api/proxy) lee el cuerpo como texto y rompería los ZIP/Excel, por eso esta ruta aparte dentro del módulo.
export async function POST(req: NextRequest) {
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  if (!session) return NextResponse.json({ error: { code: "sin_sesion", message: "Tu sesión venció. Pide otro enlace con /web." } }, { status: 401 });
  const body = await req.arrayBuffer();
  const upstream = await fetch(`${serverApiUrl()}/api/importar/subir`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session}`, "Content-Type": req.headers.get("content-type") ?? "multipart/form-data" },
    body,
    cache: "no-store",
  });
  const text = await upstream.text();
  return new NextResponse(text, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json" } });
}
