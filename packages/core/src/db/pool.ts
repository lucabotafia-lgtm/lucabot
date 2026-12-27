import pg from 'pg';

// bigint (int8) y numeric llegan como string: los convertimos a número (los montos son centavos enteros, caben en double)
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
// date sin hora: dejar como 'YYYY-MM-DD' (nada de medianoche local)
pg.types.setTypeParser(1082, (v) => v);

export interface Db {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<pg.QueryResult<R>>;
}

let pool: pg.Pool | null = null;

export function getPool(connectionString = process.env.DATABASE_URL): pg.Pool {
  if (pool) return pool;
  if (!connectionString) throw new Error('Falta DATABASE_URL');
  pool = new pg.Pool({
    connectionString,
    max: 10,
    ssl: connectionString.includes('supabase.co') || connectionString.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined
  });
  // Un cliente ocioso que se cae (Supabase cierra conexiones) emite 'error'; sin este guardián Node mata el proceso
  pool.on('error', (e) => console.error('[pg pool] conexión ociosa falló:', e.message));
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/** Ejecuta `fn` dentro de una transacción; hace rollback si lanza. */
export async function withTransaction<T>(fn: (db: pg.PoolClient) => Promise<T>, p = getPool()): Promise<T> {
  const client = await p.connect();
  try {
    await client.query('begin');
    const r = await fn(client);
    await client.query('commit');
    return r;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

export async function one<R extends pg.QueryResultRow>(db: Db, text: string, params?: unknown[]): Promise<R | null> {
  const r = await db.query<R>(text, params);
  return r.rows[0] ?? null;
}

export async function many<R extends pg.QueryResultRow>(db: Db, text: string, params?: unknown[]): Promise<R[]> {
  const r = await db.query<R>(text, params);
  return r.rows;
}
