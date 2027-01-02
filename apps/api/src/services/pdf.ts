// Módulo reportes · PDF (R7.10): listado filtrado de Transacciones y resumen mensual de Reportes.
// pdfkit con fuentes base (Helvetica): cubre tildes y ñ; los emojis se quitan porque esa fuente no los tiene.
// Paleta de la marca: teal 1AAB8A, morado 5B4B9E. Nunca logos de bancos: el medio se escribe con su nombre.
import PDFDocument from 'pdfkit';
import { formatMoney, type ResumenReportes, type HormigaReport } from '@lucabot/core';

export const TEAL = '#1AAB8A';
export const TEAL_D = '#0F8068';
export const PURPLE = '#5B4B9E';
const INK = '#1F2430';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const ZEBRA = '#F4F7F6';
const BAD = '#D9534F';
const OK = '#2E9E6B';

const S = (c: number) => formatMoney(Math.round(c));

/** Quita emojis y símbolos que Helvetica no dibuja; conserva tildes, ñ y signos ¿¡ */
export function limpiarTexto(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}]/gu, '')
    .replace(/\u2212/g, '-').replace(/\u2192/g, '->').replace(/\u2194/g, '<->').replace(/[\u2713\u2714]/g, '').replace(/\u2248/g, '~')  // signos fuera de WinAnsi
    .replace(/\s{2,}/g, ' ').trim();
}

interface Col { title: string; width: number; align?: 'left' | 'right'; key: string }

class Pdf {
  doc: PDFKit.PDFDocument;
  chunks: Buffer[] = [];
  done: Promise<Buffer>;
  readonly left = 40; readonly right = 555; readonly bottom = 790;
  constructor(title: string) {
    this.doc = new PDFDocument({ size: 'A4', margins: { top: 40, left: 40, right: 40, bottom: 50 }, info: { Title: title, Author: 'LucaBot', Creator: 'LucaBot' }, bufferPages: true });
    this.done = new Promise<Buffer>((resolve, reject) => {
      this.doc.on('data', (c: Buffer) => this.chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
  }
  header(title: string, subtitle: string, right?: string) {
    const d = this.doc;
    d.save().rect(0, 0, 595, 64).fill(TEAL).restore();
    d.fillColor('#fff').font('Helvetica-Bold').fontSize(18).text('LucaBot', this.left, 18, { continued: false });
    d.font('Helvetica').fontSize(9).fillColor('#E6FFF7').text('tu coach de finanzas personales', this.left, 40);
    if (right) d.font('Helvetica-Bold').fontSize(10).fillColor('#fff').text(right, 300, 26, { width: 255, align: 'right' });
    d.fillColor(INK).font('Helvetica-Bold').fontSize(16).text(limpiarTexto(title), this.left, 80);
    d.fillColor(MUTED).font('Helvetica').fontSize(10).text(limpiarTexto(subtitle), this.left, 101);
    d.moveTo(this.left, 118).lineTo(this.right, 118).lineWidth(1).strokeColor(LINE).stroke();
    d.y = 128;
  }
  ensure(h: number) {
    if (this.doc.y + h > this.bottom) { this.doc.addPage(); this.doc.y = 50; }
  }
  section(title: string) {
    this.ensure(90); // que el título no quede solo al pie de la página
    const d = this.doc;
    d.moveDown(0.6);
    d.save().rect(this.left, d.y, 3, 13).fill(PURPLE).restore();
    d.fillColor(INK).font('Helvetica-Bold').fontSize(11.5).text(limpiarTexto(title), this.left + 9, d.y);
    d.moveDown(0.3);
  }
  kpis(items: { label: string; value: string; color?: string; note?: string }[]) {
    const d = this.doc;
    const n = items.length; const gap = 8; const w = (this.right - this.left - gap * (n - 1)) / n; const h = 52;
    this.ensure(h + 10);
    const y = d.y;
    items.forEach((k, i) => {
      const x = this.left + i * (w + gap);
      d.save().roundedRect(x, y, w, h, 8).lineWidth(1).strokeColor(LINE).stroke().restore();
      d.fillColor(MUTED).font('Helvetica').fontSize(8).text(limpiarTexto(k.label).toUpperCase(), x + 8, y + 8, { width: w - 16 });
      d.fillColor(k.color ?? INK).font('Helvetica-Bold').fontSize(13).text(limpiarTexto(k.value), x + 8, y + 21, { width: w - 16 });
      if (k.note) d.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(limpiarTexto(k.note), x + 8, y + 38, { width: w - 16, ellipsis: true, height: 10 });
    });
    d.y = y + h + 8;
  }
  table(cols: Col[], rows: Record<string, string | number>[], opts: { zebra?: boolean; totals?: Record<string, string | number>; colorKey?: string; fontSize?: number } = {}) {
    const d = this.doc; const fs = opts.fontSize ?? 8.5; const rowH = fs + 8;
    const drawHead = () => {
      const y = d.y;
      d.save().rect(this.left, y, this.right - this.left, rowH).fill(PURPLE).restore();
      let x = this.left;
      for (const c of cols) { d.fillColor('#fff').font('Helvetica-Bold').fontSize(fs - 0.5).text(c.title.toUpperCase(), x + 4, y + 4, { width: c.width - 8, align: c.align ?? 'left', lineBreak: false }); x += c.width; }
      d.y = y + rowH;
    };
    this.ensure(rowH * 3);
    drawHead();
    rows.forEach((r, i) => {
      if (d.y + rowH > this.bottom) { d.addPage(); d.y = 50; drawHead(); }
      const y = d.y;
      if (opts.zebra !== false && i % 2 === 1) d.save().rect(this.left, y, this.right - this.left, rowH).fill(ZEBRA).restore();
      let x = this.left;
      const tone = opts.colorKey ? String(r[opts.colorKey] ?? '') : '';
      const strong = r._strong === 1;
      if (strong) d.save().rect(this.left, y, this.right - this.left, rowH).fill('#EEF4F2').restore();
      for (const c of cols) {
        const v = r[c.key]; const txt = typeof v === 'number' ? String(v) : limpiarTexto(v);
        const color = c.align === 'right' && tone === 'neg' ? BAD : c.align === 'right' && tone === 'pos' ? OK : INK;
        d.fillColor(color).font(c.align === 'right' || strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).text(txt, x + 4, y + 4, { width: c.width - 8, height: fs + 3, align: c.align ?? 'left', ellipsis: true });
        x += c.width;
      }
      d.y = y + rowH;
    });
    if (opts.totals) {
      if (d.y + rowH > this.bottom) { d.addPage(); d.y = 50; }
      const y = d.y;
      d.moveTo(this.left, y).lineTo(this.right, y).lineWidth(1.2).strokeColor(TEAL).stroke();
      let x = this.left;
      for (const c of cols) { const v = opts.totals[c.key]; d.fillColor(INK).font('Helvetica-Bold').fontSize(fs).text(v === undefined ? '' : (typeof v === 'number' ? String(v) : limpiarTexto(v)), x + 4, y + 5, { width: c.width - 8, align: c.align ?? 'left', lineBreak: false }); x += c.width; }
      d.y = y + rowH + 2;
    }
    d.moveDown(0.4);
  }
  note(text: string) {
    this.ensure(24);
    this.doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(8.5).text(limpiarTexto(text), this.left, this.doc.y, { width: this.right - this.left });
    this.doc.moveDown(0.3);
  }
  bars(items: { label: string; value: number; pct: number; color?: string }[]) {
    const d = this.doc; const h = 14; const lw = 215; const bw = this.right - this.left - lw - 76;
    for (const it of items) {
      this.ensure(h + 4);
      const y = d.y;
      d.fillColor(INK).font('Helvetica').fontSize(8.5).text(limpiarTexto(it.label), this.left, y + 2, { width: lw - 6, height: 11, ellipsis: true });
      d.save().roundedRect(this.left + lw, y + 3, bw, 8, 4).fill('#EEF1F0').restore();
      d.save().roundedRect(this.left + lw, y + 3, Math.max(2, (bw * Math.min(100, it.pct)) / 100), 8, 4).fill(it.color ?? TEAL).restore();
      d.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(`${S(it.value)} · ${it.pct} %`, this.left + lw + bw + 4, y + 2, { width: 72, align: 'right', lineBreak: false });
      d.y = y + h + 2;
    }
    d.moveDown(0.3);
  }
  finish(): Promise<Buffer> {
    const d = this.doc;
    const range = d.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      d.switchToPage(i);
      d.page.margins.bottom = 0; // escribir en el pie no debe abrir otra página
      d.save().rect(0, 812, 595, 30).fill('#FAFBFB').restore();
      d.fillColor(MUTED).font('Helvetica').fontSize(7.5).text('Generado por LucaBot · Datos privados: solo tú los ves. Los montos están en soles.', this.left, 820, { width: 380, lineBreak: false });
      d.fillColor(PURPLE).font('Helvetica-Bold').fontSize(7.5).text(`Página ${i - range.start + 1} de ${range.count}`, 400, 820, { width: 155, align: 'right', lineBreak: false });
    }
    d.end();
    return this.done;
  }
}

// ---------- Transacciones ----------

export interface PdfTxRow { fecha: string; hora: string; tipo: 'gasto' | 'ingreso' | 'transferencia'; descripcion: string; categoria: string; medio: string; monto_cents: number; estado?: string }
export interface PdfTxInput {
  usuario: string; periodo: string; filtros: string[];
  rows: PdfTxRow[]; count: number; truncado: boolean;
  gastos_cents: number; ingresos_cents: number; transferencias_cents: number;
}

export async function pdfTransacciones(i: PdfTxInput): Promise<Buffer> {
  const p = new Pdf(`Transacciones · ${i.periodo}`);
  p.header(`Transacciones · ${i.periodo}`, `${i.usuario} · ${i.filtros.length ? i.filtros.join(' · ') : 'todos los movimientos'} · ${i.count} ${i.count === 1 ? 'movimiento' : 'movimientos'}`, new Date().toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' }));
  p.kpis([
    { label: 'Gastos', value: `−${S(i.gastos_cents)}`, color: BAD },
    { label: 'Ingresos', value: `+${S(i.ingresos_cents)}`, color: OK },
    { label: 'Transferencias', value: S(i.transferencias_cents), color: PURPLE },
    { label: 'Balance', value: S(i.ingresos_cents - i.gastos_cents), color: i.ingresos_cents - i.gastos_cents >= 0 ? TEAL_D : BAD, note: 'ingresos menos gastos' }
  ]);
  if (!i.rows.length) { p.note('No hay movimientos con esos filtros.'); return p.finish(); }
  const cols: Col[] = [
    { title: 'Fecha', width: 62, key: 'fecha' }, { title: 'Hora', width: 36, key: 'hora' }, { title: 'Descripción', width: 160, key: 'descripcion' },
    { title: 'Categoría', width: 100, key: 'categoria' }, { title: 'Medio', width: 92, key: 'medio' }, { title: 'Monto', width: 65, key: 'monto', align: 'right' }
  ];
  const rows = i.rows.map((r) => ({
    fecha: r.fecha, hora: r.hora, descripcion: r.descripcion + (r.estado === 'por_clasificar' ? ' (por clasificar)' : ''), categoria: r.tipo === 'transferencia' ? (r.categoria === 'Plata de paso' ? r.categoria : 'Transferencia') : r.categoria, medio: r.medio,
    monto: r.tipo === 'gasto' ? `−${S(r.monto_cents)}` : r.tipo === 'ingreso' ? `+${S(r.monto_cents)}` : S(r.monto_cents), tone: r.tipo === 'gasto' ? 'neg' : r.tipo === 'ingreso' ? 'pos' : ''
  }));
  p.table(cols, rows, { colorKey: 'tone' });
  if (i.truncado) p.note(`Se muestran los primeros ${i.rows.length} movimientos de ${i.count}. Acorta el periodo o filtra por tipo para ver el resto.`);
  p.note('Préstamo otorgado y deuda devuelta salen de tus cuentas pero no son gasto; préstamo recuperado y deuda contraída entran pero no son ingreso.');
  return p.finish();
}

// ---------- Resumen mensual de Reportes ----------

export async function pdfResumenMensual(usuario: string, r: ResumenReportes, h: HormigaReport): Promise<Buffer> {
  const g = r.gastos; const label = g.range.label.replace(/^\w/, (c) => c.toUpperCase());
  const p = new Pdf(`Reporte · ${label}`);
  const balance = r.ingresos.total_cents - g.total_cents;
  p.header(`Tu reporte de ${label}`, `${usuario} · gastos, ingresos, ahorro, hormiga y dónde se te va`, new Date().toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' }));
  const ahorro = r.transferencias.lines.find((l) => l.kind === 'ahorro')?.total_cents ?? 0;
  p.kpis([
    { label: 'Ingresaste', value: S(r.ingresos.total_cents), color: OK },
    { label: 'Gastaste', value: S(g.total_cents), color: BAD, note: r.ingresos.total_cents > 0 ? `${Math.round((g.total_cents / r.ingresos.total_cents) * 100)} % del ingreso` : undefined },
    { label: 'A ahorro y metas', value: S(ahorro), color: PURPLE, note: r.ingresos.total_cents > 0 ? `${Math.round((ahorro / r.ingresos.total_cents) * 100)} % · meta 20 %` : undefined },
    { label: 'Balance', value: S(balance), color: balance >= 0 ? TEAL_D : BAD, note: 'ingresos menos gastos' }
  ]);

  p.section('Tipos y categorías');
  const t = r.tipos;
  const rowsT: Record<string, string | number>[] = [];
  for (const grp of t.groups) {
    if (!grp.total_cents) continue;
    rowsT.push({ nombre: grp.name.toUpperCase(), total: S(grp.total_cents), pct: `${grp.pct} %`, ing: t.income_total_cents > 0 ? `${grp.pct_income} %` : '—', tone: '', _strong: 1 });
    for (const c of (grp.children ?? []) as typeof grp[]) rowsT.push({ nombre: `    ${c.name}`, total: S(c.total_cents), pct: `${c.pct} %`, ing: t.income_total_cents > 0 ? `${c.pct_income} %` : '—', tone: '' });
  }
  if (rowsT.length) {
    p.table([{ title: 'Tipo › categoría', width: 275, key: 'nombre' }, { title: 'Total', width: 90, key: 'total', align: 'right' }, { title: '% del gasto', width: 75, key: 'pct', align: 'right' }, { title: '% del ingreso', width: 75, key: 'ing', align: 'right' }], rowsT, {
      totals: { nombre: 'Gasto total', total: S(g.total_cents), pct: '100 %', ing: t.income_total_cents > 0 ? `${t.expense_pct_income} %` : '—' }, fontSize: 8.5
    });
    p.note(`Ingreso real ${S(t.income_total_cents)} · Tasa de ahorro ${t.saving_rate_pct === null ? '—' : `${t.saving_rate_pct} %`} (transferencias a tus cuentas para guardar).`);
  } else p.note('Sin gastos en el mes.');

  p.section('Dónde se te va');
  const dv = r.donde_va;
  if (dv.categories.length) {
    p.bars(dv.categories.slice(0, 6).map((c) => ({ label: `${c.name} · ${c.count} ${c.count === 1 ? 'vez' : 'veces'} · ${S(c.per_time_cents)} por vez`, value: c.amount_cents, pct: c.pct, color: PURPLE })));
    if (dv.merchants.length) p.bars(dv.merchants.slice(0, 6).map((m) => ({ label: `${m.name} · ${m.count} ${m.count === 1 ? 'vez' : 'veces'} · ${S(m.per_time_cents)} por vez`, value: m.amount_cents, pct: m.pct, color: '#D9A520' })));
    p.note(`Lo que esto te dice: ${dv.insight}`);
  } else p.note('Sin gastos en el mes.');

  p.section(`Hormiga · gastos de ${S(h.threshold_cents)} o menos`);
  if (h.count) {
    p.kpis([{ label: 'Hormiga del mes', value: S(h.total_cents), color: '#B8860B' }, { label: 'Gastos chicos', value: String(h.count) }, { label: 'Del gasto total', value: `${h.pct_of_expense} %` }, { label: 'A este ritmo, al mes', value: S(h.monthly_estimate_cents) }]);
    p.bars(h.groups.slice(0, 5).map((x) => ({ label: `${x.name} · ${x.count} ${x.count === 1 ? 'vez' : 'veces'}`, value: x.amount_cents, pct: x.pct, color: '#D9A520' })));
    p.note(h.tip);
  } else p.note('Sin gastos hormiga este mes. Bien ahí.');

  p.section('Por dónde pagas y 50 / 30 / 20');
  if (r.medios.items.length) p.bars(r.medios.items.slice(0, 5).map((m) => ({ label: `${m.name} · ${m.count} ${m.count === 1 ? 'pago' : 'pagos'}`, value: m.amount_cents, pct: m.pct, color: TEAL })));
  p.table([{ title: 'Regla', width: 200, key: 'n' }, { title: 'Meta', width: 105, key: 'meta', align: 'right' }, { title: 'Real', width: 105, key: 'real', align: 'right' }, { title: 'Monto', width: 105, key: 'monto', align: 'right' }],
    r.regla.parts.map((x) => ({ n: x.name, meta: `${x.goal_pct} %`, real: `${x.real_pct} %${x.ok ? ' ✓' : ''}`.replace(' ✓', ''), monto: S(x.amount_cents), tone: x.ok ? 'pos' : 'neg' })), { colorKey: 'tone' });
  p.note(`${r.regla.tip} ${r.medios.tip}`);

  if (r.ingresos.lines.length) {
    p.section('De dónde te llega');
    p.bars(r.ingresos.lines.slice(0, 5).map((l) => ({ label: `${l.name} · ${l.count} ${l.count === 1 ? 'vez' : 'veces'} · ${S(Math.round(l.total_cents / Math.max(1, l.count)))} por vez`, value: l.total_cents, pct: l.pct, color: OK })));
    if (r.ingresos.other_total_cents > 0) p.note(`Además entraron ${S(r.ingresos.other_total_cents)} que no son ingreso (préstamo recuperado, deuda contraída).`);
  }
  return p.finish();
}
