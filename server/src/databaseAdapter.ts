import type Database from 'better-sqlite3';
import { Pool, types as pgTypes, type PoolConfig, type QueryResult } from 'pg';

export type SqliteDatabase = Database.Database;
export type DatabaseDialect = 'sqlite' | 'postgres';

// PostgreSQL devuelve COUNT(*) y SUM(int) como INT8 (OID 20) en string por defecto.
// Parseamos INT8 a number seguro para mantener paridad exacta con SQLite y montos enteros en COP.
pgTypes.setTypeParser(20, (val: string) => {
  const parsed = Number(val);
  return Number.isSafeInteger(parsed) ? parsed : Number(val);
});

export interface DbRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbExecutor {
  readonly dialect: DatabaseDialect;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  run(sql: string, params?: readonly unknown[]): Promise<DbRunResult>;
  exec(sql: string): Promise<void>;
}

export interface DbPingResult {
  ok: boolean;
  dialect: DatabaseDialect;
  latencyMs: number;
}

export interface PosDatabase extends DbExecutor {
  readonly isEphemeralOrCloud: boolean;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>, lockKey?: string): Promise<T>;
  ping(): Promise<DbPingResult>;
  close(): Promise<void>;
  getRawSqlite(): SqliteDatabase | null;
}

export interface PgClientLike {
  query(text: string, values?: unknown[]): Promise<QueryResult>;
  release(): void;
}

export interface PgPoolLike {
  query(text: string, values?: unknown[]): Promise<QueryResult>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

/**
 * Traduce placeholders posicionales `?` a `$1, $2, ...` de PostgreSQL
 * respetando literales entre comillas simples `'...'` y comillas escapadas `''`.
 */
export function translateSqlPlaceholdersToPg(sql: string): string {
  let out = '';
  let index = 1;
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (ch === '?' && !inSingleQuote) {
      out += `$${index}`;
      index += 1;
      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Construye la configuración de Pool `pg` optimizada para Supabase (Direct :5432 o Supavisor :6543)
 * y despliegue en Render, activando SSL automáticamente para hosts remotos.
 */
export function buildPgPoolConfig(databaseUrl: string): PoolConfig {
  const trimmed = databaseUrl.trim();
  const parsed = new URL(trimmed);
  const host = parsed.hostname.toLowerCase();
  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '::1';

  const sslModeEnv = (process.env.PGSSLMODE ?? '').trim().toLowerCase();
  const urlSslMode = (parsed.searchParams.get('sslmode') ?? '').trim().toLowerCase();
  const disableSsl =
    sslModeEnv === 'disable' || urlSslMode === 'disable' || isLocalHost;

  // Retirar sslmode de la URL cuando activamos ssl: { rejectUnauthorized: false }
  // para evitar que pg-connection-string sobrescriba la validación del certificado del pooler.
  if (!disableSsl && parsed.searchParams.has('sslmode')) {
    parsed.searchParams.delete('sslmode');
  }

  const maxConnections = Number(process.env.PG_POOL_MAX);
  return {
    connectionString: parsed.toString(),
    max: Number.isInteger(maxConnections) && maxConnections > 0 ? maxConnections : 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    ...(!disableSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

class PostgresTxExecutor implements DbExecutor {
  public readonly dialect: DatabaseDialect = 'postgres';
  private readonly client: PgClientLike;

  constructor(client: PgClientLike) {
    this.client = client;
  }

  public async get<T>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<T | undefined> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.client.query(pgSql, [...params]);
    return res.rows[0] as T | undefined;
  }

  public async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.client.query(pgSql, [...params]);
    return res.rows as T[];
  }

  public async run(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbRunResult> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.client.query(pgSql, [...params]);
    const firstRow = res.rows[0] as { id?: unknown } | undefined;
    const lastId =
      firstRow && typeof firstRow.id === 'number'
        ? firstRow.id
        : firstRow && typeof firstRow.id === 'string' && /^\d+$/.test(firstRow.id)
          ? Number(firstRow.id)
          : 0;
    return {
      changes: res.rowCount ?? 0,
      lastInsertRowid: lastId,
    };
  }

  public async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }
}

export class PostgresAdapter implements PosDatabase {
  public readonly dialect: DatabaseDialect = 'postgres';
  public readonly isEphemeralOrCloud = true;
  private readonly pool: PgPoolLike;

  constructor(databaseUrlOrPool: string | PgPoolLike) {
    if (typeof databaseUrlOrPool === 'string') {
      this.pool = new Pool(buildPgPoolConfig(databaseUrlOrPool));
    } else {
      this.pool = databaseUrlOrPool;
    }
  }

  public async get<T>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<T | undefined> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.pool.query(pgSql, [...params]);
    return res.rows[0] as T | undefined;
  }

  public async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.pool.query(pgSql, [...params]);
    return res.rows as T[];
  }

  public async run(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbRunResult> {
    const pgSql = translateSqlPlaceholdersToPg(sql);
    const res = await this.pool.query(pgSql, [...params]);
    const firstRow = res.rows[0] as { id?: unknown } | undefined;
    const lastId =
      firstRow && typeof firstRow.id === 'number'
        ? firstRow.id
        : firstRow && typeof firstRow.id === 'string' && /^\d+$/.test(firstRow.id)
          ? Number(firstRow.id)
          : 0;
    return {
      changes: res.rowCount ?? 0,
      lastInsertRowid: lastId,
    };
  }

  public async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  /**
   * Ejecuta una transacción ACID en PostgreSQL con candado transaccional `pg_advisory_xact_lock`,
   * liberado automáticamente al hacer COMMIT o ROLLBACK (100% compatible con Supavisor :6543
   * y múltiples instancias en Render).
   */
  public async transaction<T>(
    fn: (tx: DbExecutor) => Promise<T>,
    lockKey = 'factura_pyme_pos_write_lock'
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
      const tx = new PostgresTxExecutor(client);
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignorar error secundario en rollback
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async ping(): Promise<DbPingResult> {
    const start = Date.now();
    await this.pool.query('SELECT 1 AS ok');
    return {
      ok: true,
      dialect: 'postgres',
      latencyMs: Date.now() - start,
    };
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }

  public getRawSqlite(): SqliteDatabase | null {
    return null;
  }
}

class SqliteDirectExecutor implements DbExecutor {
  public readonly dialect: DatabaseDialect = 'sqlite';
  private readonly rawDb: SqliteDatabase;

  constructor(rawDb: SqliteDatabase) {
    this.rawDb = rawDb;
  }

  public async get<T>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<T | undefined> {
    return this.rawDb.prepare(sql).get(...params) as T | undefined;
  }

  public async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.rawDb.prepare(sql).all(...params) as T[];
  }

  public async run(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbRunResult> {
    const info = this.rawDb.prepare(sql).run(...params);
    return {
      changes: info.changes,
      lastInsertRowid: Number(info.lastInsertRowid ?? 0),
    };
  }

  public async exec(sql: string): Promise<void> {
    this.rawDb.exec(sql);
  }
}

/**
 * Adaptador SQLite asíncrono con serialización segura de transacciones (`BEGIN IMMEDIATE`)
 * para soportar ráfagas concurrentes (`Promise.all`) sin colisiones sobre una conexión única.
 */
export class SqliteAdapter implements PosDatabase {
  public readonly dialect: DatabaseDialect = 'sqlite';
  public readonly isEphemeralOrCloud: boolean;
  private readonly rawDb: SqliteDatabase;
  private readonly direct: SqliteDirectExecutor;
  private activeTxPromise: Promise<void> | null = null;

  constructor(rawDb: SqliteDatabase) {
    this.rawDb = rawDb;
    this.isEphemeralOrCloud = Boolean(rawDb.memory);
    this.direct = new SqliteDirectExecutor(rawDb);
  }

  private async waitForNoActiveTx(): Promise<void> {
    while (this.activeTxPromise !== null) {
      await this.activeTxPromise;
    }
  }

  public async get<T>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<T | undefined> {
    await this.waitForNoActiveTx();
    return this.direct.get<T>(sql, params);
  }

  public async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    await this.waitForNoActiveTx();
    return this.direct.all<T>(sql, params);
  }

  public async run(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<DbRunResult> {
    await this.waitForNoActiveTx();
    return this.direct.run(sql, params);
  }

  public async exec(sql: string): Promise<void> {
    await this.waitForNoActiveTx();
    return this.direct.exec(sql);
  }

  public async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    await this.waitForNoActiveTx();

    let releaseLock!: () => void;
    const lockPromise = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    this.activeTxPromise = lockPromise;

    try {
      this.rawDb.exec('BEGIN IMMEDIATE');
      const result = await fn(this.direct);
      this.rawDb.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        if (this.rawDb.inTransaction) {
          this.rawDb.exec('ROLLBACK');
        }
      } catch {
        // Ignorar si ya fue revertida
      }
      throw err;
    } finally {
      this.activeTxPromise = null;
      releaseLock();
    }
  }

  public async ping(): Promise<DbPingResult> {
    const start = Date.now();
    await this.waitForNoActiveTx();
    this.rawDb.prepare('SELECT 1 AS ok').get();
    return {
      ok: true,
      dialect: 'sqlite',
      latencyMs: Date.now() - start,
    };
  }

  public async close(): Promise<void> {
    await this.waitForNoActiveTx();
    if (this.rawDb.open) {
      this.rawDb.close();
    }
  }

  public getRawSqlite(): SqliteDatabase | null {
    return this.rawDb;
  }
}
