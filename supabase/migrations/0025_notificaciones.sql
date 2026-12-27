-- 0025 · Módulo notificaciones: cola de avisos y preferencias por usuario.
-- La cola la lee un planificador en el API cada 60 s; "esperando_ventana" = fuera de las 24 h de WhatsApp, se envía apenas el usuario escriba.
create table if not exists notifications (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  kind          text not null,                     -- cierre_dia, cierre_semana, pago_proximo, pago_atrasado, presupuesto, reporte_mensual, meta_aporte, regla_48h, racha, medalla, liga, sistema
  payload       jsonb not null default '{}'::jsonb, -- { title, text, emoji, options:[{id,title}], data:{…} }
  due_at        timestamptz not null default now(),
  sent_at       timestamptz,
  read_at       timestamptz,
  status        text not null default 'pendiente' check (status in ('pendiente','esperando_ventana','enviada','error','cancelada')),
  window_ok     boolean,                           -- true si al enviar el usuario había escrito en las últimas 24 h
  channel       text not null default 'whatsapp',  -- whatsapp | web (solo se muestra en la web)
  dedupe_key    text unique,                       -- evita generar dos veces el mismo aviso (ej. cierre_dia:<user>:<fecha>)
  error         text,
  created_at    timestamptz not null default now()
);
create index if not exists notifications_due on notifications(status, due_at);
create index if not exists notifications_user on notifications(user_id, due_at desc);

-- preferencias: una fila por usuario; las claves que falten toman el valor por defecto del API
create table if not exists notification_prefs (
  user_id       uuid primary key references users(id) on delete cascade,
  prefs         jsonb not null default '{}'::jsonb,
  updated_at    timestamptz not null default now()
);
