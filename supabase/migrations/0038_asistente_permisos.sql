-- 0038 · Asistente (R7.8): qué hace solo y qué pregunta, por tipo de acción.
-- {"registrar":"solo","clasificar":"solo","mover":"pregunta","topes":"pregunta","metas":"pregunta","borrar":"pregunta","pagos":"pregunta"}
-- Vacío = valores por defecto (ver packages/core/src/services/asistente.ts).
alter table users add column if not exists asistente_permisos jsonb not null default '{}'::jsonb;
