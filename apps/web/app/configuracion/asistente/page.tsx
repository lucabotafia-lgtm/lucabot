"use client";

// Configuración › Asistente (R7.8): qué hace solo y qué pregunta, por tipo de acción. Lo respetan el "Pregúntale" de la web y el bot.
import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useState } from "react";
import { apiAsistente, type AccionKey, type AccionPermiso, type PermisoModo } from "@/lib/api.asistente";
import { useQuery } from "@/components/useQuery";
import { ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

export default function AsistenteConfigPage() {
  const { data, loading, error, refetch } = useQuery(() => apiAsistente.permisos(), []);
  return (
    <div className="fade-up">
      <PageTitle>Configuración › 🤖 Asistente</PageTitle>
      <Link href="/configuracion" className="link" style={{ display: "inline-block", padding: "0 0 10px", fontSize: 14 }}>‹ Configuración</Link>
      {error && <ErrorCard msg={error} retry={refetch} />}
      {loading || !data ? <SkCard lines={7} /> : <Permisos items={data.acciones} />}
    </div>
  );
}

function Permisos({ items }: { items: AccionPermiso[] }) {
  const [list, setList] = useState(items);
  const [toast, show] = useToast();
  const set = async (key: AccionKey, modo: PermisoModo) => {
    const prev = list;
    setList(list.map((a) => (a.key === key ? { ...a, modo } : a)));
    try { const r = await apiAsistente.setPermisos({ [key]: modo }); setList(r.acciones); show(modo === "solo" ? "Lo hará solo" : "Te preguntará antes"); }
    catch (e) { setList(prev); show((e as Error).message || "No se pudo guardar"); }
  };
  const restablecer = async () => {
    const patch = Object.fromEntries(list.map((a) => [a.key, a.default])) as Partial<Record<AccionKey, PermisoModo>>;
    try { const r = await apiAsistente.setPermisos(patch); setList(r.acciones); show("Valores recomendados"); } catch (e) { show((e as Error).message); }
  };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card as-perm">
        <div className="lbl" style={{ marginBottom: 4 }}><Icono n="asistente" size={16} style={{ marginRight: 6 }} />Qué hace solo y qué pregunta</div>
        <p className="hint" style={{ margin: "0 0 8px" }}>Vale para el Pregúntale de la web y para WhatsApp. <b>Solo</b>: lo hace y te deja Deshacer. <b>Pregunta</b>: te muestra la propuesta y espera tu OK.</p>
        {list.map((a) => (
          <div key={a.key} className="row" style={{ alignItems: "center", gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0 }}>{a.emoji} {a.label}{a.mueve_plata ? <span className="chip c-pur" style={{ marginLeft: 6, fontSize: 10 }}>mueve plata</span> : null}<br /><small className="muted">{a.hint}</small></span>
            <div className="seg" role="radiogroup" aria-label={a.label} style={{ width: 190, flex: "none" }}>
              <button role="radio" aria-checked={a.modo === "solo"} aria-pressed={a.modo === "solo"} onClick={() => set(a.key, "solo")}>Solo</button>
              <button role="radio" aria-checked={a.modo === "pregunta"} aria-pressed={a.modo === "pregunta"} onClick={() => set(a.key, "pregunta")}>Pregunta</button>
            </div>
          </div>
        ))}
        <button className="btn block ghost" style={{ marginTop: 10 }} onClick={restablecer}>Volver a lo recomendado</button>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}><Icono n="chat" size={16} style={{ marginRight: 6 }} />También por chat</div>
        <p style={{ fontSize: 13, margin: 0 }}>Escríbele al asistente o a WhatsApp: <i>"no me preguntes para registrar gastos, pero sí para mover plata"</i> y se ajusta solo.</p>
        <p className="hint">Por WhatsApp, lo que mueve plata se anota directo y lo puedes deshacer, salvo que elijas “Pregunta” aquí o se lo pidas por chat. Cuando pregunta, te dice cuánto, de qué cuenta sale y a cuál va; basta con responder “ok”.</p>
      </div>
      <Toast msg={toast} />
    </div>
  );
}
