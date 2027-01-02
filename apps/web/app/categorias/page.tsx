"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiCuentas, type CategoriaFull, type Nature, type Regla } from "@/lib/api.cuentas";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

type Kind = "gasto" | "ingreso";

const EMOJIS = ["🏷️", "🍔", "☕", "🛒", "🍽️", "🍬", "🛵", "🚗", "⛽", "🏠", "💡", "📱", "💊", "🏥", "🎓", "📚", "🎬", "🎮", "🍻", "🎉", "👕", "👟", "💇", "🧴", "🐶", "🐾", "🏋️", "⚽", "✈️", "🏖️", "🎁", "💐", "👶", "🧸", "💻", "🔧", "🧾", "💳", "🏦", "💰", "💼", "🪙", "📈", "🎵", "🧘", "🚌", "🍕", "🥗", "📦", "❤️"];

export default function Categorias() {
  const [kind, setKind] = useState<Kind>("gasto");
  const { data, loading, error, refetch } = useQuery(() => apiCuentas.categorias(), []);
  const [edit, setEdit] = useState<CategoriaFull | null>(null);
  const [nuevo, setNuevo] = useState<{ parent: CategoriaFull | null } | null>(null);
  const [ordenar, setOrdenar] = useState(false);
  const [verOcultas, setVerOcultas] = useState(false);
  const [regla, setRegla] = useState<Regla | null>(null);
  const [toast, show] = useToast();

  useEffect(() => { if (window.location.hash === "#ingresos") setKind("ingreso"); }, []);

  const items = useMemo(() => (data?.items ?? []).filter((c) => c.kind === kind), [data, kind]);
  const visibles = items.filter((c) => !c.hidden);
  const ocultas = items.filter((c) => c.hidden);
  const roots = useMemo(() => (data?.items ?? []).filter((c) => !c.hidden), [data]);

  async function mover(c: CategoriaFull, dir: -1 | 1, siblings: CategoriaFull[]) {
    const i = siblings.findIndex((x) => x.id === c.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= siblings.length) return;
    const ids = siblings.map((x) => x.id);
    const tmp = ids[i]!; ids[i] = ids[j]!; ids[j] = tmp;
    try { await apiCuentas.reordenarCategorias(ids); refetch(); } catch (e) { show((e as Error).message); }
  }
  async function ocultar(c: CategoriaFull, hidden: boolean) {
    try { await apiCuentas.editarCategoria(c.id, { hidden }); show(hidden ? `${c.name} oculta. LucaBot ya no la ofrece; lo registrado antes la conserva.` : `${c.name} visible otra vez.`); setEdit(null); refetch(); }
    catch (e) { show((e as Error).message); }
  }

  if (error) return <div className="fade-up"><PageTitle>Categorías</PageTitle><ErrorCard msg={error} retry={refetch} /></div>;

  return (
    <div className="fade-up">
      <PageTitle extra={<Link href="/mas" className="link">‹ Más</Link>}>Categorías</PageTitle>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <div className="seg" role="tablist">
          {(["gasto", "ingreso"] as Kind[]).map((k) => <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); history.replaceState(null, "", k === "ingreso" ? "#ingresos" : "#gastos"); }}>{k === "gasto" ? <><Icono n="gastar" size={16} style={{ marginRight: 6 }} />Gastos</> : <><Icono n="efectivo" size={16} style={{ marginRight: 6 }} />Ingresos</>}</button>)}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn sm ghost" aria-pressed={ordenar} onClick={() => setOrdenar(!ordenar)} style={ordenar ? { background: "var(--teal-s)" } : undefined}>{ordenar ? "✓ Listo" : "↕ Ordenar"}</button>
          <button className="btn sm" onClick={() => setNuevo({ parent: null })}>+ Nueva categoría</button>
        </div>
      </div>

      {loading || !data ? <SkCard lines={6} /> : visibles.length === 0 ? (
        <Empty icono="categorias" title={`Sin categorías de ${kind === "gasto" ? "gasto" : "ingreso"} visibles`} example="Crea una nueva o muestra alguna de las ocultas." />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {visibles.map((c) => {
            const kids = (c.children ?? []).filter((k) => !k.hidden);
            const kidsOcultas = (c.children ?? []).filter((k) => k.hidden);
            return (
              <div className="card" key={c.id} style={{ padding: "8px 12px" }}>
                <Fila c={c} onClick={() => setEdit(c)} ordenar={ordenar} onUp={() => mover(c, -1, visibles)} onDown={() => mover(c, 1, visibles)} />
                {kids.map((k) => <Fila key={k.id} c={k} sub onClick={() => setEdit(k)} ordenar={ordenar} onUp={() => mover(k, -1, kids)} onDown={() => mover(k, 1, kids)} />)}
                <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0 0 38px", flexWrap: "wrap", fontSize: 12 }}>
                  <button className="link" style={{ background: "none", border: 0, padding: 0 }} onClick={() => setNuevo({ parent: c })}>+ Subcategoría</button>
                  {kidsOcultas.length > 0 && verOcultas && kidsOcultas.map((k) => <button key={k.id} className="chip c-line" style={{ opacity: .7 }} onClick={() => setEdit(k)}>{k.emoji} {k.name} · oculta</button>)}
                  {kidsOcultas.length > 0 && !verOcultas && <small className="muted">{kidsOcultas.length} oculta{kidsOcultas.length > 1 ? "s" : ""}</small>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data && ocultas.length + items.flatMap((c) => c.children ?? []).filter((k) => k.hidden).length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button className="btn sm ghost" onClick={() => setVerOcultas(!verOcultas)}>{verOcultas ? "Esconder ocultas" : `Ver ocultas (${ocultas.length + items.flatMap((c) => c.children ?? []).filter((k) => k.hidden).length})`}</button>
          {verOcultas && ocultas.length > 0 && (
            <div className="card" style={{ marginTop: 8, padding: "8px 12px", opacity: .8 }}>
              <div className="lbl" style={{ marginBottom: 4 }}>Ocultas</div>
              {ocultas.map((c) => <div className="row" key={c.id}><span>{c.emoji} {c.name}{c.children?.length ? <small className="muted"> · {c.children.length} sub</small> : null}</span><button className="btn sm ghost" onClick={() => ocultar(c, false)}>Mostrar</button></div>)}
            </div>
          )}
        </div>
      )}

      <p className="hint">Toca una categoría para editarla. Las de LucaBot no se editan, pero puedes ocultarlas; lo que creas tú ✨ se edita completo. Por WhatsApp: "nueva categoría Gym" o "nueva categoría Croquetas bajo Mascotas".</p>

      {data && <Reglas rules={data.rules} roots={roots} onCambiar={(r) => setRegla(r)} onBorrar={async (r) => { try { await apiCuentas.borrarRegla(r.id); show(`Olvidé "${r.match_value}".`); refetch(); } catch (e) { show((e as Error).message); } }} />}

      <EditarSheet c={edit} roots={roots} onClose={() => setEdit(null)} onDone={(m) => { show(m); setEdit(null); refetch(); }} onHide={(h) => edit && ocultar(edit, h)} />
      <NuevaSheet open={!!nuevo} parent={nuevo?.parent ?? null} kind={kind} roots={roots} onClose={() => setNuevo(null)} onDone={(m) => { show(m); setNuevo(null); refetch(); }} />
      <ReglaSheet r={regla} roots={roots} onClose={() => setRegla(null)} onDone={(m) => { show(m); setRegla(null); refetch(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function Fila({ c, sub = false, onClick, ordenar, onUp, onDown }: { c: CategoriaFull; sub?: boolean; onClick: () => void; ordenar: boolean; onUp: () => void; onDown: () => void }) {
  return (
    <div className="row" style={{ paddingLeft: sub ? 38 : 0, borderBottom: "1px solid var(--line)" }}>
      <button onClick={onClick} style={{ background: "none", border: 0, padding: 0, textAlign: "left", display: "flex", gap: 10, alignItems: "center", minWidth: 0, flex: 1, minHeight: 36, color: "var(--fg)" }}>
        <span aria-hidden style={{ fontSize: sub ? 16 : 20, width: 28, textAlign: "center", flex: "none" }}>{c.emoji}</span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: sub ? 500 : 600, fontSize: sub ? 13 : 14 }}>{c.name}{c.user_id ? <span title="Creada por ti"> ✨</span> : null}</span>
          <small className="muted">{c.kind === "gasto" ? [c.nature === "necesidad" ? "necesidad" : c.nature === "gusto" ? "gusto" : null, c.is_fixed ? "fijo" : "variable"].filter(Boolean).join(" · ") : "ingreso"}</small>
        </span>
      </button>
      {ordenar ? (
        <span style={{ display: "flex", gap: 4 }}>
          <button className="btn sm ghost" aria-label="Subir" onClick={onUp} style={{ minWidth: 36, padding: "4px 8px" }}>▲</button>
          <button className="btn sm ghost" aria-label="Bajar" onClick={onDown} style={{ minWidth: 36, padding: "4px 8px" }}>▼</button>
        </span>
      ) : <span className="muted" aria-hidden>›</span>}
    </div>
  );
}

function Form({ kind, v, setV, roots, selfId, isSub }: { kind: Kind; v: FormState; setV: (f: FormState) => void; roots: CategoriaFull[]; selfId?: string; isSub: boolean }) {
  const padres = roots.filter((r) => r.kind === kind && r.id !== selfId);
  return (
    <>
      <label className="lbl" style={{ display: "block" }}>Nombre</label>
      <input className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={kind === "gasto" ? "Ej. Gym, Mascotas del trabajo" : "Ej. Propinas, Bonos"} maxLength={40} autoFocus />
      <label className="lbl" style={{ display: "block", marginTop: 10 }}>Emoji</label>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <span style={{ fontSize: 30, width: 44, textAlign: "center" }}>{v.emoji}</span>
        <input className="field" value={v.emoji} onChange={(e) => setV({ ...v, emoji: e.target.value.slice(-2) })} style={{ maxWidth: 90, textAlign: "center" }} aria-label="Emoji" />
        <small className="muted">o elige uno:</small>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))", gap: 4, marginTop: 6, maxHeight: 128, overflowY: "auto" }}>
        {EMOJIS.map((e) => <button key={e} onClick={() => setV({ ...v, emoji: e })} aria-pressed={v.emoji === e} style={{ fontSize: 20, padding: 4, border: "1px solid", borderColor: v.emoji === e ? "var(--teal)" : "transparent", borderRadius: 8, background: v.emoji === e ? "var(--teal-s)" : "transparent" }}>{e}</button>)}
      </div>
      {kind === "gasto" && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>¿Necesidad o gusto?</label>
          <div className="seg" role="radiogroup" style={{ width: "100%" }}>
            {(["necesidad", "gusto"] as Nature[]).map((n) => <button key={n} role="radio" aria-checked={v.nature === n} aria-pressed={v.nature === n} onClick={() => setV({ ...v, nature: n })} style={{ flex: 1 }}>{n === "necesidad" ? "🧱 Necesidad" : "🎈 Gusto"}</button>)}
          </div>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>¿Fijo o variable?</label>
          <div className="seg" role="radiogroup" style={{ width: "100%" }}>
            <button role="radio" aria-checked={!v.is_fixed} aria-pressed={!v.is_fixed} onClick={() => setV({ ...v, is_fixed: false })} style={{ flex: 1 }}>Variable · cuenta para tu meta diaria</button>
            <button role="radio" aria-checked={v.is_fixed} aria-pressed={v.is_fixed} onClick={() => setV({ ...v, is_fixed: true })} style={{ flex: 1 }}>Fijo · alquiler, cuotas</button>
          </div>
        </>
      )}
      {(isSub || v.parent_id) && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Dentro de</label>
          <select className="field" value={v.parent_id ?? ""} onChange={(e) => setV({ ...v, parent_id: e.target.value || null })}>
            <option value="">— Principal (sin padre) —</option>
            {padres.map((p) => <option key={p.id} value={p.id}>{p.emoji} {p.name}</option>)}
          </select>
        </>
      )}
      {!isSub && !v.parent_id && padres.length > 0 && (
        <button className="link" style={{ background: "none", border: 0, padding: 0, marginTop: 8 }} onClick={() => setV({ ...v, parent_id: padres[0]?.id ?? null })}>Hacerla subcategoría de…</button>
      )}
    </>
  );
}

type FormState = { name: string; emoji: string; nature: Nature | null; is_fixed: boolean; parent_id: string | null };

function EditarSheet({ c, roots, onClose, onDone, onHide }: { c: CategoriaFull | null; roots: CategoriaFull[]; onClose: () => void; onDone: (m: string) => void; onHide: (hidden: boolean) => void }) {
  const [v, setV] = useState<FormState>({ name: "", emoji: "🏷️", nature: null, is_fixed: false, parent_id: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (c) { setV({ name: c.name, emoji: c.emoji, nature: c.nature, is_fixed: c.is_fixed, parent_id: c.parent_id }); setErr(null); setConfirm(false); } }, [c]);
  if (!c) return null;
  const propia = !!c.user_id;
  const tieneHijas = (c.children?.length ?? 0) > 0;
  async function guardar() {
    if (!c) return;
    if (v.name.trim().length < 1) { setErr("Ponle un nombre"); return; }
    setBusy(true); setErr(null);
    try { await apiCuentas.editarCategoria(c.id, { name: v.name.trim(), emoji: v.emoji || "🏷️", nature: c.kind === "gasto" ? v.nature : null, is_fixed: v.is_fixed, parent_id: tieneHijas ? null : v.parent_id }); onDone(`Guardado: ${v.emoji} ${v.name.trim()}`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function eliminar() {
    if (!c) return;
    setBusy(true); setErr(null);
    try { const r = await apiCuentas.borrarCategoria(c.id); onDone(r.action === "borrada" ? `Eliminé ${c.name}.` : `${c.name} tenía movimientos: quedó oculta (lo registrado la conserva).`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!c} onClose={onClose} title={propia ? "Editar categoría" : "Categoría de LucaBot"}>
      {propia ? <Form kind={c.kind} v={v} setV={setV} roots={roots} selfId={c.id} isSub={!!c.parent_id && !tieneHijas} /> : (
        <div className="card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 34 }}>{c.emoji}</div>
          <b>{c.name}</b>
          <p className="hint">Las categorías base no se editan para que los reportes de todos se lean igual. Puedes ocultarla, agregarle subcategorías o crear una propia con otro nombre.</p>
        </div>
      )}
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
        {propia && <button className="btn" onClick={guardar} disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button>}
        <button className="btn ghost" onClick={() => onHide(!c.hidden)} disabled={busy}>{c.hidden ? <><Icono n="ver" size={16} style={{ marginRight: 6 }} />Mostrar otra vez</> : <><Icono n="ocultar" size={16} style={{ marginRight: 6 }} />Ocultar</>}</button>
        {propia && (!confirm ? (
          <button className="btn ghost" onClick={() => setConfirm(true)} disabled={busy} style={{ color: "var(--bad)", borderColor: "var(--bad)" }}><Icono n="borrar" size={16} style={{ marginRight: 6 }} />Eliminar</button>
        ) : (
          <div className="card" style={{ borderColor: "var(--bad)", padding: 12 }}>
            <b>¿Eliminar "{c.name}"{tieneHijas ? " y sus subcategorías" : ""}?</b>
            <p className="hint" style={{ margin: "2px 0 10px" }}>Si ya tiene movimientos no se borra: se oculta y lo registrado la conserva.</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <button className="btn sm ghost" onClick={() => setConfirm(false)}>No, volver</button>
              <button className="btn sm danger" onClick={eliminar} disabled={busy}>Sí, eliminar</button>
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

function NuevaSheet({ open, parent, kind, roots, onClose, onDone }: { open: boolean; parent: CategoriaFull | null; kind: Kind; roots: CategoriaFull[]; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState<FormState>({ name: "", emoji: "🏷️", nature: "gusto", is_fixed: false, parent_id: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setV({ name: "", emoji: parent?.emoji ?? (kind === "ingreso" ? "💰" : "🏷️"), nature: parent?.nature ?? (kind === "gasto" ? "gusto" : null), is_fixed: parent?.is_fixed ?? false, parent_id: parent?.id ?? null }); setErr(null); } }, [open, parent, kind]);
  async function crear() {
    if (v.name.trim().length < 1) { setErr("Ponle un nombre"); return; }
    setBusy(true); setErr(null);
    try { const c = await apiCuentas.crearCategoria({ kind, name: v.name.trim(), emoji: v.emoji || "🏷️", nature: kind === "gasto" ? v.nature : null, is_fixed: v.is_fixed, parent_id: v.parent_id }); onDone(`✅ Creé ${c.emoji} ${c.name}. Ya puedes usarla desde WhatsApp.`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title={parent ? `Subcategoría de ${parent.emoji} ${parent.name}` : `Nueva categoría de ${kind === "gasto" ? "gasto" : "ingreso"}`}>
      <Form kind={kind} v={v} setV={setV} roots={roots} isSub={!!parent} />
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 14 }} onClick={crear} disabled={busy}>{busy ? "Creando…" : "Crear categoría"}</button>
    </Sheet>
  );
}

function Reglas({ rules, roots, onCambiar, onBorrar }: { rules: Regla[]; roots: CategoriaFull[]; onCambiar: (r: Regla) => void; onBorrar: (r: Regla) => void }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const texto = (r: Regla) => r.match_kind === "monto_menor" ? `Menos de ${sym()} ${r.match_value}` : r.match_value;
  return (
    <section style={{ marginTop: 18 }}>
      <div className="lbl" style={{ marginBottom: 8 }}><Icono n="asesor" size={16} style={{ marginRight: 6 }} />Reglas aprendidas · {rules.length}</div>
      <div className="card" style={{ padding: "8px 12px" }}>
        {rules.length === 0 ? <p className="hint" style={{ margin: "4px 0" }}>Cuando le cambies la categoría a un gasto en WhatsApp, LucaBot aprende la regla ("chisitos → Comida › Antojos") y aparece aquí.</p> : rules.map((r) => (
          <div className="row" key={r.id} style={{ flexWrap: "wrap" }}>
            <span style={{ minWidth: 0 }}><b>{texto(r)}</b> <span className="muted">→</span> {r.emoji} {r.label}<br /><small className="muted">{r.times_applied === 0 ? "aún no se aplicó" : r.times_applied === 1 ? "aplicada 1 vez" : `aplicada ${r.times_applied} veces`}</small></span>
            <span style={{ display: "flex", gap: 6 }}>
              <button className="btn sm ghost" onClick={() => onCambiar(r)}>Cambiar</button>
              {confirm === r.id ? <button className="btn sm danger" onClick={() => { setConfirm(null); onBorrar(r); }}>Sí, borrar</button> : <button className="btn sm ghost" style={{ color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => setConfirm(r.id)}>Borrar</button>}
            </span>
          </div>
        ))}
        {roots.length === 0 && null}
      </div>
    </section>
  );
}

function ReglaSheet({ r, roots, onClose, onDone }: { r: Regla | null; roots: CategoriaFull[]; onClose: () => void; onDone: (m: string) => void }) {
  const [catId, setCatId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (r) { setCatId(r.category_id); setErr(null); } }, [r]);
  if (!r) return null;
  const gastos = roots.filter((c) => c.kind === "gasto");
  const root = gastos.find((c) => c.id === catId || (c.children ?? []).some((k) => k.id === catId)) ?? null;
  async function guardar() {
    if (!r || !catId) return;
    setBusy(true); setErr(null);
    try { const x = await apiCuentas.cambiarRegla(r.id, catId); onDone(`"${r.match_value}" ahora va a ${x.label}.`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!r} onClose={onClose} title={`"${r.match_value}" va a…`}>
      <div className="chips">{gastos.map((c) => <button key={c.id} aria-pressed={root?.id === c.id} onClick={() => setCatId(c.id)}>{c.emoji} {c.name}</button>)}</div>
      {root && (root.children ?? []).filter((k) => !k.hidden).length > 0 && (
        <><div className="lbl" style={{ marginTop: 10, marginBottom: 4 }}>Subcategoría</div>
        <div className="chips sub">
          <button aria-pressed={catId === root.id} onClick={() => setCatId(root.id)}>{root.emoji} {root.name} en general</button>
          {(root.children ?? []).filter((k) => !k.hidden).map((k) => <button key={k.id} aria-pressed={catId === k.id} onClick={() => setCatId(k.id)}>{k.emoji} {k.name}</button>)}
        </div></>
      )}
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 14 }} onClick={guardar} disabled={busy || !catId}>{busy ? "Guardando…" : "Guardar regla"}</button>
    </Sheet>
  );
}
