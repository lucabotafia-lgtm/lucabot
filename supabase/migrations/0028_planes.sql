-- 0028 · Planes: prueba gratis de Pro (sin pagos reales todavía).
alter table users add column if not exists plan_trial_until timestamptz;
alter table users add column if not exists plan_changed_at timestamptz;
