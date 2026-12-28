-- 0048 · Modo de cuentas (Práctico / Detallado) y nombres de tarjeta aprendidos.
-- practico: una cuenta por banco, sin preguntas. detallado: varias cuentas del mismo banco; pregunta una vez por cada nombre de tarjeta nuevo.
alter table users add column if not exists cuentas_modo text not null default 'practico' check (cuentas_modo in ('practico', 'detallado'));

-- "BBVA COMPRAS" (como sale en Wallet o en el voucher) → cuenta del usuario
create table if not exists card_labels (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  label       text not null,
  label_norm  text not null,
  account_id  uuid not null references accounts(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (user_id, label_norm)
);
