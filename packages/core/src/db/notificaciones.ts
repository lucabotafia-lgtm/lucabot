// Módulo notificaciones: cola de avisos, preferencias, ajustes extra del usuario (Configuración), puntos LUCA, medallas, retos y sesiones.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import { hashSecret } from './misc.js';
import type { Plan } from '../types.js';

// ---------- cola de avisos ----------
export type NotificationStatus = 'pendiente' | 'esperando_ventana' | 'enviada' | 'error' | 'cancelada';
export type NotificationKind =
  | 'cierre_dia' | 'cierre_semana' | 'pago_proximo' | 'pago_atrasado' | 'presupuesto' | 'reporte_mensual'
  | 'meta_aporte' | 'grupo' | 'inversion' | 'regla_48h' | 'racha' | 'medalla' | 'liga' | 'sistema'
  | 'sugerencias' | 'por_clasificar' | 'compartido' | 'prestamo_cobro' | 'tarjeta_corte' | 'sueldo' | 'decision' | 'seguimiento' | 'ingreso_grande';

export interface NotificationOption { id: string; title: string }
export interface NotificationPayload {
  title: string;
  text: string;                 // texto completo que va por WhatsApp (ya con números reales)
  emoji?: string;
  options?: NotificationOption[]; // botones (máx 3)
  href?: string;                // ruta de la web a la que lleva el aviso
  data?: Record<string, unknown>;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  kind: NotificationKind;
  payload: NotificationPayload;
  due_at: string;
  sent_at: string | null;
  read_at: string | null;
  status: NotificationStatus;
  window_ok: boolean | null;
  channel: 'whatsapp' | 'web';
  dedupe_key: string | null;
  created_at: string;
}

const NCOLS = `id, user_id, kind, payload, due_at::text as due_at, sent_at::text as sent_at, read_at::text as read_at, status, window_ok, channel, dedupe_key, created_at::text as created_at`;

export interface NewNotification { user_id: string; kind: NotificationKind; payload: NotificationPayload; due_at?: Date; dedupe_key?: string | null; channel?: 'whatsapp' | 'web' }

/** Encola un aviso. Si `dedupe_key` ya existe no hace nada y devuelve null. */
export async function enqueueNotification(db: Db, n: NewNotification): Promise<NotificationRow | null> {
  const payload = { ...n.payload, options: n.payload.options?.slice(0, 3) };
  return one<NotificationRow>(
    db,
    `insert into notifications (user_id, kind, payload, due_at, dedupe_key, channel) values ($1, $2, $3::jsonb, coalesce($4::timestamptz, now()), $5, $6)
     on conflict (dedupe_key) do nothing returning ${NCOLS}`,
    [n.user_id, n.kind, JSON.stringify(payload), n.due_at ?? null, n.dedupe_key ?? null, n.channel ?? 'whatsapp']
  );
}

export async function notificationExists(db: Db, dedupeKey: string): Promise<boolean> {
  return !!(await one(db, 'select 1 from notifications where dedupe_key = $1', [dedupeKey]));
}

export interface NotificationFilter { unread?: boolean; kind?: string; limit?: number }

/** Avisos visibles en la web: los ya vencidos (due_at <= now), más recientes primero */
export async function listNotifications(db: Db, userId: string, f: NotificationFilter = {}, now = new Date()): Promise<NotificationRow[]> {
  const conds = ['user_id = $1', 'due_at <= $2', `status <> 'cancelada'`];
  const vals: unknown[] = [userId, now];
  if (f.unread) conds.push('read_at is null');
  if (f.kind) { vals.push(f.kind); conds.push(`kind = $${vals.length}`); }
  vals.push(f.limit ?? 50);
  return many<NotificationRow>(db, `select ${NCOLS} from notifications where ${conds.join(' and ')} order by due_at desc limit $${vals.length}`, vals);
}

export async function countUnread(db: Db, userId: string, now = new Date()): Promise<number> {
  const r = await one<{ n: number }>(db, `select count(*)::int as n from notifications where user_id = $1 and due_at <= $2 and read_at is null and status <> 'cancelada'`, [userId, now]);
  return r?.n ?? 0;
}

export async function markRead(db: Db, userId: string, id?: string): Promise<number> {
  const r = id
    ? await db.query('update notifications set read_at = now() where user_id = $1 and id = $2 and read_at is null', [userId, id])
    : await db.query('update notifications set read_at = now() where user_id = $1 and read_at is null and due_at <= now()', [userId]);
  return r.rowCount ?? 0;
}

/** Toma (con bloqueo) los avisos vencidos listos para enviar. Debe correr dentro de una transacción. */
export async function claimDue(db: Db, now: Date, limit = 50): Promise<NotificationRow[]> {
  return many<NotificationRow>(
    db,
    `select ${NCOLS} from notifications where status in ('pendiente','esperando_ventana') and channel = 'whatsapp' and due_at <= $1
     order by due_at limit $2 for update skip locked`,
    [now, limit]
  );
}

export async function pendingForUser(db: Db, userId: string, now = new Date()): Promise<NotificationRow[]> {
  return many<NotificationRow>(
    db,
    `select ${NCOLS} from notifications where user_id = $1 and status in ('pendiente','esperando_ventana') and channel = 'whatsapp' and due_at <= $2 order by due_at for update skip locked`,
    [userId, now]
  );
}

export async function setNotificationStatus(db: Db, id: string, status: NotificationStatus, extra: { window_ok?: boolean; error?: string | null; sent?: boolean } = {}): Promise<void> {
  await db.query(
    `update notifications set status = $2, window_ok = coalesce($3, window_ok), error = $4, sent_at = case when $5 then now() else sent_at end where id = $1`,
    [id, status, extra.window_ok ?? null, extra.error ?? null, extra.sent ?? false]
  );
}

/** Avisos que llevan más de `hours` horas esperando ventana ya no tienen sentido: se cancelan */
export async function expireStale(db: Db, hours: number, now = new Date()): Promise<number> {
  const r = await db.query(`update notifications set status = 'cancelada' where status = 'esperando_ventana' and due_at < $1::timestamptz - ($2 || ' hours')::interval`, [now, String(hours)]);
  return r.rowCount ?? 0;
}

/** Último mensaje entrante del usuario por WhatsApp (define la ventana de 24 h de Meta) */
export async function lastInboundAt(db: Db, userId: string): Promise<Date | null> {
  const r = await one<{ at: Date }>(db, `select max(created_at) as at from wa_messages where user_id = $1 and direction = 'in'`, [userId]);
  return r?.at ? new Date(r.at) : null;
}

export async function withinWindow(db: Db, userId: string, now = new Date(), hours = 24): Promise<boolean> {
  const at = await lastInboundAt(db, userId);
  return !!at && now.getTime() - at.getTime() < hours * 3600_000;
}

// ---------- preferencias ----------
export interface NotificationPrefs {
  cierre_dia: boolean; cierre_dia_hora: number;      // 20..23
  cierre_semana: boolean;                           // domingo 20:00
  presupuesto: boolean;                             // 70/90 (60/80 si ingreso variable)
  pago_proximo: boolean;                            // 1 día antes, 9:00
  pago_atrasado: boolean;                           // día siguiente, 9:00
  meta_aporte: boolean;                             // recordatorio de aporte (día 2, 9:00)
  reporte_mensual: boolean;                         // día 1, 9:00
  regla_48h: boolean; regla_48h_pct: number;        // gasto ≥ X % del ingreso mensual → "¿esperamos 48 h?"
  gamificacion: boolean;                            // rachas, medallas, ligas
  sugerencias: boolean;                             // "N sugerencias nuevas del coach" y seguimiento de lo que aceptaste (tips del Asesor)
  compartidos: boolean;                             // actividad del espacio compartido ("Brenda registró…")
  prestamos: boolean;                               // cobros de préstamos que te deben
  tarjeta_corte: boolean;                           // corte de tarjeta en 3 días y "hoy cerró tu tarjeta"
  sueldo: boolean;                                  // "no veo tu sueldo" el día siguiente a tu día de pago
  por_clasificar: boolean;                          // domingo: "tienes N por clasificar"
  inversiones: boolean;                             // aporte mensual y "¿cuánto vale hoy?" una vez al mes
  ingreso_grande: boolean;                          // llegó un ingreso grande: ¿algo en mente? simúlalo
}

export const DEFAULT_PREFS: NotificationPrefs = {
  cierre_dia: true, cierre_dia_hora: 21, cierre_semana: true, presupuesto: true, pago_proximo: true, pago_atrasado: true,
  meta_aporte: true, reporte_mensual: true, regla_48h: true, regla_48h_pct: 30, gamificacion: true,
  sugerencias: true, compartidos: true, prestamos: true, tarjeta_corte: true, sueldo: true, por_clasificar: true, ingreso_grande: true, inversiones: true
};

export async function getPrefs(db: Db, userId: string): Promise<NotificationPrefs> {
  const r = await one<{ prefs: Partial<NotificationPrefs> }>(db, 'select prefs from notification_prefs where user_id = $1', [userId]);
  return { ...DEFAULT_PREFS, ...(r?.prefs ?? {}) };
}

export async function setPrefs(db: Db, userId: string, patch: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
  await db.query(
    `insert into notification_prefs (user_id, prefs) values ($1, $2::jsonb)
     on conflict (user_id) do update set prefs = notification_prefs.prefs || excluded.prefs, updated_at = now()`,
    [userId, JSON.stringify(patch)]
  );
  return getPrefs(db, userId);
}

/** Preferencias de todos los usuarios de una vez (para el planificador) */
export async function allPrefs(db: Db): Promise<Map<string, NotificationPrefs>> {
  const rows = await many<{ user_id: string; prefs: Partial<NotificationPrefs> }>(db, 'select user_id, prefs from notification_prefs');
  return new Map(rows.map((r) => [r.user_id, { ...DEFAULT_PREFS, ...r.prefs }]));
}

// ---------- ajustes extra del usuario (Configuración / Gamificación / Planes) ----------
export interface UserSettings {
  modules_off: string[];
  contact_phone: string | null;
  font_size: 'normal' | 'grande';
  streak_record: number;
  streak_record_at: string | null;
  plan: Plan;
  plan_trial_until: string | null;
  plan_changed_at: string | null;
}

const SCOLS = `modules_off, contact_phone, font_size, streak_record, streak_record_at::text as streak_record_at, plan, plan_trial_until::text as plan_trial_until, plan_changed_at::text as plan_changed_at`;

export async function getUserSettings(db: Db, userId: string): Promise<UserSettings> {
  const r = await one<UserSettings>(db, `select ${SCOLS} from users where id = $1`, [userId]);
  if (!r) throw new Error('Usuario no encontrado');
  return { ...r, modules_off: Array.isArray(r.modules_off) ? r.modules_off : [] };
}

export async function setModulesOff(db: Db, userId: string, off: string[]): Promise<string[]> {
  await db.query('update users set modules_off = $2::jsonb where id = $1', [userId, JSON.stringify([...new Set(off)])]);
  return (await getUserSettings(db, userId)).modules_off;
}

export async function updateUserSettings(db: Db, userId: string, p: { contact_phone?: string | null; font_size?: 'normal' | 'grande'; plan?: Plan; plan_trial_until?: Date | null; streak_record?: number; streak_record_at?: string | null }): Promise<UserSettings> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  for (const k of ['contact_phone', 'font_size', 'plan', 'plan_trial_until', 'streak_record', 'streak_record_at'] as const) {
    if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  }
  if (p.plan !== undefined) fields.push('plan_changed_at = now()');
  if (fields.length) { vals.push(userId); await db.query(`update users set ${fields.join(', ')} where id = $${vals.length}`, vals); }
  return getUserSettings(db, userId);
}

/** Movimientos registrados en el mes calendario [from, to) (contador del plan Free) */
export async function txCountBetween(db: Db, userId: string, from: Date, to: Date): Promise<number> {
  const r = await one<{ n: number }>(db, `select count(*)::int as n from transactions where user_id = $1 and occurred_at >= $2 and occurred_at < $3`, [userId, from, to]);
  return r?.n ?? 0;
}

// ---------- sesiones (dispositivos) ----------
export interface SessionInfo { id: string; created_at: string; expires_at: string; last_seen_at: string | null; user_agent: string | null; current: boolean }

export async function listSessions(db: Db, userId: string, currentSessionId: string | null): Promise<SessionInfo[]> {
  const cur = currentSessionId ? hashSecret(currentSessionId) : null;
  const rows = await many<Omit<SessionInfo, 'current'> & { hid: string }>(
    db,
    `select left(id, 10) as id, id as hid, created_at::text as created_at, expires_at::text as expires_at, last_seen_at::text as last_seen_at, user_agent from sessions where user_id = $1 and expires_at > now() order by coalesce(last_seen_at, created_at) desc`,
    [userId]
  );
  return rows.map(({ hid, ...r }) => ({ ...r, current: hid === cur }));
}

/** Cierra todas las sesiones del usuario (opcionalmente conserva la actual) */
export async function deleteAllSessions(db: Db, userId: string, keepSessionId: string | null = null): Promise<number> {
  const r = keepSessionId
    ? await db.query('delete from sessions where user_id = $1 and id <> $2', [userId, hashSecret(keepSessionId)])
    : await db.query('delete from sessions where user_id = $1', [userId]);
  return r.rowCount ?? 0;
}

export async function touchSession(db: Db, sessionId: string, userAgent: string | null, ip: string | null): Promise<void> {
  await db.query(
    `update sessions set last_seen_at = now(), user_agent = coalesce($2, user_agent), ip = coalesce($3, ip) where id = $1 and (last_seen_at is null or last_seen_at < now() - interval '10 minutes')`,
    [hashSecret(sessionId), userAgent, ip]
  );
}

/** Borra TODO lo del usuario. Las tablas con `on delete cascade` caen solas; se limpia lo que no referencia por FK (bitácora por teléfono). */
export async function deleteUserCompletely(db: Db, userId: string): Promise<void> {
  const u = await one<{ phone: string }>(db, 'select phone from users where id = $1', [userId]);
  if (!u) return;
  await db.query('delete from wa_messages where user_id = $1 or phone = $2', [userId, u.phone]);
  await db.query('update invites set created_by = null where created_by = $1', [userId]);
  await db.query('delete from users where id = $1', [userId]);
}

// ---------- puntos LUCA ----------
export interface PointsEntry { id: string; kind: string; points: number; ref: string | null; note: string | null; created_at: string }

/** Suma puntos. Con `ref` es idempotente: la misma (kind, ref) no se cuenta dos veces. Devuelve los puntos otorgados (0 si ya estaban). */
export async function addPoints(db: Db, userId: string, kind: string, points: number, ref: string | null = null, note: string | null = null): Promise<number> {
  const r = ref
    ? await db.query(`insert into points_ledger (user_id, kind, points, ref, note) values ($1,$2,$3,$4,$5) on conflict (user_id, kind, ref) where ref is not null do nothing`, [userId, kind, points, ref, note])
    : await db.query(`insert into points_ledger (user_id, kind, points, ref, note) values ($1,$2,$3,null,$4)`, [userId, kind, points, note]);
  return (r.rowCount ?? 0) > 0 ? points : 0;
}

export async function totalPoints(db: Db, userId: string): Promise<number> {
  const r = await one<{ n: number }>(db, 'select coalesce(sum(points), 0)::int as n from points_ledger where user_id = $1', [userId]);
  return r?.n ?? 0;
}

export async function pointsBetween(db: Db, userId: string, from: Date, to: Date): Promise<number> {
  const r = await one<{ n: number }>(db, 'select coalesce(sum(points), 0)::int as n from points_ledger where user_id = $1 and created_at >= $2 and created_at < $3', [userId, from, to]);
  return r?.n ?? 0;
}

export async function listPoints(db: Db, userId: string, limit = 30): Promise<PointsEntry[]> {
  return many<PointsEntry>(db, `select id, kind, points, ref, note, created_at::text as created_at from points_ledger where user_id = $1 order by created_at desc limit $2`, [userId, limit]);
}

// ---------- medallas ----------
export interface MedalRow { id: string; month: string; medal: string; detail: Record<string, unknown>; created_at: string }

export async function upsertMedal(db: Db, userId: string, month: string, medal: string, detail: Record<string, unknown>): Promise<{ row: MedalRow; created: boolean }> {
  const ins = await one<MedalRow>(
    db,
    `insert into medals (user_id, month, medal, detail) values ($1, $2::date, $3, $4::jsonb) on conflict (user_id, month) do nothing returning id, month::text as month, medal, detail, created_at::text as created_at`,
    [userId, month, medal, JSON.stringify(detail)]
  );
  if (ins) return { row: ins, created: true };
  const row = await one<MedalRow>(db, `select id, month::text as month, medal, detail, created_at::text as created_at from medals where user_id = $1 and month = $2::date`, [userId, month]);
  return { row: row!, created: false };
}

export async function listMedals(db: Db, userId: string): Promise<MedalRow[]> {
  return many<MedalRow>(db, `select id, month::text as month, medal, detail, created_at::text as created_at from medals where user_id = $1 order by month desc`, [userId]);
}

// ---------- retos ----------
export type ChallengeKind = 'sin_categoria' | 'dias_verdes' | 'tope_diario';
export type ChallengeStatus = 'en_curso' | 'cumplido' | 'fallido' | 'abandonado';
export interface ChallengeRow {
  id: string; name: string; kind: ChallengeKind; category_id: string | null; target_days: number; limit_cents: number | null;
  start_date: string; end_date: string; status: ChallengeStatus; points: number; created_at: string;
}
const CHCOLS = `id, name, kind, category_id, target_days, limit_cents, start_date::text as start_date, end_date::text as end_date, status, points, created_at::text as created_at`;

export async function createChallenge(db: Db, userId: string, c: { name: string; kind: ChallengeKind; category_id?: string | null; target_days: number; limit_cents?: number | null; start_date: string; end_date: string; points?: number }): Promise<ChallengeRow> {
  const r = await one<ChallengeRow>(
    db,
    `insert into challenges (user_id, name, kind, category_id, target_days, limit_cents, start_date, end_date, points) values ($1,$2,$3,$4,$5,$6,$7::date,$8::date,$9) returning ${CHCOLS}`,
    [userId, c.name, c.kind, c.category_id ?? null, c.target_days, c.limit_cents ?? null, c.start_date, c.end_date, c.points ?? 20]
  );
  return r!;
}

export async function listChallenges(db: Db, userId: string, status?: ChallengeStatus): Promise<ChallengeRow[]> {
  return many<ChallengeRow>(db, `select ${CHCOLS} from challenges where user_id = $1 ${status ? 'and status = $2' : ''} order by created_at desc`, status ? [userId, status] : [userId]);
}

export async function setChallengeStatus(db: Db, userId: string, id: string, status: ChallengeStatus): Promise<ChallengeRow | null> {
  return one<ChallengeRow>(db, `update challenges set status = $3 where user_id = $1 and id = $2 returning ${CHCOLS}`, [userId, id, status]);
}

/** Gasto por día (Ymd en la zona dada) de una categoría raíz o hija entre [from, to) */
export async function spentByDayInCategory(db: Db, userId: string, tz: string, categoryId: string, from: Date, to: Date): Promise<Map<string, number>> {
  const rows = await many<{ day: string; amount: number }>(
    db,
    `select to_char(t.occurred_at at time zone $2, 'YYYY-MM-DD') as day, sum(t.amount_home_cents)::bigint as amount
     from transactions t left join categories c on c.id = t.category_id
     where t.user_id = $1 and t.type = 'gasto' and t.status in ('confirmada','por_clasificar') and t.occurred_at >= $4 and t.occurred_at < $5
       and (t.category_id = $3 or c.parent_id = $3) group by 1`,
    [userId, tz, categoryId, from, to]
  );
  return new Map(rows.map((r) => [r.day, Number(r.amount)]));
}

/** Días (Ymd) con al menos un movimiento registrado entre [from, to) */
export async function registeredDays(db: Db, userId: string, tz: string, from: Date, to: Date): Promise<Set<string>> {
  const rows = await many<{ day: string }>(db, `select distinct to_char(occurred_at at time zone $2, 'YYYY-MM-DD') as day from transactions where user_id = $1 and occurred_at >= $3 and occurred_at < $4`, [userId, tz, from, to]);
  return new Set(rows.map((r) => r.day));
}

/** Filas de movimientos para exportar en CSV (todo el historial, orden cronológico) */
export async function exportAllRows(db: Db, userId: string): Promise<Record<string, unknown>[]> {
  return many(
    db,
    `select t.occurred_at::text as fecha, t.type as tipo, t.amount_cents / 100.0 as monto, t.currency as moneda, t.amount_home_cents / 100.0 as monto_soles,
            a.name as cuenta, b.name as cuenta_destino, coalesce(p.name || ' › ', '') || coalesce(c.name, '') as categoria, t.merchant as descripcion, t.payee as pagado_a, t.note as nota, t.status as estado, t.source as origen, t.person_tag as persona
     from transactions t left join accounts a on a.id = t.account_id left join accounts b on b.id = t.to_account_id left join categories c on c.id = t.category_id left join categories p on p.id = c.parent_id
     where t.user_id = $1 order by t.occurred_at`,
    [userId]
  );
}
