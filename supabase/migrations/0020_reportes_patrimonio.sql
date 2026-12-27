-- 0020 · Módulo reportes: patrimonio.
-- Activos y pasivos manuales (inmueble, auto, fondo mutuo, préstamo que debo) y el snapshot mensual del neto.
-- Las cuentas, metas y tarjetas NO van aquí: se leen de sus tablas al calcular.

create table if not exists net_worth_items (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  side          text not null check (side in ('activo', 'pasivo')),
  type          text not null check (type in ('inmueble', 'vehiculo', 'inversion', 'deposito', 'otro_activo', 'prestamo', 'deuda', 'otro_pasivo')),
  name          text not null,
  emoji         text not null default '💎',
  amount_cents  bigint not null check (amount_cents >= 0),
  note          text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists net_worth_items_user on net_worth_items(user_id);

-- Foto del patrimonio al consultar: una por usuario y mes (se calcula la primera vez que se consulta el mes y se actualiza mientras el mes corre)
create table if not exists net_worth_snapshots (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references users(id) on delete cascade,
  month             date not null,                 -- primer día del mes
  assets_cents      bigint not null default 0,
  liabilities_cents bigint not null default 0,
  net_cents         bigint not null default 0,
  detail            jsonb not null default '{}'::jsonb,  -- desglose: cuentas, metas, manuales, tarjetas, préstamos
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, month)
);
