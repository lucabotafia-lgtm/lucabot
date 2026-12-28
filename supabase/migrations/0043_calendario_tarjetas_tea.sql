-- 0043 · Ronda de completitud, frente calendario (R7.2): ajustes por tarjeta de crédito.
--   · tea_pct: tasa efectiva anual que cobra el banco sobre el saldo que no se paga (configurable; sin fila se usa 45 %).
--   · min_pct: porcentaje de los consumos revolventes que el banco pide como pago mínimo (sin fila: 5 %).
create table if not exists card_settings (
  account_id uuid primary key references accounts(id) on delete cascade,
  user_id    uuid not null references users(id) on delete cascade,
  tea_pct    numeric(6,2) not null default 45,
  min_pct    numeric(5,2) not null default 5,
  updated_at timestamptz not null default now()
);
create index if not exists card_settings_user on card_settings(user_id);
