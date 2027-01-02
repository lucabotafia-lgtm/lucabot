-- 0058 · Toda tarjeta con día de pago tiene su compromiso "Pago <tarjeta>" (monto 0: vale lo que vence del corte cerrado).
--        Las que ya existían no lo tenían. Si el usuario lo pausó o lo terminó, sigue contando como existente y no se repite.
insert into commitments (user_id, name, emoji, amount_cents, currency, account_id, frequency, due_day)
select a.user_id, left('Pago ' || a.name, 60), '💳', 0, 'PEN', a.id, 'mensual', a.credit_pay_day
from accounts a
where a.type = 'credito' and a.is_active and a.credit_pay_day is not null
  and not exists (select 1 from commitments c where c.account_id = a.id and c.amount_cents = 0);
