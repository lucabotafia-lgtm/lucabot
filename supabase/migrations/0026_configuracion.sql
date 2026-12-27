-- 0026 · Configuración: módulos apagados, celular de contacto y datos de sesión (dispositivos).
alter table users add column if not exists modules_off jsonb not null default '[]'::jsonb;  -- ["tarjetas","inversiones"]
alter table users add column if not exists contact_phone text;                              -- celular de contacto distinto al de WhatsApp
alter table users add column if not exists font_size text not null default 'normal';        -- normal | grande
alter table sessions add column if not exists user_agent text;
alter table sessions add column if not exists last_seen_at timestamptz;
alter table sessions add column if not exists ip text;
