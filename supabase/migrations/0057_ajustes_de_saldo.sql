-- 0057 · Ajustes de saldo: cada vez que el usuario pone su saldo real y no coincide, queda anotada la diferencia. No es gasto, ingreso ni transferencia:
--        vive en su propia tabla y el saldo se corrige por la apertura de la cuenta, como siempre.
--        explained_cents: cuánto de la diferencia ya se encontró (a mano o al importar el estado de cuenta).
create table if not exists balance_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  before_cents bigint not null,
  after_cents bigint not null,
  diff_cents bigint not null check (diff_cents <> 0),
  explained_cents bigint not null default 0,
  created_at timestamptz not null default now(),
  explained_at timestamptz,
  removed_at timestamptz
);
create index if not exists balance_adjustments_user_idx on balance_adjustments (user_id, created_at desc);
create index if not exists balance_adjustments_account_idx on balance_adjustments (account_id, created_at desc);
