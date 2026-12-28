-- 0047 · Frente home · Presupuestos: topes por mes (F14) y marcas del Home (R3.2 reporte listo, F5 cierre de mes).
-- budget_month_rules: excepción estacional que se repite cada año (Regalos en diciembre, Viajes en julio).
-- Precedencia del tope efectivo de un mes: budgets del mes exacto > budget_month_rules del mes del año > budgets base (1900-01-01).
create table if not exists budget_month_rules (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  category_id   uuid not null references categories(id) on delete cascade,
  month_of_year smallint not null check (month_of_year between 1 and 12),
  limit_cents   bigint not null check (limit_cents >= 0),
  note          text,
  created_at    timestamptz not null default now(),
  unique (user_id, category_id, month_of_year)
);
create index if not exists budget_month_rules_user on budget_month_rules(user_id);

-- home_marks: cosas que el usuario ya vio o decidió en el Home, para no volver a mostrarlas (clave por mes: 'reporte:2026-04', 'cierre:2026-04').
create table if not exists home_marks (
  user_id    uuid not null references users(id) on delete cascade,
  key        text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
