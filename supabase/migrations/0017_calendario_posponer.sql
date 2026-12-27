-- 0017 · Módulo metas: posponer una ocurrencia de un compromiso desde el Calendario (F9). No cambia el compromiso:
-- solo mueve esa ocurrencia a otra fecha; si pasa la nueva fecha sin pago vuelve a salir como atrasado.
create table if not exists commitment_postpones (
  commitment_id uuid not null references commitments(id) on delete cascade,
  period        date not null,                       -- periodo de la ocurrencia (igual que commitment_payments.period)
  until_date    date not null,
  created_at    timestamptz not null default now(),
  primary key (commitment_id, period)
);
