"use client";

// Asistente global "Pregúntale" (A1 · R7.7 · R7.8): hoja en celular, panel lateral en PC, con conversación corta de la sesión,
// respuestas en tarjeta, Aprobar / Rechazar / Deshacer, dos chips cuando duda, "Ir a Asesor IA" si se alarga y dictado
// con la API de voz del navegador (si existe). Habla con POST /api/asistente (apps/api/src/modules/asistente.ts).
import { Icono } from "./Icono";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Sheet } from "./Sheet";
import { apiAsistente, type Accion, type PropuestaItem, type Respuesta } from "@/lib/api.asistente";
import { soles } from "@/lib/format";

type Turno = { id: number; rol: "me" | "ai"; texto?: string; r?: Respuesta; usadas?: boolean };
const KEY = "lb:asistente:conv";
const MAX_TURNOS = 24;

function leer(): Turno[] { try { const v = sessionStorage.getItem(KEY); return v ? (JSON.parse(v) as Turno[]) : []; } catch { return []; } }
function guardar(t: Turno[]) { try { sessionStorage.setItem(KEY, JSON.stringify(t.slice(-MAX_TURNOS))); } catch { /* sin storage */ } }

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null; start: () => void; stop: () => void };
function speechCtor(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Botón de la barra superior: en celular "🎙️ Pregúntale"; en PC un buscador como el Preview ("🔍 Pregúntale o busca…") */
export function AsistenteBarra({ onOpen }: { onOpen: (texto?: string) => void }) {
  const [q, setQ] = useState("");
  return (
    <>
      <button className="askbtn as-mob" onClick={() => onOpen()}><Icono n="voz" size={15} style={{ marginRight: 6 }} />Pregúntale</button>
      <form className="askweb as-pc" onSubmit={(e) => { e.preventDefault(); onOpen(q.trim() || undefined); setQ(""); }} role="search">
        <Icono n="buscar" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder='Pregúntale o busca… "dame el flujo del mes"' aria-label="Pregúntale a LucaBot" onFocus={() => { if (!q) onOpen(); }} />
        <button type="button" className="askbtn" aria-label="Hablar" onClick={() => onOpen("🎙️")}><Icono n="voz" size={16} /></button>
      </form>
    </>
  );
}

export function AsistenteSheet({ open, onClose, inicial }: { open: boolean; onClose: () => void; inicial?: string }) {
  const router = useRouter();
  const [conv, setConv] = useState<Turno[]>([]);
  const [texto, setTexto] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [grabando, setGrabando] = useState(false);
  const [hayVoz, setHayVoz] = useState(false);
  const [soloUno, setSoloUno] = useState<number | null>(null);
  const esperando = useRef<{ monto_para: string; prefijo: string } | null>(null);
  const rec = useRef<SpeechRec | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const inicialUsado = useRef<string | undefined>(undefined);

  useEffect(() => { setConv(leer()); setHayVoz(!!speechCtor()); }, []);
  useEffect(() => { if (open) setTimeout(() => end.current?.scrollIntoView({ block: "end" }), 60); }, [open, conv.length, busy]);

  const push = useCallback((t: Turno[]) => { setConv((c) => { const n = [...c, ...t].slice(-MAX_TURNOS); guardar(n); return n; }); }, []);

  const enviar = useCallback(async (raw?: string) => {
    const m = (raw ?? texto).trim();
    if (!m || busy) return;
    setTexto(""); setErr(null); setSoloUno(null);
    // "¿Cuánto fue el taxi?" → si responde solo un número, se completa con el prefijo que mandó el API
    const esp = esperando.current;
    const solo = /^\s*(?:s\/\.?\s*)?\d+(?:[.,]\d{1,2})?\s*(?:soles)?\s*$/i.test(m);
    const final = esp && solo ? `${esp.prefijo} ${m.replace(/[^\d.,]/g, "")}` : m;
    esperando.current = null;
    push([{ id: Date.now(), rol: "me", texto: m }]);
    setBusy(true);
    try {
      const historial = conv.length;
      const r = await apiAsistente.preguntar({ texto: final, historial });
      if (r.tipo === "texto" && r.esperando) esperando.current = r.esperando;
      push([{ id: Date.now() + 1, rol: "ai", r }]);
      if (r.tipo === "navegar") { setTimeout(() => { router.push(r.href); onClose(); }, 650); }
      if (r.tipo === "registro" || r.tipo === "cambios") window.dispatchEvent(new Event("lb:refresh"));
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo enviar"); setTexto(m); }
    finally { setBusy(false); }
  }, [texto, busy, conv.length, push, router, onClose]);

  // texto inicial desde el buscador de PC ("🎙️" = empezar dictando)
  useEffect(() => {
    if (!open || !inicial || inicialUsado.current === inicial) return;
    inicialUsado.current = inicial;
    if (inicial === "🎙️") { setTimeout(() => dictar(), 200); return; }
    setTimeout(() => enviar(inicial), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inicial]);

  const marcarUsadas = (id: number) => setConv((c) => { const n = c.map((t) => (t.id === id ? { ...t, usadas: true } : t)); guardar(n); return n; });

  const accion = async (a: Accion, turnoId: number) => {
    if (busy) return;
    setErr(null);
    try {
      if (a.tipo === "navegar" || a.tipo === "asesor") { router.push(a.href); onClose(); return; }
      if (a.tipo === "enviar") { await enviar(a.texto); return; }
      setBusy(true);
      let r: Respuesta;
      if (a.tipo === "aprobar") r = await apiAsistente.aprobar(a.propuesta_id, a.solo ? [a.solo] : undefined);
      else if (a.tipo === "rechazar") r = await apiAsistente.rechazar(a.propuesta_id);
      else r = await apiAsistente.deshacer(a.tx_ids);
      marcarUsadas(turnoId);
      setSoloUno(null);
      push([{ id: Date.now(), rol: "ai", r }]);
      window.dispatchEvent(new Event("lb:refresh"));
      router.refresh();
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  };

  const dictar = () => {
    const C = speechCtor();
    if (!C) return;
    if (grabando) { rec.current?.stop(); return; }
    const r = new C();
    r.lang = "es-PE"; r.interimResults = true; r.continuous = false;
    let final = "";
    r.onresult = (e) => { final = Array.from({ length: e.results.length }, (_, i) => e.results[i]?.[0]?.transcript ?? "").join(" "); setTexto(final); };
    r.onend = () => { setGrabando(false); rec.current = null; if (final.trim()) void enviar(final); };
    r.onerror = () => { setGrabando(false); rec.current = null; };
    rec.current = r;
    setGrabando(true);
    try { r.start(); } catch { setGrabando(false); }
  };

  const limpiar = () => { setConv([]); guardar([]); esperando.current = null; setSoloUno(null); };

  return (
    <Sheet open={open} onClose={onClose} title={<span className="brandmark">● LucaBot</span>}>
      <div className="as-head"><small className="muted">escribe o habla · Esc cierra</small>{conv.length > 0 && <button className="link as-clear" onClick={limpiar}>Limpiar</button>}</div>
      <div className="as-conv" aria-live="polite">
        {conv.length === 0 && (
          <>
            <div className="bubai"><span>Hola 👋 Pregúntame o pídeme cosas. Te llevo a una pantalla, te respondo con tus números o registro lo que me digas.</span></div>
            <div className="askchips">
              {[["Dame el flujo del mes", "dame el flujo del mes"], ["¿Cuánto gasté hoy?", "¿cuánto gasté hoy?"], ["Registra 25 de almuerzo con Yape", "registra 25 de almuerzo con yape"], ["¿Qué pagos vienen?", "próximos pagos"]].map(([l, t]) => (
                <button key={t} className="chip" onClick={() => enviar(t)}>{l}</button>
              ))}
            </div>
          </>
        )}
        {conv.map((t) => t.rol === "me"
          ? <div key={t.id} className="bubme"><span>{t.texto}</span></div>
          : t.r ? <Burbuja key={t.id} r={t.r} usadas={!!t.usadas} soloUno={soloUno === t.id} onSoloUno={() => setSoloUno(soloUno === t.id ? null : t.id)} onAccion={(a) => accion(a, t.id)} /> : null)}
        {busy && <div className="bubai"><span className="muted">Pensando…</span></div>}
        {err && <div className="bubai"><span style={{ color: "var(--bad)" }}>{err}</span></div>}
        <div ref={end} />
      </div>
      <form className="askin" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        <input ref={input} className="as-input" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={grabando ? "Escuchando…" : esperando.current ? `Monto de ${esperando.current.monto_para.toLowerCase()}…` : "Escribe o toca el micro…"} aria-label="Pregunta" autoComplete="off" />
        {hayVoz && <button type="button" className={`as-mic${grabando ? " on" : ""}`} aria-label={grabando ? "Detener dictado" : "Dictar"} aria-pressed={grabando} onClick={dictar}><Icono n="voz" size={16} /></button>}
        <button type="submit" className="as-send" aria-label="Enviar" disabled={busy || !texto.trim()}><Icono n="enviar" size={16} /></button>
      </form>
      <p className="hint" style={{ margin: "6px 0 0" }}>Lo que hace solo y lo que pregunta lo eliges en <Link href="/configuracion/asistente" className="link" onClick={onClose}>Configuración › Asistente</Link>.</p>
    </Sheet>
  );
}

function Burbuja({ r, usadas, soloUno, onSoloUno, onAccion }: { r: Respuesta; usadas: boolean; soloUno: boolean; onSoloUno: () => void; onAccion: (a: Accion) => void }) {
  const texto = r.texto.split("\n").map((l, i) => <span key={i} style={{ display: "block" }}>{l}</span>);
  const principales = r.acciones.filter((a) => !(a.tipo === "aprobar" && a.solo));
  const solos = r.acciones.filter((a) => a.tipo === "aprobar" && a.solo);
  const vigentes = usadas ? principales.filter((a) => a.tipo === "navegar" || a.tipo === "asesor" || a.tipo === "enviar") : principales;
  return (
    <>
      <div className="bubai"><span>{texto}</span></div>
      {r.tipo === "tarjeta" && (
        <div className="as-card">
          <div className="lbl" style={{ margin: "0 0 4px" }}>{r.titulo}</div>
          {r.lineas.map((l, i) => <div key={i} className="row" style={{ padding: "3px 0", fontSize: 12 }}><span>{l.a}</span>{l.b !== undefined && <b>{l.b}</b>}</div>)}
        </div>
      )}
      {r.tipo === "registro" && <div className="as-card"><Item it={r.propuesta} /></div>}
      {r.tipo === "cambios" && (
        <div className="as-card">
          <div className="lbl" style={{ margin: "0 0 4px" }}>{r.requiere_ok ? "Cambios por aprobar" : "Registrado"}</div>
          {r.items.map((it) => <Item key={it.n} it={it} />)}
          <p className="hint" style={{ margin: "4px 0 0" }}><Icono n="repetir" size={16} style={{ marginRight: 6 }} />= mueve plata entre cuentas</p>
        </div>
      )}
      {(vigentes.length > 0 || (solos.length > 1 && !usadas)) && (
        <div className="askchips">
          {vigentes.map((a, i) => <button key={i} className={`chip${a.tipo === "aprobar" ? " ok" : a.tipo === "rechazar" ? " no" : ""}`} onClick={() => onAccion(a)}>{a.label}</button>)}
          {solos.length > 1 && !usadas && <button className="chip" aria-pressed={soloUno} onClick={onSoloUno}>Solo uno</button>}
        </div>
      )}
      {soloUno && solos.length > 1 && !usadas && (
        <div className="askchips">{solos.map((a, i) => <button key={i} className="chip ok" onClick={() => onAccion(a)}>{a.label}</button>)}</div>
      )}
    </>
  );
}

function Item({ it }: { it: PropuestaItem }) {
  return (
    <div className="row" style={{ padding: "4px 0", fontSize: 12, alignItems: "flex-start" }}>
      <span>
        {it.mueve_plata && <span title="Mueve plata entre cuentas" aria-label="mueve plata"><Icono n="repetir" size={16} /></span>}
        <b>{it.descripcion}</b>{it.cuenta ? ` · ${it.cuenta}` : ""}{it.categoria ? ` · ${it.categoria}` : ""}
        {it.aviso && <><br /><small style={{ color: "var(--warn, #b7791f)" }}><Icono n="aviso" size={16} style={{ marginRight: 6 }} />{it.aviso}</small></>}
      </span>
      <b className="amt" style={{ whiteSpace: "nowrap" }}>{it.tipo === "ingreso" ? "+" : ""}{soles(it.monto_cents)}</b>
    </div>
  );
}
