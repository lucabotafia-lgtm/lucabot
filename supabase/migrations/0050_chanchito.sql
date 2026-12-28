-- Chanchito (v0.10.1): plata apartada dentro de una cuenta. Tiene su propio saldo, es "para guardar" y nunca suma a Disponible.
alter table accounts add column if not exists pocket_of uuid references accounts(id) on delete set null;
