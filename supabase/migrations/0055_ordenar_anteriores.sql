-- 0055 · Movimientos por foto anteriores a la v0.16: lo que la persona escribió junto a la foto pasa a Descripción, y el nombre del voucher a Pagado a.
-- 1) el nombre que venía en el voucher es a quién se le pagó (salvo que sea algo que la persona escribió)
update transactions t set payee = t.merchant, merchant = null, payee_person = lower(trim(t.merchant)) ~ '^[[:alpha:]]{3,}( [a-xz]\.?)+ [[:alpha:]]{3,}$'
  where t.type = 'gasto' and t.source = 'whatsapp_foto' and t.payee is null and t.merchant is not null and t.amount_cents > 0 and coalesce(t.note, '') not like 'Foto:%'
    and t.created_at < '2026-12-29 03:15+00'
    and not exists (select 1 from wa_messages m where m.wa_id = t.wa_message_id and m.direction = 'in' and position(lower(t.merchant) in lower(coalesce(m.body, ''))) > 0)
    and lower(t.merchant) !~ '\y(pan|cafe|café|jugo|menu|menú|almuerzo|cena|desayuno|taxi|pasaje|pollo|torta|regalo)\y';
-- 2) lo que escribió junto a la foto es la descripción (sin el saludo al bot ni la categoría del final)
with cap as (
  select t.id, m.body,
    trim(regexp_replace(regexp_replace(regexp_replace(m.body, '((hola|oye|hey)[ ,]+)?luca ?bot[ ,.!:]*', '', 'gi'),
      '(?<!\y(de|del|para|con|en|y|a|la|el|mi|su))\s+(comida|antojos?|transporte|restaurantes?|supermercado|regalos)\s*$', '', 'i'),
      '(?<!\y(de|del|para|con|en|y|a|la|el|mi|su))\s+(comida|antojos?|transporte|restaurantes?|supermercado|regalos)\s*$', '', 'i')) as txt
  from transactions t join wa_messages m on m.wa_id = t.wa_message_id and m.direction = 'in' and m.kind = 'image'
  where t.type = 'gasto' and t.source = 'whatsapp_foto' and t.payee is not null and t.merchant is null and coalesce(m.body, '') <> '' and t.created_at < '2026-12-29 03:15+00'
    and not exists (select 1 from transactions o where o.wa_message_id = t.wa_message_id and o.id <> t.id)
)
update transactions t set
  merchant = case when c.txt ~ '[[:alnum:]]' and position(lower(c.txt) in lower(t.payee)) = 0 and not exists (select 1 from categories k where lower(k.name) = lower(c.txt))
    then left(upper(left(c.txt, 1)) || substr(c.txt, 2), 80) end,
  note = nullif(regexp_replace(case when left(coalesce(t.note, ''), length(c.body)) = c.body then substr(t.note, length(c.body) + 1) else coalesce(t.note, '') end, '^[ ·]+', ''), '')
  from cap c where c.id = t.id;
update transactions set note = null where source = 'whatsapp_foto' and note is not null and lower(note) = lower(merchant);
-- 3) entre mis cuentas: el nombre propio no dice nada
update transactions t set merchant = null from users u where u.id = t.user_id and t.type = 'transferencia' and t.source = 'whatsapp_foto' and t.to_account_id is not null
  and lower(split_part(trim(t.merchant), ' ', 1)) = lower(split_part(trim(u.name), ' ', 1));
update transactions set note = nullif(regexp_replace(regexp_replace(note, '(^|· )Pago a [^·(]+(\([^)]*\))? ?', '\1'), '^[· ]+|[· ]+$', '', 'g'), '')
  where type = 'transferencia' and source = 'whatsapp_foto' and note ~ '(^|· )Pago a ';
-- 4) los que Brandon revisó el 29 dic
update transactions set merchant = 'Pasaje', note = null where source = 'whatsapp_foto' and payee = 'Melissa Car' and amount_cents = 150 and merchant is null and occurred_at::date between '2026-12-28' and '2026-12-29';
update transactions set payee = 'KFC Aviación' where source = 'whatsapp_foto' and payee = 'Kfc 003 Aviacion';
update transactions set category_id = '00000000-0000-0000-0000-000000000103' where type = 'gasto' and payee = 'Metropolitano y Corredores' and category_id = '00000000-0000-0000-0000-000000000141';
update rules set category_id = '00000000-0000-0000-0000-000000000103' where lower(match_value) = 'metropolitano y corredores';
