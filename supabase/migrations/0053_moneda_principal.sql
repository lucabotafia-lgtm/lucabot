-- 0053 · Moneda principal por persona. Por dentro, 'PEN' en cuentas y movimientos significa "la moneda principal de su dueño" (users.currency);
-- lo que cambia es cómo entra y cómo se muestra (packages/core/src/moneda.ts). fx_usd = cuántas unidades de su moneda vale 1 dólar.
alter table users add column if not exists fx_usd numeric(14,4) check (fx_usd is null or fx_usd > 0);
