// Tablas: CSV (coma, punto y coma o tabulador) y .xlsx (primera hoja, sin dependencias). Detección de columnas y mapeo.
import { listZip, readZipEntry, isZip } from './zip.js';

export type Cell = string | number | null;
export type Table = Cell[][];

// ---------- CSV ----------

export function parseCsv(text: string): Table {
  const src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n').slice(0, 5).join('\n');
  const sep = [';', ',', '\t'].map((s) => [s, (first.match(new RegExp(`\\${s}`, 'g')) ?? []).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Table = [];
  let row: Cell[] = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell.length || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== '' && c !== null));
}

// ---------- XLSX ----------

function xmlText(s: string): string {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function colIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseXlsx(buf: Buffer): Table {
  const entries = listZip(buf);
  const get = (name: string) => { const e = entries.find((x) => x.name === name); return e ? readZipEntry(buf, e).toString('utf8') : null; };
  const shared: string[] = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(xmlText(m[1].replace(/<rPh>[\s\S]*?<\/rPh>/g, '')));
  // primera hoja según workbook.xml + rels
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = get('xl/workbook.xml'), rels = get('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const firstRid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
    const target = firstRid ? rels.match(new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`))?.[1] : null;
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = get(sheetPath) ?? get(entries.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))?.name ?? '');
  if (!sheet) throw new Error('El Excel no tiene hojas legibles');
  const rows: Table = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: Cell[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1] ?? '';
      const t = attrs.match(/\bt="(\w+)"/)?.[1];
      const idx = ref ? colIndex(ref) : row.length;
      let v: Cell = null;
      if (t === 's') { const n = Number(inner.match(/<v>([^<]*)<\/v>/)?.[1]); v = shared[n] ?? ''; }
      else if (t === 'inlineStr') v = xmlText(inner.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? '');
      else if (t === 'str' || t === 'b' || t === 'e') v = xmlText(inner.match(/<v>([^<]*)<\/v>/)?.[1] ?? '');
      else { const raw = inner.match(/<v>([^<]*)<\/v>/)?.[1]; v = raw === undefined ? null : Number(raw); if (typeof v === 'number' && Number.isNaN(v)) v = raw ?? null; }
      while (row.length < idx) row.push(null);
      row[idx] = v;
    }
    if (row.some((c) => c !== null && c !== '')) rows.push(row);
  }
  return rows;
}

export function parseTable(buf: Buffer, filename: string): Table {
  if (isZip(buf) || /\.xlsx$/i.test(filename)) return parseXlsx(buf);
  let text = buf.toString('utf8');
  if (text.includes('\ufffd')) text = buf.toString('latin1');
  return parseCsv(text);
}

// ---------- detección de columnas ----------

export type Field = 'fecha' | 'monto' | 'cargo' | 'abono' | 'descripcion' | 'categoria' | 'cuenta' | 'tipo' | 'hora' | 'operacion';
export interface Mapping { header_row: number; fecha?: number | null; monto?: number | null; cargo?: number | null; abono?: number | null; descripcion?: number | null; categoria?: number | null; cuenta?: number | null; tipo?: number | null; hora?: number | null; operacion?: number | null }
export interface ColumnInfo { index: number; header: string; samples: string[]; guess: Field | null }

const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const HEADERS: [Field, RegExp][] = [
  ['fecha', /^(fecha|fec\.?|date|dia|f\. ?(operacion|proceso|valor))/],
  ['hora', /^(hora|time)$/],
  ['cargo', /^(cargo|cargos|debito|debitos|debe|egreso|salida|retiro|withdrawal|debit)/],
  ['abono', /^(abono|abonos|credito|creditos|haber|ingreso|entrada|deposito|deposit|credit)/],
  ['monto', /^(monto|importe|amount|total|valor|s\/\.?|soles|suma|precio)/],
  ['descripcion', /^(descripcion|detalle|concepto|comercio|glosa|operacion|movimiento|description|memo|referencia|nombre|item|gasto|establecimiento)/],
  ['categoria', /^(categoria|category|rubro|tipo de gasto|clase)/],
  ['cuenta', /^(cuenta|account|medio|banco|tarjeta|metodo|forma de pago|pagado con)/],
  ['tipo', /^(tipo|type|naturaleza|ingreso\/gasto|movimiento tipo)$/],
  ['operacion', /^(n[°º]? ?(de )?operacion|nro\.? ?op|operation|referencia|ref\.?)$/]
];

const DATE_RE = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?$|^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/;

/** Convierte una celda a fecha YYYY-MM-DD (dd/mm/yyyy, yyyy-mm-dd o serial de Excel) */
export function cellDate(v: Cell): { date: string; time: string | null } | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number') {
    if (v < 20000 || v > 70000) return null;
    const ms = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(ms);
    const time = v % 1 ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : null;
    return { date: d.toISOString().slice(0, 10), time };
  }
  const s = String(v).trim();
  const m = s.match(DATE_RE);
  if (!m) return null;
  if (m[6]) return { date: `${m[6]}-${m[7]}-${m[8]}`, time: m[9] ? `${m[9]}:${m[10]}` : null };
  const d = Number(m[1]), mo = Number(m[2]), yRaw = m[3];
  const y = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
  if (d > 31 || mo > 12 || y < 2000) return null;
  // formato americano si el "mes" pasa de 12
  const [dd, mm] = mo > 12 && d <= 12 ? [mo, d] : [d, mo];
  return { date: `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`, time: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : null };
}

/** Monto en céntimos; respeta el signo. "S/ 1,234.50", "-45", "(45)", "1.234,50" */
export function cellAmount(v: Cell): number | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number') return Math.round(v * 100);
  let s = String(v).replace(/[^\d.,\-()]/g, '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) { neg = true; s = s.slice(1); }
  s = s.replace(/-/g, '');
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

export function detectColumns(table: Table): { columns: ColumnInfo[]; mapping: Mapping } {
  // fila de cabecera: la primera (entre las 10 primeras) con ≥2 textos que calcen con nombres conocidos, o la de más textos
  let headerRow = 0, best = -1;
  for (let r = 0; r < Math.min(10, table.length); r++) {
    const row = table[r];
    const hits = row.filter((c) => typeof c === 'string' && HEADERS.some(([, re]) => re.test(norm(c)))).length;
    const texts = row.filter((c) => typeof c === 'string' && c && !cellDate(c) && cellAmount(c) === null).length;
    const score = hits * 10 + texts;
    if (score > best) { best = score; headerRow = r; }
  }
  const header = table[headerRow] ?? [];
  const width = Math.max(header.length, ...table.slice(headerRow + 1, headerRow + 20).map((r) => r.length));
  const body = table.slice(headerRow + 1, headerRow + 40);
  const columns: ColumnInfo[] = [];
  const mapping: Mapping = { header_row: headerRow };
  const used = new Set<Field>();
  for (let i = 0; i < width; i++) {
    const h = norm(header[i]);
    const samples = body.map((r) => r[i]).filter((c) => c !== null && c !== '').slice(0, 3).map(String);
    let guess: Field | null = null;
    for (const [f, re] of HEADERS) if (!used.has(f) && h && re.test(h)) { guess = f; break; }
    if (!guess) {
      const vals = body.map((r) => r[i]).filter((c) => c !== null && c !== '');
      if (vals.length) {
        const dates = vals.filter((c) => cellDate(c)).length, nums = vals.filter((c) => typeof c === 'number' || (typeof c === 'string' && /^\s*-?\(?\s*(s\/\.?)?\s*[\d.,]+\)?\s*$/i.test(c))).length;
        if (!used.has('fecha') && dates / vals.length > 0.7) guess = 'fecha';
        else if (!used.has('monto') && !used.has('cargo') && nums / vals.length > 0.8) guess = 'monto';
        else if (!used.has('descripcion') && dates === 0 && nums / vals.length < 0.3) guess = 'descripcion';
      }
    }
    if (guess) { used.add(guess); (mapping as unknown as Record<string, unknown>)[guess] = i; }
    columns.push({ index: i, header: String(header[i] ?? `Columna ${i + 1}`), samples, guess });
  }
  return { columns, mapping };
}

export interface TableRow { date: string; time: string | null; amount_cents: number; type: 'gasto' | 'ingreso' | 'transferencia'; description: string; category_text: string | null; account_text: string | null; operation: string | null; source_line: string }

/** Aplica el mapeo: una fila por movimiento con monto y fecha válidos. `invert`: en estados de cuenta de crédito los consumos vienen positivos. */
export function applyMapping(table: Table, m: Mapping, opts: { signo?: 'normal' | 'invertido' } = {}): { rows: TableRow[]; skipped: number } {
  const rows: TableRow[] = [];
  let skipped = 0;
  const str = (c: Cell | undefined) => (c === null || c === undefined ? '' : String(c).trim());
  for (let r = (m.header_row ?? 0) + 1; r < table.length; r++) {
    const row = table[r];
    const d = m.fecha !== null && m.fecha !== undefined ? cellDate(row[m.fecha]) : null;
    if (!d) { skipped++; continue; }
    let amount: number | null = null;
    let type: TableRow['type'] = 'gasto';
    if (m.cargo !== null && m.cargo !== undefined || m.abono !== null && m.abono !== undefined) {
      const cargo = m.cargo !== null && m.cargo !== undefined ? cellAmount(row[m.cargo]) : null;
      const abono = m.abono !== null && m.abono !== undefined ? cellAmount(row[m.abono]) : null;
      if (cargo) { amount = Math.abs(cargo); type = 'gasto'; }
      else if (abono) { amount = Math.abs(abono); type = 'ingreso'; }
    } else if (m.monto !== null && m.monto !== undefined) {
      const a = cellAmount(row[m.monto]);
      if (a !== null) {
        const neg = opts.signo === 'invertido' ? a > 0 : a < 0;
        amount = Math.abs(a);
        type = neg ? 'gasto' : 'ingreso';
        // tablas de gastos propios: sin signo, todo es gasto salvo que la columna tipo diga otra cosa
        if (a > 0 && opts.signo !== 'invertido' && (m.tipo === null || m.tipo === undefined)) type = 'gasto';
      }
    }
    if (m.tipo !== null && m.tipo !== undefined) {
      const t = norm(row[m.tipo]);
      if (/ingreso|abono|credito|entrada|income|deposit/.test(t)) type = 'ingreso';
      else if (/gasto|cargo|debito|salida|expense|egreso|consumo|compra/.test(t)) type = 'gasto';
      else if (/transfer/.test(t)) type = 'transferencia';
    }
    if (!amount || amount <= 0) { skipped++; continue; }
    const time = d.time ?? (m.hora !== null && m.hora !== undefined ? (str(row[m.hora]).match(/^(\d{1,2}):(\d{2})/) ? str(row[m.hora]).slice(0, 5).padStart(5, '0') : null) : null);
    rows.push({
      date: d.date, time, amount_cents: amount, type,
      description: m.descripcion !== null && m.descripcion !== undefined ? str(row[m.descripcion]).slice(0, 120) : '',
      category_text: m.categoria !== null && m.categoria !== undefined ? str(row[m.categoria]) || null : null,
      account_text: m.cuenta !== null && m.cuenta !== undefined ? str(row[m.cuenta]) || null : null,
      operation: m.operacion !== null && m.operacion !== undefined ? str(row[m.operacion]) || null : null,
      source_line: row.map(str).filter(Boolean).join(' | ').slice(0, 200)
    });
  }
  return { rows, skipped };
}
