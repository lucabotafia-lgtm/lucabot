-- Módulo cuentas (3/3): índice para listar y borrar reglas aprendidas por usuario desde /categorias.
create index if not exists rules_user on rules(user_id, created_at);
