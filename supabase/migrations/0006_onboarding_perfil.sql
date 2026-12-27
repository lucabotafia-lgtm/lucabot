-- Ronda final · módulo onboarding: perfil para arrancar, categorías globales ocultas por perfil y celular de contacto (usuarios con BSUID).
alter table users add column if not exists profile text check (profile in ('estudiante','familia','profesional','cero'));
alter table users add column if not exists hidden_category_ids jsonb not null default '[]'::jsonb;
alter table users add column if not exists contact_phone text;
