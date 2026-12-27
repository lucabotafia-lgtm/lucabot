-- 0021 · Módulo reportes: Asesor IA.
-- Historial del chat, decisiones en espera ("¿Me alcanza?" con enfriamiento de 48 h) y sugerencias con estado.

create table if not exists advisor_messages (
  id            bigserial primary key,
  user_id       uuid not null references users(id) on delete cascade,
  role          text not null check (role in ('user', 'assistant')),
  content       text not null,
  meta          jsonb,                              -- simulación adjunta, origen (web | whatsapp), modelo usado
  created_at    timestamptz not null default now()
);
create index if not exists advisor_messages_user on advisor_messages(user_id, created_at desc);

create table if not exists advisor_decisions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  what          text not null,                      -- "Moto"
  amount_cents  bigint not null check (amount_cents > 0),
  mode          text not null default 'contado' check (mode in ('contado', 'cuotas')),
  installments  int,                                -- cuotas (si mode = cuotas)
  simulation    jsonb not null default '{}'::jsonb, -- los tres caminos al momento de pedirla
  status        text not null default 'esperando' check (status in ('esperando', 'comprar', 'esperar_meta', 'descartada')),
  remind_at     timestamptz,                        -- cuándo recordar (48 h después)
  reminded_at   timestamptz,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists advisor_decisions_user on advisor_decisions(user_id, status, remind_at);

create table if not exists advisor_suggestions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  rule_key      text not null,                      -- categoria_roja:<cat_id> | hormiga_alta | sin_presupuesto | meta_atrasada:<goal_id>
  period        text not null,                      -- 'YYYY-MM': una sugerencia por regla y mes
  title         text not null,
  body          text not null,
  how_calculated text not null,                     -- "cómo se calculó", con los números
  status        text not null default 'nueva' check (status in ('nueva', 'vista', 'aplicada', 'descartada')),
  data          jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, rule_key, period)
);
create index if not exists advisor_suggestions_user on advisor_suggestions(user_id, status);
