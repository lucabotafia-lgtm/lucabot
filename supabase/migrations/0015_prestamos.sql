-- 0015 · Módulo metas: préstamos entre personas (me deben / debo) y sus pagos.
create table if not exists loans (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  person         text not null,                      -- "Carlos", "Mamá"
  direction      text not null check (direction in ('me_deben','debo')),
  amount_cents   bigint not null check (amount_cents > 0),
  paid_cents     bigint not null default 0,
  loan_date      date not null,
  due_date       date,
  note           text,
  installments   int,                                -- cuotas opcionales (informativo)
  status         text not null default 'activo' check (status in ('activo','saldado')),
  account_id     uuid references accounts(id),       -- cuenta por donde salió / entró la plata
  transaction_id uuid references transactions(id) on delete set null,
  settled_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists loans_user on loans(user_id, status, direction);

create table if not exists loan_payments (
  id             uuid primary key default gen_random_uuid(),
  loan_id        uuid not null references loans(id) on delete cascade,
  amount_cents   bigint not null check (amount_cents > 0),
  paid_at        timestamptz not null default now(),
  transaction_id uuid references transactions(id) on delete set null,
  note           text
);
create index if not exists loan_payments_loan on loan_payments(loan_id, paid_at desc);

-- Categoría base de gasto para la plata que presto (sale de mis cuentas pero no es consumo): fija para que no toque la meta diaria.
insert into categories (id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values
 ('00000000-0000-0000-0000-000000000119', null, null, 'gasto', 'Préstamo otorgado', '🤝', null, true, 19)
on conflict (id) do nothing;
