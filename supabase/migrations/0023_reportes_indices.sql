-- 0023 · Módulo reportes: índice para los agregados por tipo y fecha (gastos por categoría mes a mes, hormiga, medios de pago)
create index if not exists tx_user_type_date on transactions(user_id, type, occurred_at) where status in ('confirmada', 'por_clasificar');
