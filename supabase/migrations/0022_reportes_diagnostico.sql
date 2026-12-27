-- 0022 · Módulo reportes: Diagnóstico "Tu salud financiera".
-- 8 preguntas de opción, puntaje 0-100 por área (ingresos, gastos, ahorro, deudas, emergencia, metas, seguros, hábitos), 3 acciones.
-- Se puede repetir cada mes; la web compara con el anterior.

create table if not exists diagnostics (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  month         date not null,                      -- primer día del mes en que se hizo
  answers       jsonb not null,                     -- { ingresos: 2, gastos: 1, ... } índice de la opción elegida
  scores        jsonb not null,                     -- { ingresos: 75, gastos: 50, ... } 0-100 por área
  total         int not null check (total between 0 and 100),
  actions       jsonb not null default '[]'::jsonb, -- [{ area, text }]
  created_at    timestamptz not null default now()
);
create index if not exists diagnostics_user on diagnostics(user_id, created_at desc);
