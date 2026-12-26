-- 0003 · Subcategoría base "Recargas" bajo Servicios: es gasto variable (cuenta para la meta diaria), a diferencia de los recibos fijos.
insert into categories (id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values
 ('00000000-0000-0000-0000-000000000141', null, '00000000-0000-0000-0000-000000000104', 'gasto', 'Recargas', '📶', 'necesidad', false, 1)
on conflict (id) do nothing;
