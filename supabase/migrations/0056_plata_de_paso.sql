-- 0056 · Plata de paso: plata de otra persona que entra a una cuenta del usuario y vuelve a salir. Es una transferencia con una sola punta
--        (entra: to_account_id · sale: account_id): mueve el saldo, pero no es gasto, ingreso ni ahorro.
--        import_key: código del movimiento en el archivo importado, para que volver a subir el historial no repita nada.
alter table transactions add column if not exists passthrough boolean not null default false;
alter table transactions add column if not exists import_key text;
alter table transactions drop constraint if exists transactions_passthrough_chk;
alter table transactions add constraint transactions_passthrough_chk check (not passthrough or (type = 'transferencia' and (account_id is null or to_account_id is null)));
create unique index if not exists transactions_import_key_idx on transactions (user_id, import_key) where import_key is not null;
create index if not exists transactions_passthrough_idx on transactions (user_id, occurred_at) where passthrough;
