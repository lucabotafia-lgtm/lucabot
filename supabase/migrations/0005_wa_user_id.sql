-- Ronda 3.2: identidad por BSUID (usuarios de WhatsApp con nombre de usuario no exponen su número)
alter table users add column if not exists wa_user_id text unique;
alter table wa_messages add column if not exists wa_user_id text;
create index if not exists wa_messages_wa_user_id on wa_messages(wa_user_id, created_at desc);
