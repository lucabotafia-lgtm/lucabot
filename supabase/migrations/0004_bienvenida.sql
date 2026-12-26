-- Ronda 3: bienvenida web. Correo de respaldo (opcional, sin verificar aún), día de pago del ingreso y marca de registro completado.
alter table users add column if not exists email text;
alter table users add column if not exists email_verified_at timestamptz;
alter table users add column if not exists pay_day int check (pay_day between 1 and 31);
alter table users add column if not exists onboarded_at timestamptz;
