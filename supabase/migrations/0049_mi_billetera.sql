-- Mi billetera (v0.10): cuenta principal por banco y cuentas CTS.
-- is_main: de esta cuenta sale lo que se paga con la tarjeta de débito de ese banco (una por banco y persona; la app apaga las demás).
-- is_cts: se ve en la billetera pero no suma a Disponible ni a Ahorrado (sí a Patrimonio).
alter table accounts add column if not exists is_main boolean not null default false;
alter table accounts add column if not exists is_cts boolean not null default false;
