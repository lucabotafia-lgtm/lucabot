-- 0035 · Frente bot (R7.1 lado chat): "modo discreto" oculta los montos en las respuestas del bot hasta que el usuario escribe "mostrar".
alter table users add column if not exists discreet boolean not null default false;
