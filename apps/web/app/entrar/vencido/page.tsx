import { Icono } from "@/components/Icono";
import Link from "next/link";

const MOTIVOS: Record<string, { t: string; d: string }> = {
  sin_sesion: { t: "Para entrar necesitas tu enlace", d: "Escríbele /web a LucaBot por WhatsApp y te llega un enlace que abre tu sesión por 30 días." },
  sesion: { t: "Tu sesión venció", d: "Escríbele /web a LucaBot por WhatsApp para recibir otro enlace." },
  salida: { t: "Cerraste sesión", d: "Cuando quieras volver, escríbele /web a LucaBot por WhatsApp." },
  dev: { t: "No pude abrir la sesión de prueba", d: "Revisa que el API esté corriendo con DEV_LOGIN=1 y que el número exista." },
};

export default async function Vencido({ searchParams }: { searchParams: Promise<{ motivo?: string }> }) {
  const { motivo } = await searchParams;
  const m = MOTIVOS[motivo ?? ""] ?? { t: "Este enlace venció", d: "Escríbele /web a LucaBot por WhatsApp para recibir otro." };
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24 }}>
      <div className="card fade-up" style={{ maxWidth: 420, width: "100%", textAlign: "center", padding: 28 }}>
        <div className="brandmark" style={{ fontSize: 30 }}>LucaBot</div>
        <p className="muted" style={{ margin: "2px 0 18px", fontSize: 13 }}>Tu Coach Financiero Personal</p>
        <div style={{ fontSize: 40 }}><Icono n="espera" size={16} /></div>
        <h1 style={{ fontSize: 20, marginTop: 8 }}>{m.t}</h1>
        <p style={{ color: "var(--muted)", fontSize: 14, margin: "8px 0 18px" }}>{m.d}</p>
        <div className="card" style={{ background: "var(--teal-s)", border: 0, textAlign: "left", fontSize: 13 }}>
          <b>Cómo se hace</b>
          <ol style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Abre el chat de LucaBot en WhatsApp.</li>
            <li>Escribe <b>/web</b> y envía.</li>
            <li>Toca el enlace que te llega. Vale 15 minutos y una sola vez.</li>
          </ol>
        </div>
        {process.env.NEXT_PUBLIC_DEMO === "1" && (
          <Link href="/entrar/dev" className="btn block" style={{ marginTop: 14 }}>Entrar a la demo</Link>
        )}
      </div>
    </main>
  );
}
