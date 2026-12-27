-- Módulo cuentas (1/3): preferencias por usuario sobre categorías (globales o propias).
-- Se eligió una tabla en vez de users.hidden_category_ids jsonb porque además de ocultar guarda el orden propio
-- y permite consultar con un join desde listCategories.
create table if not exists category_prefs (
  user_id      uuid not null references users(id) on delete cascade,
  category_id  uuid not null references categories(id) on delete cascade,
  sort_order   int,                                -- null = usar el sort_order de la categoría
  hidden       boolean not null default false,     -- oculta en listas y en el bot; los movimientos viejos conservan su etiqueta
  updated_at   timestamptz not null default now(),
  primary key (user_id, category_id)
);
create index if not exists category_prefs_user on category_prefs(user_id);
