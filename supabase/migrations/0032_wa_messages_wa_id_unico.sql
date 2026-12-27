-- Revisión final: idempotencia real de los mensajes entrantes.
-- El bot ya preguntaba "¿este wa_id ya se procesó?" antes de insertarlo, pero sin índice (lectura secuencial creciente)
-- y con una ventana de carrera: si Meta entrega el mismo mensaje dos veces casi a la vez, las dos pasaban el chequeo.
-- Se quitan los repetidos que pudieran existir (misma entrega duplicada; se conserva el primero) y se pone un índice
-- único parcial sobre los entrantes. logWaMessage hace `on conflict do nothing` y devuelve null en el repetido.
delete from wa_messages a using wa_messages b
 where a.direction = 'in' and b.direction = 'in' and a.wa_id is not null and a.wa_id = b.wa_id and a.id > b.id;
create unique index if not exists wa_messages_in_wa_id on wa_messages (wa_id) where direction = 'in' and wa_id is not null;
