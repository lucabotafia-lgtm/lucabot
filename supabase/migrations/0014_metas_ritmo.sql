-- 0014 · Módulo metas: ritmo del aporte (diario / semanal / mensual), estado (activa / pausada / completada) y bitácora de aportes.
-- `monthly_cents` se conserva (equivalente mensual del aporte) para no romper lo que ya lo lee; `period_cents` es el aporte por periodo del ritmo.
alter table goals add column if not exists rhythm text not null default 'mensual';
alter table goals drop constraint if exists goals_rhythm_check;
alter table goals add constraint goals_rhythm_check check (rhythm in ('diario','semanal','mensual'));
alter table goals add column if not exists period_cents bigint not null default 0;
alter table goals add column if not exists status text not null default 'activa';
alter table goals drop constraint if exists goals_status_check;
alter table goals add constraint goals_status_check check (status in ('activa','pausada','completada'));
alter table goals add column if not exists completed_at timestamptz;
alter table goals add column if not exists updated_at timestamptz not null default now();
-- metas existentes: el aporte por periodo es el mensual que ya tenían
update goals set period_cents = monthly_cents where period_cents = 0 and monthly_cents > 0;

-- aportes y saltos de una meta (un aporte = transferencia a la cuenta de ahorro; un salto = fila con skipped y monto 0)
create table if not exists goal_contributions (
  id             uuid primary key default gen_random_uuid(),
  goal_id        uuid not null references goals(id) on delete cascade,
  user_id        uuid not null references users(id) on delete cascade,
  amount_cents   bigint not null default 0,
  period         date not null,                      -- periodo que cubre: día (diario), lunes (semanal) o día 1 del mes (mensual)
  transaction_id uuid references transactions(id) on delete set null,
  skipped        boolean not null default false,
  created_at     timestamptz not null default now()
);
create index if not exists goal_contributions_goal on goal_contributions(goal_id, period);
create index if not exists goal_contributions_user on goal_contributions(user_id, created_at desc);
