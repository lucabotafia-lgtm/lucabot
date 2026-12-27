-- 0033 · Préstamos unificados en lectura: cada space_loan (tarjeta adicional "me lo devuelve") tiene su espejo en loans
-- (direction me_deben) con la referencia space_loan_id. Pagos y saldados se sincronizan en ambos sentidos desde el código.
alter table loans add column if not exists space_loan_id uuid references space_loans(id) on delete cascade;
create unique index if not exists loans_space_loan_unico on loans(space_loan_id) where space_loan_id is not null;

-- respaldo: los space_loans que ya existían sin espejo
insert into loans (user_id, person, direction, amount_cents, paid_cents, loan_date, note, status, account_id, transaction_id, settled_at, space_loan_id, created_at)
select sl.lender_id, sl.borrower_name, 'me_deben', sl.amount_cents, least(sl.paid_cents, sl.amount_cents), sl.created_at::date,
       'Tarjeta adicional · ' || s.name, case when sl.status = 'pagado' then 'saldado' else 'activo' end,
       t.account_id, sl.transaction_id, case when sl.status = 'pagado' then now() end, sl.id, sl.created_at
from space_loans sl
join spaces s on s.id = sl.space_id
left join transactions t on t.id = sl.transaction_id
where not exists (select 1 from loans l where l.space_loan_id = sl.id);

-- Simétrica de "Deuda contraída" (ingreso 0210): lo que devuelvo de un préstamo que me hicieron. Es fija y no cuenta como gasto del mes
-- (igual que "Préstamo otorgado" 0119): el resumen las muestra aparte, en "Además prestaste / devolviste".
insert into categories (id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values
 ('00000000-0000-0000-0000-000000000120', null, null, 'gasto', 'Deuda devuelta', '📤', null, true, 20)
on conflict (id) do nothing;
