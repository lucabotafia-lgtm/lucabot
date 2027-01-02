"use client";

import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Account, Category } from "@/lib/types";
import { importar as I, type Batch, type ImportRow, type Mapping, type RowState } from "@/lib/api.compartidos";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const STATE: Record<RowState, [string, string]> = { nuevo: ["c-ok", "nuevo"], duplicado: ["c-line", "duplicado"], dudoso: ["c-warn", "dudoso"], sin_monto: ["c-bad", "sin monto"], omitido: ["c-line", "omitido"] };
const FIELDS: { k: keyof Mapping; label: string }[] = [
  { k: "fecha", label: "Fecha" }, { k: "monto", label: "Monto" }, { k: "cargo", label: "Cargo" }, { k: "abono", label: "Abono" }, { k: "descripcion", label: "Descripción" },
  { k: "categoria", label: "Categoría" }, { k: "cuenta", label: "Cuenta" }, { k: "tipo", label: "Tipo" }, { k: "hora", label: "Hora" }, { k: "operacion", label: "N.º operación" },
];

export default function LotePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const q = useQuery(() => I.lote(id), [id]);
  const cats = useQuery(async () => (await api.categories("gasto")).items as Category[], []);
  const accs = useQuery(async () => (await api.accounts()).items as Account[], []);
  const [filtro, setFiltro] = useState<"todos" | RowState | "fotos">("todos");
  const [busca, setBusca] = useState("");
  const [sheet, setSheet] = useState<null | "masa" | "mapeo" | "fila" | "importar">(null);
  const [fila, setFila] = useState<ImportRow | null>(null);
  const [masa, setMasa] = useState<{ description?: string; author?: string }>({});
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const b = q.data;

  // polling mientras procesa
  useEffect(() => {
    if (!b || (b.status !== "procesando" && b.status !== "importando")) return;
    const t = setTimeout(() => void q.refetch(), 1500);
    return () => clearTimeout(t);
  }, [b, q]);

  const catName = useMemo(() => { const m = new Map<string, string>(); for (const c of cats.data ?? []) { m.set(c.id, `${c.emoji} ${c.name}`); for (const h of c.children ?? []) m.set(h.id, `${c.emoji} ${c.name} › ${h.name}`); } return m; }, [cats.data]);
  const catList = useMemo(() => { const out: { id: string; label: string }[] = []; for (const c of cats.data ?? []) { out.push({ id: c.id, label: `${c.emoji} ${c.name}` }); for (const h of c.children ?? []) out.push({ id: h.id, label: `${c.emoji} ${c.name} › ${h.name}` }); } return out; }, [cats.data]);
  const accName = useMemo(() => new Map((accs.data ?? []).map((a) => [a.id, a.name])), [accs.data]);

  const rows = useMemo(() => {
    if (!b) return [];
    const t = busca.toLowerCase();
    return b.rows.filter((r) => (filtro === "todos" ? true : filtro === "fotos" ? !!r.image : r.state === filtro)).filter((r) => !t || r.description.toLowerCase().includes(t) || (r.author ?? "").toLowerCase().includes(t));
  }, [b, filtro, busca]);

  const apply = (r: { rows: ImportRow[]; summary: Batch["summary"] }) => q.setData((d) => (d ? { ...d, rows: r.rows, summary: r.summary } : d));

  async function setRows(where: Parameters<typeof I.filas>[1]["where"], set: Parameters<typeof I.filas>[1]["set"], ids?: number[]) {
    setBusy(true);
    try { const r = await I.filas(id, { where, ids, set }); apply(r); show(`${r.changed} fila${r.changed === 1 ? "" : "s"} actualizada${r.changed === 1 ? "" : "s"}.`); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); }
  }

  async function importarTodo() {
    setBusy(true);
    try { const r = await I.importar(id); show(`Listo: ${r.imported} movimientos importados.`); setSheet(null); void q.refetch(); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo importar"); } finally { setBusy(false); }
  }
  async function deshacer() {
    if (!confirm("¿Deshacer el lote completo? Se borran todos los movimientos que entraron con esta importación.")) return;
    setBusy(true);
    try { const r = await I.deshacer(id); show(`Se quitaron ${r.removed} movimientos.`); void q.refetch(); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo deshacer"); } finally { setBusy(false); }
  }

  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!b) return <SkCard lines={5} />;
  const s = b.summary;
  const pct = b.progress_total ? Math.round((b.progress_done / b.progress_total) * 100) : 0;
  const editable = b.status === "listo" || b.status === "procesando";

  return (
    <div className="fade-up">
      <PageTitle extra={<Link href="/importar" className="chip c-line">‹ Importar</Link>}>{b.filename}</PageTitle>

      {b.status === "error" && <div className="card" style={{ borderLeft: "4px solid var(--bad)" }}><b>No se pudo leer el archivo.</b><p className="hint">{b.error}</p><button className="btn sm ghost" style={{ marginTop: 8 }} onClick={async () => { await I.borrar(id); router.push("/importar"); }}>Quitar este lote</button></div>}

      {(b.status === "procesando" || b.status === "importando") && (
        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><b>{b.stage ?? "Procesando…"}</b>{b.progress_total > 0 && <span className="chip c-teal">{pct} %</span>}</div>
          {b.progress_total > 0 && <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${pct}%` }} /></div>}
          <p className="hint">{b.progress_total > 0 ? "Las fotos se leen de a pocas por minuto. Puedes ir revisando los textos mientras tanto." : "Esto toma unos segundos."}</p>
        </div>
      )}

      {b.status !== "error" && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="lbl">Resumen</div>
          <div className="cp-kpis">
            <div><small>Movimientos</small><b>{s.total ?? 0}</b></div>
            <div><small>Nuevos</small><b style={{ color: "var(--ok)" }}>{s.nuevo ?? 0}</b></div>
            <div><small>Duplicados</small><b>{s.duplicado ?? 0}</b></div>
            <div><small>Dudosos</small><b style={{ color: "var(--warn-t)" }}>{s.dudoso ?? 0}</b></div>
            {(s.fotos ?? 0) > 0 && <div><small>Fotos leídas</small><b>{s.fotos_leidas ?? 0}/{s.fotos}</b></div>}
            <div><small>{b.status === "importado" ? "Importados" : b.status === "deshecho" ? "Deshechos" : "Se importarán"}</small><b style={{ color: "var(--purple)" }}>{b.status === "importado" ? b.imported_count : b.status === "deshecho" ? s.deshechos ?? 0 : s.a_importar ?? 0}</b></div>
          </div>
          <p className="hint">{s.desde && s.hasta ? `Del ${fechaCorta(s.desde)} al ${fechaCorta(s.hasta)}. ` : ""}{editable ? `Gastos a importar: ${soles(s.monto_a_importar_cents ?? 0)}. ` : ""}{(s.sin_categoria ?? 0) > 0 && editable ? `${s.sin_categoria} sin categoría quedarán “por clasificar”. ` : ""}{s.sin_gemini ? "Hay fotos en el zip pero este servidor no tiene lector de imágenes: quedan sin monto. " : ""}
            Duplicado = ya existe (misma fecha ±1 día, mismo monto y comercio parecido). Dudoso = mismo monto y fecha, otro nombre: revísalo.</p>
          {s.autores && s.autores.length > 1 && editable && <div className="chips" style={{ marginTop: 6 }}>{s.autores.map((a) => <button key={a.name} onClick={() => { setMasa({ author: a.name }); setSheet("masa"); }}>{a.name} · {a.n} ✏️</button>)}</div>}
          {b.options.formato === "lucabot" && editable && <p className="hint">Este archivo ya trae cuentas, categorías y un código por movimiento: entra tal cual. <b>Tus saldos de hoy no cambian</b>, y si lo vuelves a subir solo entra lo nuevo.</p>}
          {(s.cuentas_faltan?.length ?? 0) > 0 && editable && <div className="cp-note">Primero agrega en <Link href="/billetera">Mi billetera</Link>: <b>{s.cuentas_faltan!.join(", ")}</b>. Luego vuelve a subir el archivo.</div>}
          {(s.categorias_faltan?.length ?? 0) > 0 && editable && <p className="hint">Se crearán estas categorías que aún no tienes: {s.categorias_faltan!.join(", ")}.</p>}
          {b.status === "importado" && (s.ajustes_explicados?.length ?? 0) > 0 && <div className="cp-note"><Icono n="ajuste" size={16} style={{ marginRight: 6 }} />Tus ajustes de saldo: {s.ajustes_explicados!.map((a) => `${a.account_name}, ${a.pending_cents === 0 ? "todo explicado ✓" : `de ${soles(Math.abs(a.diff_cents))} falta explicar ${soles(Math.abs(a.pending_cents))}`}`).join(" · ")}</div>}
          {(s.errores?.length ?? 0) > 0 && <p className="hint" style={{ color: "var(--bad)" }}>No pude leer: {s.errores!.join(" · ")}</p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            {b.status === "listo" && <button className="btn" disabled={busy || !(s.a_importar ?? 0) || (s.cuentas_faltan?.length ?? 0) > 0} onClick={() => setSheet("importar")}>Importar {s.a_importar ?? 0} movimientos</button>}
            {b.status === "importado" && <button className="btn danger" disabled={busy} onClick={deshacer}>Deshacer lote completo</button>}
            {b.status === "importado" && <Link href="/transacciones" className="btn ghost">Ver en Transacciones</Link>}
            {b.kind !== "whatsapp" && b.options.formato !== "lucabot" && b.status === "listo" && <button className="btn ghost" onClick={() => setSheet("mapeo")}>Mapeo de columnas</button>}
            {editable && <button className="btn ghost" onClick={() => { setMasa({}); setSheet("masa"); }}>Corregir en masa</button>}
            {b.status !== "importado" && <button className="btn ghost sm" style={{ color: "var(--bad)" }} onClick={async () => { await I.borrar(id); router.push("/importar"); }}>Quitar lote</button>}
          </div>
        </div>
      )}

      {b.rows.length > 0 && (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "12px 0 8px" }}>
            <div className="seg">{(["todos", "nuevo", "dudoso", "duplicado", "sin_monto", "omitido"] as const).map((f) => <button key={f} aria-selected={filtro === f} role="tab" onClick={() => setFiltro(f)}>{f === "todos" ? "Todos" : STATE[f][1]}</button>)}{(s.fotos ?? 0) > 0 && <button role="tab" aria-selected={filtro === "fotos"} onClick={() => setFiltro("fotos")}>fotos</button>}</div>
            <input className="field" placeholder="Buscar descripción o autor" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ maxWidth: 260, minHeight: 36, padding: "6px 12px" }} />
          </div>
          <div className="card scrollx" style={{ padding: 0 }}>
            <table className="cp-table">
              <thead><tr><th></th><th>Fecha</th><th>Descripción</th><th style={{ textAlign: "right" }}>Monto</th><th>Categoría</th><th>Cuenta</th><th>Estado</th></tr></thead>
              <tbody>
                {rows.slice(0, 400).map((r) => {
                  const [cls, txt] = STATE[r.state];
                  return (
                    <tr key={r.i} style={{ opacity: r.include ? 1 : 0.55 }} onClick={() => { if (editable) { setFila(r); setSheet("fila"); } }}>
                      <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={r.include} disabled={!editable || r.amount_cents <= 0} onChange={() => void setRows(undefined, { include: !r.include }, [r.i])} aria-label="Importar esta fila" /></td>
                      <td className="tnum" style={{ whiteSpace: "nowrap" }}>{fechaCorta(r.date)}{r.time ? <small className="muted"> {r.time}</small> : ""}</td>
                      <td><span>{r.image ? "📷 " : ""}{r.description || <i className="muted">sin descripción</i>}</span>{r.author ? <small className="muted"> · {r.author}</small> : ""}{r.note ? <><br /><small className="muted">{r.note}</small></> : ""}</td>
                      <td className="tnum" style={{ textAlign: "right", whiteSpace: "nowrap", color: r.type === "ingreso" ? "var(--ok)" : undefined }}>{r.amount_cents > 0 ? `${r.type === "ingreso" ? "+" : r.type === "gasto" ? "−" : ""}${soles(r.amount_cents)}` : "—"}</td>
                      <td>{r.category_id ? catName.get(r.category_id) ?? r.category_label : r.type === "gasto" ? <span className="muted">por clasificar</span> : <span className="muted">{r.passthrough ? "plata de paso" : r.type}</span>}</td>
                      <td>{r.to_account_id ? `${r.account_id ? accName.get(r.account_id) ?? "" : ""} → ${accName.get(r.to_account_id) ?? ""}` : r.account_id ? accName.get(r.account_id) ?? "" : <span className="muted">—</span>}</td>
                      <td><span className={`chip ${cls}`}>{txt}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length > 400 && <p className="hint" style={{ padding: "8px 12px" }}>Mostrando 400 de {rows.length}. Usa el buscador o los filtros.</p>}
            {rows.length === 0 && <p className="hint" style={{ padding: "12px" }}>Nada con ese filtro.</p>}
          </div>
        </>
      )}

      <Sheet open={sheet === "importar"} onClose={() => setSheet(null)} title="Confirmar importación">
        <p>Se guardarán <b>{s.a_importar ?? 0}</b> movimientos con origen “importado”{(s.sin_categoria ?? 0) > 0 ? <>, {s.sin_categoria} quedan por clasificar</> : ""}. Los duplicados no entran. Puedes deshacer todo el lote después.</p>
        <button className="btn block" style={{ marginTop: 12 }} disabled={busy} onClick={importarTodo}>{busy ? "Importando…" : "Sí, importar"}</button>
      </Sheet>

      <Sheet open={sheet === "masa"} onClose={() => setSheet(null)} title="Corregir en masa">
        <Masa b={b} catList={catList} accs={accs.data ?? []} init={masa} busy={busy} onApply={async (where, set) => { await setRows(where, set); setSheet(null); }} />
      </Sheet>

      <Sheet open={sheet === "fila"} onClose={() => setSheet(null)} title={fila ? `${fila.description || "Movimiento"} · ${soles(fila.amount_cents)}` : ""}>
        {fila && <Fila r={fila} catList={catList} accs={accs.data ?? []} busy={busy} onApply={async (set) => { await setRows(undefined, set, [fila.i]); setSheet(null); }} />}
      </Sheet>

      <Sheet open={sheet === "mapeo"} onClose={() => setSheet(null)} title="Mapeo de columnas" wide>
        <Mapeo b={b} accs={accs.data ?? []} busy={busy} onApply={async (m) => { setBusy(true); try { const r = await I.mapear(id, m); apply(r); q.setData((d) => (d ? { ...d, mapping: r.mapping } : d)); show("Vista previa actualizada."); setSheet(null); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }} />
      </Sheet>
      <Toast msg={toast} />
    </div>
  );
}

function CatSelect({ value, onChange, catList }: { value: string; onChange: (v: string) => void; catList: { id: string; label: string }[] }) {
  return <select className="field" value={value} onChange={(e) => onChange(e.target.value)}><option value="">(sin cambio)</option><option value="__none__">Por clasificar</option>{catList.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>;
}

function Masa({ b, catList, accs, init, busy, onApply }: { b: Batch; catList: { id: string; label: string }[]; accs: Account[]; init: { description?: string; author?: string }; busy: boolean; onApply: (where: Parameters<typeof I.filas>[1]["where"], set: Parameters<typeof I.filas>[1]["set"]) => Promise<void> }) {
  const descs = useMemo(() => { const m = new Map<string, number>(); for (const r of b.rows) if (r.description) m.set(r.description, (m.get(r.description) ?? 0) + 1); return [...m.entries()].sort((a, c) => c[1] - a[1]).slice(0, 40); }, [b.rows]);
  const [desc, setDesc] = useState(init.description ?? "");
  const [author, setAuthor] = useState(init.author ?? "");
  const [cat, setCat] = useState(""); const [acc, setAcc] = useState(""); const [inc, setInc] = useState<"" | "si" | "no">("");
  const where = { ...(desc ? { description: desc } : {}), ...(author ? { author } : {}), ...(!desc && !author ? { all: true } : {}) };
  const n = b.rows.filter((r) => (!desc || r.description === desc) && (!author || r.author === author)).length;
  const set: Parameters<typeof I.filas>[1]["set"] = { ...(cat ? { category_id: cat === "__none__" ? null : cat } : {}), ...(acc ? { account_id: acc } : {}), ...(inc ? { include: inc === "si" } : {}) };
  return (
    <>
      <label className="lbl">Todos los que digan…</label>
      <select className="field" value={desc} onChange={(e) => setDesc(e.target.value)}><option value="">(cualquier descripción)</option>{descs.map(([d, k]) => <option key={d} value={d}>{d} · {k}</option>)}</select>
      {(b.summary.autores?.length ?? 0) > 1 && <><label className="lbl" style={{ marginTop: 10 }}>Escritos por</label><div className="chips"><button aria-pressed={author === ""} onClick={() => setAuthor("")}>Todos</button>{b.summary.autores!.map((a) => <button key={a.name} aria-pressed={author === a.name} onClick={() => setAuthor(a.name)}>{a.name}</button>)}</div></>}
      <p className="hint">Aplica a <b>{n}</b> filas.</p>
      <label className="lbl" style={{ marginTop: 6 }}>Cambiar categoría a</label><CatSelect value={cat} onChange={setCat} catList={catList} />
      <label className="lbl" style={{ marginTop: 10 }}>Cambiar cuenta a</label><select className="field" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">(sin cambio)</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}</select>
      <label className="lbl" style={{ marginTop: 10 }}>Importar</label><div className="chips"><button aria-pressed={inc === ""} onClick={() => setInc("")}>Sin cambio</button><button aria-pressed={inc === "si"} onClick={() => setInc("si")}>Sí, todos</button><button aria-pressed={inc === "no"} onClick={() => setInc("no")}>No, omitir</button></div>
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !Object.keys(set).length || n === 0} onClick={() => onApply(where, set)}>{busy ? "Aplicando…" : `Aplicar a ${n} filas`}</button>
    </>
  );
}

function Fila({ r, catList, accs, busy, onApply }: { r: ImportRow; catList: { id: string; label: string }[]; accs: Account[]; busy: boolean; onApply: (set: Parameters<typeof I.filas>[1]["set"]) => Promise<void> }) {
  const [desc, setDesc] = useState(r.description); const [monto, setMonto] = useState(r.amount_cents ? String(r.amount_cents / 100) : ""); const [date, setDate] = useState(r.date);
  const [cat, setCat] = useState(r.category_id ?? "__none__"); const [acc, setAcc] = useState(r.account_id ?? ""); const [type, setType] = useState(r.type);
  const cents = Math.round((parseFloat(monto.replace(",", ".")) || 0) * 100);
  return (
    <>
      {r.source_line && <p className="hint" style={{ marginTop: 0 }}>{r.image ? `📷 ${r.image} · ` : ""}“{r.source_line}”{r.author ? ` — ${r.author}` : ""}</p>}
      {r.state === "duplicado" && <div className="cp-note">Ya existe un movimiento igual (misma fecha ±1 día y monto). Por eso no se importa; márcalo si de verdad es otro.</div>}
      {r.state === "dudoso" && <div className="cp-note">Hay un movimiento con el mismo monto en esa fecha pero otro nombre. Si es el mismo, desmárcalo.</div>}
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr" }}>
        <div><label className="lbl">Fecha</label><input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div><label className="lbl">Monto</label><input className="field kpi" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))} /></div>
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Descripción</label><input className="field" value={desc} onChange={(e) => setDesc(e.target.value)} />
      <label className="lbl" style={{ marginTop: 10 }}>Tipo</label><div className="chips">{(["gasto", "ingreso", "transferencia"] as const).map((t) => <button key={t} aria-pressed={type === t} onClick={() => setType(t)}>{t}</button>)}</div>
      <label className="lbl" style={{ marginTop: 10 }}>Categoría</label><select className="field" value={cat} onChange={(e) => setCat(e.target.value)}><option value="__none__">Por clasificar</option>{catList.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
      <label className="lbl" style={{ marginTop: 10 }}>Cuenta</label><select className="field" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Sin cuenta</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}</select>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="btn ghost" disabled={busy} onClick={() => onApply({ include: !r.include })}>{r.include ? "Omitir" : "Importar"}</button>
        <button className="btn" style={{ flex: 1 }} disabled={busy || cents <= 0} onClick={() => onApply({ description: desc, amount_cents: cents, date, category_id: cat === "__none__" ? null : cat, account_id: acc || null, type, include: true })}>{busy ? "Guardando…" : "Guardar"}</button>
      </div>
    </>
  );
}

function Mapeo({ b, accs, busy, onApply }: { b: Batch; accs: Account[]; busy: boolean; onApply: (m: Partial<Mapping> & { signo?: "normal" | "invertido"; account_id?: string | null }) => Promise<void> }) {
  const cols = b.columns ?? [];
  const [m, setM] = useState<Mapping>(b.mapping ?? { header_row: 0 });
  const [signo, setSigno] = useState<"normal" | "invertido">(b.options.signo ?? "normal");
  const [acc, setAcc] = useState(b.options.account_id ?? "");
  const used = (k: keyof Mapping) => (m[k] === null || m[k] === undefined ? "" : String(m[k]));
  return (
    <>
      <p className="hint" style={{ marginTop: 0 }}>Dile qué columna es cada cosa. Si el banco separa Cargo y Abono, usa esas dos en vez de Monto.</p>
      {b.table_sample && (
        <div className="scrollx" style={{ marginBottom: 10 }}>
          <table className="cp-table"><tbody>{b.table_sample.slice(0, 5).map((row, i) => <tr key={i} style={{ fontWeight: i === m.header_row ? 700 : 400 }}>{row.map((c, j) => <td key={j}>{String(c ?? "")}</td>)}</tr>)}</tbody></table>
        </div>
      )}
      <label className="lbl">Fila de cabecera</label><input className="field" type="number" min={0} value={m.header_row} onChange={(e) => setM({ ...m, header_row: Number(e.target.value) })} />
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr", marginTop: 8 }}>
        {FIELDS.map((f) => (
          <div key={f.k}><label className="lbl">{f.label}</label>
            <select className="field" value={used(f.k)} onChange={(e) => setM({ ...m, [f.k]: e.target.value === "" ? null : Number(e.target.value) })}><option value="">—</option>{cols.map((c) => <option key={c.index} value={c.index}>{c.header}{c.samples[0] ? ` (${c.samples[0]})` : ""}</option>)}</select>
          </div>
        ))}
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Signo de los montos</label>
      <div className="chips"><button aria-pressed={signo === "normal"} onClick={() => setSigno("normal")}>Negativo = gasto</button><button aria-pressed={signo === "invertido"} onClick={() => setSigno("invertido")}>Positivo = gasto (tarjeta)</button></div>
      <label className="lbl" style={{ marginTop: 10 }}>{b.kind === "estado_cuenta" ? "Cuenta del estado de cuenta" : "Cuenta por defecto"}</label>
      <select className="field" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Sin cuenta</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}</select>
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy} onClick={() => onApply({ ...m, signo, account_id: acc || null })}>{busy ? "Aplicando…" : "Volver a leer con este mapeo"}</button>
    </>
  );
}
