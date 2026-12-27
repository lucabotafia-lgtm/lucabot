-- 0030 · Compartidos: espacios (un vínculo por espacio), miembros con % de reparto, invitaciones por código,
--        cuentas marcadas como compartidas, gastos compartidos con su reparto, pagos entre miembros,
--        presupuesto y metas compartidas, tarjetas adicionales y préstamos automáticos ("me lo devuelve").

create table if not exists spaces (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references users(id) on delete cascade,
  name          text not null,                     -- "Brandon y Brenda", "Mamá"
  emoji         text not null default '👥',
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists spaces_owner on spaces(owner_id);

create table if not exists space_members (
  space_id      uuid not null references spaces(id) on delete cascade,
  user_id       uuid not null references users(id) on delete cascade,
  role          text not null default 'member' check (role in ('owner','member')),
  share_pct     numeric(5,2) not null default 50 check (share_pct >= 0 and share_pct <= 100),
  joined_at     timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index if not exists space_members_user on space_members(user_id);

create table if not exists space_invites (
  code          text primary key,                  -- 6 letras, se compara en mayúsculas
  space_id      uuid not null references spaces(id) on delete cascade,
  created_by    uuid references users(id) on delete set null,
  invited_name  text,                              -- a quién va dirigida ("Brenda"), solo informativo
  max_uses      int not null default 1,
  uses          int not null default 0,
  expires_at    timestamptz not null default now() + interval '14 days',
  created_at    timestamptz not null default now()
);
create index if not exists space_invites_space on space_invites(space_id);

-- cuentas del usuario marcadas como compartidas dentro de un espacio
create table if not exists space_accounts (
  space_id      uuid not null references spaces(id) on delete cascade,
  account_id    uuid not null references accounts(id) on delete cascade,
  user_id       uuid not null references users(id) on delete cascade,
  primary key (space_id, account_id)
);
create index if not exists space_accounts_user on space_accounts(user_id, account_id);

-- un gasto propio marcado como compartido: quién lo pagó y cómo se reparte (jsonb: [{user_id, pct}])
create table if not exists space_expenses (
  id              uuid primary key default gen_random_uuid(),
  space_id        uuid not null references spaces(id) on delete cascade,
  transaction_id  uuid not null references transactions(id) on delete cascade,
  payer_id        uuid not null references users(id) on delete cascade,
  amount_cents    bigint not null check (amount_cents > 0),
  split           jsonb not null,
  note            text,
  created_at      timestamptz not null default now(),
  unique (transaction_id)
);
create index if not exists space_expenses_space on space_expenses(space_id, created_at desc);

-- pagos entre miembros para saldar el balance ("Brenda me pagó 65")
create table if not exists space_settlements (
  id            uuid primary key default gen_random_uuid(),
  space_id      uuid not null references spaces(id) on delete cascade,
  from_user_id  uuid not null references users(id) on delete cascade,
  to_user_id    uuid not null references users(id) on delete cascade,
  amount_cents  bigint not null check (amount_cents > 0),
  note          text,
  occurred_at   timestamptz not null default now()
);
create index if not exists space_settlements_space on space_settlements(space_id, occurred_at desc);

create table if not exists space_budgets (
  id            uuid primary key default gen_random_uuid(),
  space_id      uuid not null references spaces(id) on delete cascade,
  category_id   uuid not null references categories(id) on delete cascade,
  month         date not null,                     -- primer día del mes; '1900-01-01' = tope base
  limit_cents   bigint not null check (limit_cents >= 0),
  unique (space_id, category_id, month)
);

create table if not exists space_goals (
  id            uuid primary key default gen_random_uuid(),
  space_id      uuid not null references spaces(id) on delete cascade,
  name          text not null,
  emoji         text not null default '🎯',
  target_cents  bigint not null check (target_cents > 0),
  deadline      date,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create table if not exists space_goal_contributions (
  id            uuid primary key default gen_random_uuid(),
  goal_id       uuid not null references space_goals(id) on delete cascade,
  user_id       uuid not null references users(id) on delete cascade,
  amount_cents  bigint not null check (amount_cents > 0),
  occurred_at   timestamptz not null default now()
);
create index if not exists space_goal_contrib_goal on space_goal_contributions(goal_id);

-- tarjeta adicional: una tarjeta de crédito del titular que usa otra persona. Al crearla se elige una vez quién paga.
create table if not exists additional_cards (
  id                uuid primary key default gen_random_uuid(),
  space_id          uuid not null references spaces(id) on delete cascade,
  owner_id          uuid not null references users(id) on delete cascade,     -- titular
  account_id        uuid not null references accounts(id) on delete cascade,  -- la tarjeta (cuenta tipo crédito)
  person_name       text not null,                                            -- "Brenda", "Mamá"
  person_user_id    uuid references users(id) on delete set null,             -- si la persona también usa LucaBot
  mode              text not null check (mode in ('yo_asumo','me_devuelve','preguntar')),
  alert_limit_cents bigint,                                                   -- tope de aviso mensual (null = sin aviso)
  is_active         boolean not null default true,
  created_at        timestamptz not null default now()
);
create index if not exists additional_cards_owner on additional_cards(owner_id);

-- préstamos que nacen de una tarjeta adicional en modo "me lo devuelve" (o de la respuesta "me lo devuelve" al preguntar)
create table if not exists space_loans (
  id              uuid primary key default gen_random_uuid(),
  space_id        uuid not null references spaces(id) on delete cascade,
  card_id         uuid references additional_cards(id) on delete set null,
  lender_id       uuid not null references users(id) on delete cascade,
  borrower_name   text not null,
  borrower_user_id uuid references users(id) on delete set null,
  transaction_id  uuid references transactions(id) on delete set null,
  amount_cents    bigint not null check (amount_cents > 0),
  paid_cents      bigint not null default 0,
  status          text not null default 'pendiente' check (status in ('pendiente','pagado')),
  created_at      timestamptz not null default now()
);
create index if not exists space_loans_lender on space_loans(lender_id, status);

-- consumo registrado con tarjeta adicional → de qué tarjeta y persona salió y cómo se resolvió
alter table transactions add column if not exists additional_card_id uuid references additional_cards(id) on delete set null;
create index if not exists tx_additional_card on transactions(additional_card_id) where additional_card_id is not null;
