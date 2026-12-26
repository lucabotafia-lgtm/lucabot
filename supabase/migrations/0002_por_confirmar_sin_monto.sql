-- 0002 · (a) Permite guardar lo que LucaBot no entendió como movimiento "por_confirmar" sin monto (amount_cents = 0),
--        para no perder nunca un mensaje. Los confirmados o por clasificar siguen exigiendo monto > 0.
--        (b) Códigos de invitación para ACCESS_MODE=invitacion.
alter table transactions drop constraint if exists transactions_amount_cents_check;
alter table transactions add constraint transactions_amount_cents_check check (amount_cents > 0 or (amount_cents = 0 and status = 'por_confirmar'));

create table if not exists invites (
  code        text primary key,                          -- se compara sin mayúsculas ni espacios
  created_by  uuid references users(id) on delete set null,
  max_uses    int not null default 1,
  uses        int not null default 0,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);
