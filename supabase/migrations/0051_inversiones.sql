-- 0051 · Inversiones: cada inversión con sus aportes, retiros y actualizaciones de valor. El rendimiento se calcula, no se guarda.
create table if not exists investments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  name           text not null,
  kind           text not null default 'otro' check (kind in ('fondo','accion','cripto','deposito','otro')),
  currency       text not null default 'PEN',
  note           text,
  monthly_cents  bigint check (monthly_cents is null or monthly_cents > 0),   -- aporte mensual que se propuso (solo recordatorio)
  monthly_day    int check (monthly_day is null or monthly_day between 1 and 31),
  legacy_item_id uuid unique,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists investments_user on investments(user_id);

create table if not exists investment_moves (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  investment_id  uuid not null references investments(id) on delete cascade,
  type           text not null check (type in ('aporte','retiro','valor')),   -- valor = "hoy vale X"
  amount_cents   bigint not null check (amount_cents >= 0),
  move_date      date not null,
  tx_id          uuid unique references transactions(id) on delete cascade,   -- si salió de o entró a una cuenta; borrar el movimiento borra el aporte
  created_at     timestamptz not null default clock_timestamp()
);
create index if not exists investment_moves_inv on investment_moves(investment_id, move_date);

-- lo que estaba como "Inversión" a mano en Patrimonio pasa a la pantalla nueva con el mismo valor (una sola vez)
insert into investments (user_id, name, kind, note, legacy_item_id, created_at)
  select user_id, name, case when name ~* 'fondo' then 'fondo' when name ~* 'accion|bolsa|etf' then 'accion' when name ~* 'bitcoin|cripto|btc|eth' then 'cripto' when type = 'deposito' or name ~* 'plazo' then 'deposito' else 'otro' end, note, id, created_at
  from net_worth_items where side = 'activo' and type in ('inversion','deposito') and is_active
  on conflict (legacy_item_id) do nothing;
insert into investment_moves (user_id, investment_id, type, amount_cents, move_date)
  select i.user_id, i.id, 'aporte', n.amount_cents, (n.created_at at time zone 'America/Lima')::date
  from investments i join net_worth_items n on n.id = i.legacy_item_id
  where not exists (select 1 from investment_moves m where m.investment_id = i.id);
update net_worth_items set is_active = false, updated_at = now() where id in (select legacy_item_id from investments where legacy_item_id is not null) and is_active;
