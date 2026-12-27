-- Módulo cuentas (4/4) · integración con onboarding: marca qué ocultas vienen del perfil elegido,
-- para que al cambiar de perfil se liberen solo esas y no las que el usuario ocultó a mano en Categorías.
alter table category_prefs add column if not exists profile_hidden boolean not null default false;
