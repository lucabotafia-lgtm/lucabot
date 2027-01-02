"use client";

import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Account } from "@/lib/types";
import { importar as I, type ImportKind, type BatchLite } from "@/lib/api.compartidos";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const KIND_LABEL: Record<ImportKind, string> = { whatsapp: "Chat de WhatsApp", tabla: "Excel o CSV", estado_cuenta: "Estado de cuenta" };
const STATUS_CHIP: Record<BatchLite["status"], [string, string]> = { procesando: ["c-warn", "leyendo…"], listo: ["c-pur", "por revisar"], importando: ["c-warn", "guardando…"], importado: ["c-ok", "importado"], deshecho: ["c-line", "deshecho"], error: ["c-bad", "error"] };

const FUENTES: { kind: ImportKind; icon: string; title: string; desc: string; accept: string }[] = [
  { kind: "whatsapp", icon: "chat", title: "Export de WhatsApp", desc: "El .zip o .txt que exporta el chat donde anotabas tus gastos (“café 12”, “yape 15 taxi”). Si trae fotos de vouchers Yape o BCP, las leemos una por una.", accept: ".zip,.txt,text/plain,application/zip" },
  { kind: "tabla", icon: "grafico", title: "Excel o CSV de gastos", desc: "Tu hoja de cálculo: detectamos las columnas de fecha, monto, descripción, categoría y cuenta, y puedes corregir el mapeo.", accept: ".xlsx,.csv,.txt,text/csv" },
  { kind: "estado_cuenta", icon: "banco", title: "Estado de cuenta del banco", desc: "Débito o crédito en Excel o CSV (descárgalo desde la web del banco). Se concilia con lo que ya tienes: no se duplica nada.", accept: ".xlsx,.csv,.pdf,text/csv,application/pdf" },
];

export default function ImportarPage() {
  const router = useRouter();
  const lotes = useQuery(() => I.lotes(), []);
  const accs = useQuery(() => api.accounts(), []);
  const [kind, setKind] = useState<ImportKind | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [accountId, setAccountId] = useState("");
  const [signo, setSigno] = useState<"normal" | "invertido">("normal");
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const fuente = FUENTES.find((f) => f.kind === kind);
  const cuentas = (accs.data?.items ?? []) as Account[];

  async function subir() {
    if (!kind || !file) return;
    if (file.size > 25 * 1024 * 1024) { show("El archivo pasa de 25 MB. Exporta el chat sin archivos o divide el Excel."); return; }
    if (kind === "estado_cuenta" && !accountId) { show("Elige la cuenta del estado de cuenta."); return; }
    setBusy(true);
    try {
      const r = await I.subir(file, kind, { account_id: accountId || undefined, signo: kind === "estado_cuenta" ? signo : undefined });
      router.push(`/importar/${r.id}`);
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo subir"); setBusy(false); }
  }

  return (
    <div className="fade-up">
      <PageTitle>Importar historial</PageTitle>
      <p className="hint" style={{ margin: "0 0 12px" }}>Sube un archivo, revisa la vista previa (fecha, descripción, monto, categoría propuesta) y recién ahí se guarda. Todo lo importado se puede deshacer en bloque.</p>

      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
        {FUENTES.map((f) => (
          <button key={f.kind} className="card cp-rowbtn" style={{ textAlign: "left", display: "block" }} onClick={() => { setKind(f.kind); setFile(null); setAccountId(""); }}>
            <div className="row" style={{ border: 0, padding: 0 }}><b><Icono n={f.icon} size={16} style={{ marginRight: 6 }} />{f.title}</b><span className="chip c-teal">subir ›</span></div>
            <small className="muted">{f.desc}</small>
          </button>
        ))}
      </div>

      <section style={{ marginTop: 16 }}>
        <div className="lbl" style={{ marginBottom: 8 }}>Tus importaciones</div>
        {lotes.error && <ErrorCard msg={lotes.error} retry={lotes.refetch} />}
        {lotes.loading && !lotes.data && <SkCard lines={2} />}
        {lotes.data && lotes.data.items.length === 0 && <div className="card"><p className="hint" style={{ margin: 0 }}>Aún no has importado nada. Empieza por el chat de WhatsApp donde anotabas tus gastos.</p></div>}
        {lotes.data && lotes.data.items.length > 0 && (
          <div className="card">
            {lotes.data.items.map((b) => {
              const [cls, txt] = STATUS_CHIP[b.status];
              return (
                <Link key={b.id} href={`/importar/${b.id}`} className="row" style={{ color: "inherit" }}>
                  <span><Icono n={FUENTES.find((f) => f.kind === b.kind)?.icon ?? "pdf"} size={16} style={{ marginRight: 6 }} />{b.filename}<br /><small className="muted">{KIND_LABEL[b.kind]} · {fechaCorta(b.created_at)}{b.status === "importado" ? ` · ${b.imported_count} movimientos` : b.status === "listo" ? ` · ${b.summary.a_importar ?? 0} por importar` : b.status === "procesando" ? ` · ${b.stage ?? ""}` : ""}</small></span>
                  <span className={`chip ${cls}`}>{txt}</span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <Sheet open={!!kind} onClose={() => setKind(null)} title={fuente ? fuente.title : ""}>
        {fuente && (
          <>
            <p className="hint" style={{ marginTop: 0 }}>{fuente.desc}</p>
            <input ref={inputRef} type="file" accept={fuente.accept} style={{ display: "none" }} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <button className="card cp-dashed" style={{ width: "100%" }} onClick={() => inputRef.current?.click()}>{file ? `📎 ${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "Elegir archivo (máx. 25 MB)"}</button>
            {kind === "whatsapp" && <p className="hint">En WhatsApp: abre el chat › ⋮ › Más › Exportar chat. “Incluir archivos” si quieres que leamos los vouchers (más pesado). Si el zip pasa de 25 MB, exporta sin archivos.</p>}
            {kind === "estado_cuenta" && <>
              <label className="lbl" style={{ marginTop: 10 }}>¿De qué cuenta es?</label>
              <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Elige…</option>{cuentas.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name} · {soles(a.balance_cents)}</option>)}</select>
              <label className="lbl" style={{ marginTop: 10 }}>Cómo vienen los montos</label>
              <div className="chips"><button aria-pressed={signo === "normal"} onClick={() => setSigno("normal")}>Cargos en negativo o columna Cargo</button><button aria-pressed={signo === "invertido"} onClick={() => setSigno("invertido")}>Consumos en positivo (tarjeta)</button></div>
              <p className="hint">PDF: solo si el servidor tiene lector de PDF; si no, descarga el Excel o CSV desde la web del banco.</p>
            </>}
            {kind !== "estado_cuenta" && <>
              <label className="lbl" style={{ marginTop: 10 }}>Cuenta por defecto (si el archivo no la dice)</label>
              <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Sin cuenta</option>{cuentas.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}</select>
              {kind === "whatsapp" && <p className="hint">Si el mensaje dice “con yape” o “con la tarjeta”, se usa esa cuenta.</p>}
            </>}
            <button className="btn block" style={{ marginTop: 12 }} disabled={!file || busy} onClick={subir}>{busy ? "Subiendo…" : "Subir y ver vista previa"}</button>
          </>
        )}
      </Sheet>
      <Toast msg={toast} />
    </div>
  );
}
