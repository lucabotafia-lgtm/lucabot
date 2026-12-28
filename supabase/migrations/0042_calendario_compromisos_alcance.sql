-- 0042 · Ronda de completitud, frente calendario (R7.3): editar un compromiso recurrente con alcance
-- "Solo este" · "Este y los siguientes" · "Todos", y pausarlo.
--   · commitment_overrides: excepciones por periodo (monto distinto o periodo saltado). "Este y los siguientes" cambia la
--     base del compromiso y deja los periodos anteriores sin pagar con su monto viejo como excepción; "Todos" borra las excepciones.
--   · commitments.paused_at: compromiso en pausa (sigue existiendo, no genera ocurrencias hasta reanudarlo).
create table if not exists commitment_overrides (
  commitment_id uuid not null references commitments(id) on delete cascade,
  period        date not null,                 -- periodo de la ocurrencia (igual que commitment_payments.period)
  amount_cents  bigint,                        -- monto solo para ese periodo (null: el de la base)
  skipped       boolean not null default false,-- ese periodo no se cobra (pausa "solo este mes")
  note          text,
  created_at    timestamptz not null default now(),
  primary key (commitment_id, period)
);
alter table commitments add column if not exists paused_at timestamptz;
