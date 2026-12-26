-- LucaBot · esquema base (beta privada)
-- Postgres 15+ / Supabase. Montos en centavos de la moneda indicada (entero), para no perder decimales.

create extension if not exists pgcrypto;

-- ---------- usuarios ----------
create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  phone         text unique not null,              -- E.164 sin '+', ej. 51999999999 (así lo manda Meta)
  name          text not null,
  currency      text not null default 'PEN',
  timezone      text not null default 'America/Lima',
  monthly_income_cents bigint,                     -- ingreso mensual aproximado (onboarding)
  income_variable boolean not null default false,  -- alertas 60/80 en vez de 70/90
  plan          text not null default 'pro' check (plan in ('free','pro','ultra')),
  day_close_hour int not null default 21,          -- hora del cierre del día (21, 22 o 23)
  created_at    timestamptz not null default now()
);

-- ---------- cuentas ----------
create table if not exists accounts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  name          text not null,                     -- "Yape", "Débito BCP", "Crédito BBVA Black"
  bank          text,                              -- BCP, BBVA, Interbank, Yape, Plin, Efectivo, Otro
  kind          text not null check (kind in ('gastar','guardar')),
  type          text not null check (type in ('efectivo','billetera','debito','credito','ahorro','inversion')),
  currency      text not null default 'PEN',
  opening_balance_cents bigint not null default 0,
  credit_cut_day int,                              -- solo crédito: día de corte
  credit_pay_day int,                              -- solo crédito: día de pago
  credit_limit_cents bigint,
  last4          text,
  is_active     boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists accounts_user on accounts(user_id);

-- ---------- categorías (2 niveles) ----------
create table if not exists categories (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references users(id) on delete cascade,   -- null = categoría base de LucaBot
  parent_id     uuid references categories(id) on delete cascade,
  kind          text not null check (kind in ('gasto','ingreso')),
  name          text not null,
  emoji         text not null default '📦',
  nature        text check (nature in ('necesidad','gusto','ahorro')),  -- regla 50/30/20
  is_fixed      boolean not null default false,   -- gasto fijo (alquiler, cuotas): no cuenta para la meta diaria de variables
  sort_order    int not null default 0,
  is_active     boolean not null default true
);
create index if not exists categories_user on categories(user_id);

-- ---------- movimientos ----------
create table if not exists transactions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  type          text not null check (type in ('gasto','ingreso','transferencia')),
  amount_cents  bigint not null check (amount_cents > 0),
  currency      text not null default 'PEN',
  fx_rate       numeric(12,4),                     -- si currency <> moneda del usuario
  amount_home_cents bigint not null,               -- monto en la moneda del usuario
  account_id    uuid references accounts(id),      -- de dónde sale (gasto / transferencia) o a dónde entra (ingreso)
  to_account_id uuid references accounts(id),      -- solo transferencia
  category_id   uuid references categories(id),
  merchant      text,                              -- "Starbucks", "Uber"
  note          text,
  occurred_at   timestamptz not null default now(),
  status        text not null default 'confirmada' check (status in ('confirmada','por_confirmar','por_clasificar')),
  source        text not null default 'web' check (source in ('whatsapp_texto','whatsapp_foto','whatsapp_audio','web','importado','correo')),
  wa_message_id text,                              -- id del mensaje de WhatsApp que lo originó
  dedupe_hash   text,                              -- monto+fecha+comercio+cuenta para detectar duplicados
  person_tag    text,                              -- "mamá", "Brenda" (tarjeta adicional) · null = propio
  installments_total int,                          -- cuotas: total
  installment_n int,                               -- cuotas: número de esta cuota
  parent_id     uuid references transactions(id),  -- cuota -> compra original
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists tx_user_date on transactions(user_id, occurred_at desc);
create index if not exists tx_user_status on transactions(user_id, status);
create index if not exists tx_dedupe on transactions(user_id, dedupe_hash);

-- ---------- presupuestos por categoría y mes ----------
create table if not exists budgets (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  category_id   uuid not null references categories(id) on delete cascade,
  month         date not null,                     -- primer día del mes; '1900-01-01' = tope base para todos los meses
  limit_cents   bigint not null check (limit_cents >= 0),
  unique (user_id, category_id, month)
);

-- ---------- compromisos (pagos que se repiten o están programados) ----------
create table if not exists commitments (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  name          text not null,                     -- "Alquiler", "Netflix", "Cuota Rayban 3/6"
  emoji         text not null default '📌',
  amount_cents  bigint not null,
  currency      text not null default 'PEN',
  category_id   uuid references categories(id),
  account_id    uuid references accounts(id),
  frequency     text not null check (frequency in ('mensual','semanal','unico')),
  due_day       int,                               -- mensual: día del mes (1..31)
  due_weekday   int,                               -- semanal: 0=domingo..6=sábado
  due_date      date,                              -- unico: fecha
  remaining     int,                               -- cuotas que faltan (null = indefinido)
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists commitments_user on commitments(user_id);

-- pagos ya hechos de un compromiso en un periodo (para no volverlo a descontar)
create table if not exists commitment_payments (
  id            uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references commitments(id) on delete cascade,
  period        date not null,                     -- primer día del mes (o de la semana) que cubre
  transaction_id uuid references transactions(id) on delete set null,
  paid_at       timestamptz not null default now(),
  unique (commitment_id, period)
);

-- ---------- metas de ahorro ----------
create table if not exists goals (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  name          text not null,
  emoji         text not null default '🎯',
  target_cents  bigint not null,
  saved_cents   bigint not null default 0,
  deadline      date,
  priority      int not null default 1,
  monthly_cents bigint not null default 0,         -- aporte planeado al mes (se descuenta del Libre)
  account_id    uuid references accounts(id),      -- cuenta "para guardar" donde vive
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ---------- WhatsApp: bitácora y acciones pendientes ----------
create table if not exists wa_messages (
  id            bigserial primary key,
  user_id       uuid references users(id) on delete set null,
  phone         text not null,
  direction     text not null check (direction in ('in','out')),
  wa_id         text,                              -- id de Meta
  kind          text not null,                     -- text, image, audio, interactive, template
  body          text,
  payload       jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists wa_messages_phone on wa_messages(phone, created_at desc);

-- lo que LucaBot entendió y espera confirmación (botones Sí / Cambiar / Cancelar)
create table if not exists pending_actions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  kind          text not null,                     -- 'registrar', 'corregir', 'eliminar'
  payload       jsonb not null,
  expires_at    timestamptz not null default now() + interval '2 hours',
  created_at    timestamptz not null default now()
);

-- enlaces de acceso a la web (sin contraseña: se piden por WhatsApp con /web)
create table if not exists login_tokens (
  token         text primary key,
  user_id       uuid not null references users(id) on delete cascade,
  expires_at    timestamptz not null,
  used_at       timestamptz
);
create table if not exists sessions (
  id            text primary key,
  user_id       uuid not null references users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null
);

-- reglas de categorización aprendidas / dictadas ("Rappi siempre es Delivery")
create table if not exists rules (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  match_kind    text not null check (match_kind in ('comercio','monto_menor','texto')),
  match_value   text not null,
  category_id   uuid not null references categories(id) on delete cascade,
  times_applied int not null default 0,
  created_at    timestamptz not null default now()
);

-- ---------- categorías base de LucaBot ----------
insert into categories (id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values
 ('00000000-0000-0000-0000-000000000101', null, null, 'gasto', 'Vivienda',        '🏠', 'necesidad', true,  1),
 ('00000000-0000-0000-0000-000000000102', null, null, 'gasto', 'Comida',          '🍔', 'necesidad', false, 2),
 ('00000000-0000-0000-0000-000000000103', null, null, 'gasto', 'Transporte',      '🚗', 'necesidad', false, 3),
 ('00000000-0000-0000-0000-000000000104', null, null, 'gasto', 'Servicios',       '💡', 'necesidad', true,  4),
 ('00000000-0000-0000-0000-000000000105', null, null, 'gasto', 'Salud',           '💊', 'necesidad', false, 5),
 ('00000000-0000-0000-0000-000000000106', null, null, 'gasto', 'Educación',       '🎓', 'necesidad', true,  6),
 ('00000000-0000-0000-0000-000000000107', null, null, 'gasto', 'Delivery',        '🛵', 'gusto',     false, 7),
 ('00000000-0000-0000-0000-000000000108', null, null, 'gasto', 'Entretenimiento', '🎬', 'gusto',     false, 8),
 ('00000000-0000-0000-0000-000000000109', null, null, 'gasto', 'Salidas',         '🍻', 'gusto',     false, 9),
 ('00000000-0000-0000-0000-000000000110', null, null, 'gasto', 'Ropa',            '👕', 'gusto',     false, 10),
 ('00000000-0000-0000-0000-000000000111', null, null, 'gasto', 'Suscripciones',   '📺', 'gusto',     true,  11),
 ('00000000-0000-0000-0000-000000000112', null, null, 'gasto', 'Tecnología',      '💻', 'gusto',     false, 12),
 ('00000000-0000-0000-0000-000000000113', null, null, 'gasto', 'Regalos',         '🎁', 'gusto',     false, 13),
 ('00000000-0000-0000-0000-000000000114', null, null, 'gasto', 'Cuidado personal','💇', 'necesidad', false, 14),
 ('00000000-0000-0000-0000-000000000115', null, null, 'gasto', 'Mascotas',        '🐶', 'necesidad', false, 15),
 ('00000000-0000-0000-0000-000000000116', null, null, 'gasto', 'Cuotas y deudas', '💳', 'necesidad', true,  16),
 ('00000000-0000-0000-0000-000000000117', null, null, 'gasto', 'Hormiga',         '🐜', 'gusto',     false, 17),
 ('00000000-0000-0000-0000-000000000118', null, null, 'gasto', 'Otros',           '📦', 'gusto',     false, 18),
 ('00000000-0000-0000-0000-000000000201', null, null, 'ingreso', 'Sueldo',               '💼', null, false, 1),
 ('00000000-0000-0000-0000-000000000202', null, null, 'ingreso', 'Beneficios laborales', '🎓', null, false, 2),
 ('00000000-0000-0000-0000-000000000203', null, null, 'ingreso', 'Negocio o ventas',     '🏢', null, false, 3),
 ('00000000-0000-0000-0000-000000000204', null, null, 'ingreso', 'Servicios (freelance, clases)', '📚', null, false, 4),
 ('00000000-0000-0000-0000-000000000205', null, null, 'ingreso', 'Rentas',               '🏠', null, false, 5),
 ('00000000-0000-0000-0000-000000000206', null, null, 'ingreso', 'Inversiones',          '📈', null, false, 6),
 ('00000000-0000-0000-0000-000000000207', null, null, 'ingreso', 'Aportes de otros',     '🎁', null, false, 7),
 ('00000000-0000-0000-0000-000000000208', null, null, 'ingreso', 'Reintegros',           '↩️', null, false, 8),
 ('00000000-0000-0000-0000-000000000209', null, null, 'ingreso', 'Préstamo recuperado',  '🏦', null, false, 9),
 ('00000000-0000-0000-0000-000000000210', null, null, 'ingreso', 'Deuda contraída',      '📥', null, false, 10)
on conflict (id) do nothing;

-- subcategorías base de Comida
insert into categories (id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values
 ('00000000-0000-0000-0000-000000000121', null, '00000000-0000-0000-0000-000000000102', 'gasto', 'Cafés',            '☕', 'gusto',     false, 1),
 ('00000000-0000-0000-0000-000000000122', null, '00000000-0000-0000-0000-000000000102', 'gasto', 'Almuerzo trabajo', '🍱', 'necesidad', false, 2),
 ('00000000-0000-0000-0000-000000000123', null, '00000000-0000-0000-0000-000000000102', 'gasto', 'Supermercado',     '🛒', 'necesidad', false, 3),
 ('00000000-0000-0000-0000-000000000124', null, '00000000-0000-0000-0000-000000000102', 'gasto', 'Restaurantes',     '🍽️', 'gusto',     false, 4),
 ('00000000-0000-0000-0000-000000000125', null, '00000000-0000-0000-0000-000000000102', 'gasto', 'Antojos',          '🍬', 'gusto',     false, 5)
on conflict (id) do nothing;
