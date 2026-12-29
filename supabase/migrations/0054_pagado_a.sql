-- 0054 · "Qué compraste" y "a quién le pagaste" van por separado.
-- merchant = descripción (lo que la persona dijo que compró; vacía si no dijo nada) · payee = pagado a (tienda o persona) · operation = nº de operación del voucher
alter table transactions add column if not exists payee text;
alter table transactions add column if not exists payee_person boolean not null default false;
alter table transactions add column if not exists payee_phone text;   -- 3 últimos números del celular: distingue a dos personas con el mismo nombre
alter table transactions add column if not exists operation text;
create index if not exists tx_user_payee on transactions(user_id, lower(payee)) where payee is not null;

-- 1) lo que quedó en la nota como "Pago a Melissa Car (…706)"
update transactions set payee = trim(substring(note from '(?:^|· )Pago a ([^·(]+)')), payee_person = true, payee_phone = substring(note from '\(…(\d{3})\)'),
  note = nullif(regexp_replace(regexp_replace(note, '(^|· )Pago a [^·(]+(\(…\d{3}\))? ?', '\1'), '^[· ]+|[· ]+$', '', 'g'), '')
  where type = 'gasto' and source like 'whatsapp%' and payee is null and note ~ '(^|· )Pago a [^·(]+';
-- 2) tiendas conocidas
update transactions set payee = merchant
  where type = 'gasto' and payee is null and lower(trim(merchant)) ~ '^(metro|tottus|plaza ?vea|wong|vivanda|makro|mass|tambo|oxxo|inkafarma|mifarma|farmacia inkafarma|saga|falabella|saga falabella|ripley|oechsle|promart|sodimac|zara|h&m|adidas|nike|miniso|coolbox|hiraoka|starbucks|juan valdez|kfc|bembos|mcdonalds|mc donalds|burger king|popeyes|papa johns|pizza hut|norkys|rokys|pardos|china wok|repsol|primax|cineplanet|cinemark|uvk|precio uno|aruma|tailoy|tai loy)$';
-- 3) yapes a personas leídos de foto: Yape corta el apellido a 3 letras ("Melissa Car")
update transactions set payee = merchant, payee_person = true
  where type = 'gasto' and source = 'whatsapp_foto' and payee is null and lower(merchant) ~ '^[[:alpha:]]{3,} [[:alpha:]]{3}$'
    and lower(merchant) !~ '\y(pan|cafe|café|jugo|menu|menú|cena|taxi|te|té|gas|luz|sol|bar|gym|pollo|agua|plaza|vea|torta|leche|regalo|pago)\y';
update transactions set merchant = null where payee is not null and lower(trim(merchant)) = lower(trim(payee));
-- 4) nº de operación fuera de la nota
update transactions set operation = substring(note from 'Op\. ([^ ·]+)$'), note = nullif(regexp_replace(note, '(^| · |^· )Op\. [^ ·]+$', ''), '')
  where source like 'whatsapp%' and operation is null and note ~ '(^|· )Op\. [^ ·]+$';
