-- 0031 · Importar historial: lotes de importación (export de WhatsApp, Excel/CSV, estado de cuenta del banco).
--        El archivo se procesa en segundo plano; la web consulta el estado por polling. Los movimientos importados
--        llevan source = 'importado' y el id del lote para poder deshacer el lote completo.

create table if not exists import_batches (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users(id) on delete cascade,
  kind            text not null check (kind in ('whatsapp','tabla','estado_cuenta')),
  filename        text not null,
  size_bytes      bigint not null default 0,
  status          text not null default 'procesando' check (status in ('procesando','listo','importando','importado','deshecho','error')),
  stage           text,                              -- "Leyendo el chat", "Leyendo fotos 12/80"…
  progress_done   int not null default 0,
  progress_total  int not null default 0,
  options         jsonb not null default '{}'::jsonb, -- account_id por defecto, tipo de cuenta (debito/credito), autores elegidos…
  mapping         jsonb,                             -- tablas: {fecha, monto, descripcion, categoria, cuenta, tipo, header_row}
  columns         jsonb,                             -- tablas: cabeceras detectadas y muestras
  rows            jsonb not null default '[]'::jsonb, -- vista previa: una fila por movimiento
  summary         jsonb not null default '{}'::jsonb, -- conteos por estado, autores, fotos leídas…
  error           text,
  imported_count  int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  imported_at     timestamptz,
  undone_at       timestamptz
);
create index if not exists import_batches_user on import_batches(user_id, created_at desc);

alter table transactions add column if not exists import_batch_id uuid references import_batches(id) on delete set null;
create index if not exists tx_import_batch on transactions(import_batch_id) where import_batch_id is not null;
