import type { DbExecutor } from '../databaseAdapter';
import { AppError } from '../types';

interface RateLimitRow {
  scope_key: string;
  failed_count: number;
  locked_until_ms: number;
}

/**
 * Verifica el límite de intentos fallidos directamente en la base de datos
 * (`auth_rate_limits`), evitando depender de memoria de un solo proceso en Render.
 */
export async function checkAuthRateLimit(
  db: DbExecutor,
  scopeKey: string,
  errorCode: string
): Promise<void> {
  const nowMs = Date.now();
  const row = await db.get<RateLimitRow>(
    `SELECT scope_key, failed_count, locked_until_ms
     FROM auth_rate_limits
     WHERE scope_key = ?`,
    [scopeKey]
  );

  if (row && row.locked_until_ms > nowMs) {
    const remainingSeconds = Math.ceil((row.locked_until_ms - nowMs) / 1000);
    throw new AppError(
      429,
      errorCode,
      `Demasiados intentos fallidos. Espera ${remainingSeconds}s antes de reintentar.`
    );
  }
}

export async function recordAuthFailure(
  db: DbExecutor,
  scopeKey: string,
  maxAttempts: number,
  lockoutMs: number
): Promise<{ locked: boolean; remainingAttempts: number }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const prev = await db.get<RateLimitRow>(
    `SELECT scope_key, failed_count, locked_until_ms
     FROM auth_rate_limits
     WHERE scope_key = ?`,
    [scopeKey]
  );

  const prevCount = prev && prev.locked_until_ms <= nowMs ? prev.failed_count : 0;
  const nextFailed = prevCount + 1;
  const locked = nextFailed >= maxAttempts;
  const lockedUntilMs = locked ? nowMs + lockoutMs : 0;
  const storedCount = locked ? 0 : nextFailed;

  await db.run(
    `INSERT INTO auth_rate_limits (scope_key, failed_count, locked_until_ms, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (scope_key) DO UPDATE SET
       failed_count = excluded.failed_count,
       locked_until_ms = excluded.locked_until_ms,
       updated_at = excluded.updated_at`,
    [scopeKey, storedCount, lockedUntilMs, nowIso]
  );

  return {
    locked,
    remainingAttempts: Math.max(0, maxAttempts - nextFailed),
  };
}

export async function clearAuthFailures(
  db: DbExecutor,
  scopeKey: string
): Promise<void> {
  await db.run(`DELETE FROM auth_rate_limits WHERE scope_key = ?`, [scopeKey]);
}
