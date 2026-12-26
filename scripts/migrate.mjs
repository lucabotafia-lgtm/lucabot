// Aplica supabase/migrations/*.sql en orden sobre DATABASE_URL (idempotente: guarda las aplicadas en schema_migrations)
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
const url = process.env.DATABASE_URL; if (!url) { console.error('Falta DATABASE_URL'); process.exit(1); }
const c = new pg.Client({ connectionString: url, ssl: url.includes('supabase.co') ? { rejectUnauthorized: false } : undefined });
await c.connect();
await c.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())');
const done = new Set((await c.query('select name from schema_migrations')).rows.map(r => r.name));
for (const f of readdirSync(new URL('../supabase/migrations', import.meta.url)).filter(f => f.endsWith('.sql')).sort()) {
  if (done.has(f)) continue;
  const sql = readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
  await c.query('begin'); try { await c.query(sql); await c.query('insert into schema_migrations(name) values($1)', [f]); await c.query('commit'); console.log('aplicada', f); }
  catch (e) { await c.query('rollback'); console.error('falló', f, e.message); process.exit(1); }
}
await c.end(); console.log('migraciones al día');
