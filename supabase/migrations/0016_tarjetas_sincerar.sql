-- 0016 · Módulo metas: "Sincerar" una tarjeta de crédito (K1.1): el usuario escribe el total del estado de cuenta
-- y se registra el ajuste etiquetado sobre la tarjeta. Aquí queda la bitácora de cada sinceramiento.
create table if not exists card_reconciliations (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users(id) on delete cascade,
  account_id      uuid not null references accounts(id) on delete cascade,
  statement_cents bigint not null,                   -- lo que dice el banco
  computed_cents  bigint not null,                   -- lo que tenía LucaBot
  diff_cents      bigint not null,                   -- banco − LucaBot (positivo: faltaba registrar)
  reason          text,                              -- comision, consumo, interes, no_se
  transaction_id  uuid references transactions(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists card_reconciliations_acc on card_reconciliations(account_id, created_at desc);
