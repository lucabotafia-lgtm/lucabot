-- 0027 · Gamificación: puntos LUCA (PL), medallas mensuales, retos y récord de racha.
create table if not exists points_ledger (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  kind          text not null,                     -- registro, dia_verde, semana_verde, meta_cumplida, presupuesto_armado, reto_cumplido, pago_a_tiempo, racha_record…
  points        int not null,
  ref           text,                              -- clave de idempotencia por acción (ej. tx id, fecha del día)
  note          text,
  created_at    timestamptz not null default now()
);
create unique index if not exists points_ledger_ref on points_ledger(user_id, kind, ref) where ref is not null;
create index if not exists points_ledger_user on points_ledger(user_id, created_at desc);

create table if not exists medals (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  month         date not null,                     -- primer día del mes calificado
  medal         text not null check (medal in ('campeon','destacado','logrado','resiliente','evolucionando')),
  detail        jsonb not null default '{}'::jsonb, -- { green_days, days, saving_pct, budget_ok }
  created_at    timestamptz not null default now(),
  unique (user_id, month)
);

create table if not exists challenges (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  name          text not null,                     -- "7 días sin delivery"
  kind          text not null check (kind in ('sin_categoria','dias_verdes','tope_diario')),
  category_id   uuid references categories(id) on delete set null,
  target_days   int not null default 7,
  limit_cents   bigint,                            -- tope_diario: gasto máximo por día en la categoría
  start_date    date not null,
  end_date      date not null,
  status        text not null default 'en_curso' check (status in ('en_curso','cumplido','fallido','abandonado')),
  points        int not null default 20,
  created_at    timestamptz not null default now()
);
create index if not exists challenges_user on challenges(user_id, status);

alter table users add column if not exists streak_record int not null default 0;
alter table users add column if not exists streak_record_at date;
