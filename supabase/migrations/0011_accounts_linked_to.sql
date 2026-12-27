-- Módulo cuentas (2/3): cuentas ligadas (Yape → Débito BCP, Plin → cuenta madre).
-- La cuenta ligada no tiene saldo propio: sus movimientos se registran con su account_id (para saber el medio)
-- pero el saldo lo lleva la cuenta madre. El cálculo vive en packages/core/src/db/accounts.ts.
alter table accounts add column if not exists linked_to uuid references accounts(id) on delete set null;
create index if not exists accounts_linked_to on accounts(linked_to);
