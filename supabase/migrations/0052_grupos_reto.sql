-- 0052 · Grupos de reto: ranking del mes entre amigos. Solo se comparten % de ahorro, días en verde, racha y PL; nunca montos.
create table if not exists challenge_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  code        text not null unique,                       -- LUCA-7XK9
  goal        text not null default 'ahorro' check (goal in ('ahorro','verdes','pl')),
  owner_id    uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create table if not exists challenge_group_members (
  group_id    uuid not null references challenge_groups(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  alias       text not null,                               -- el nombre que ven los demás
  joined_at   timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists challenge_group_members_user on challenge_group_members(user_id);
