-- 0034 · Frente bot (R7.6): un movimiento corregido por chat ("no, eran 30", "era de ayer") guarda antes/después/fecha,
-- para que Transacciones muestre la etiqueta "corregido por WhatsApp".
alter table transactions add column if not exists edited_from_whatsapp jsonb;
