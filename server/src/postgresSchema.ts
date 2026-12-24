import fs from 'node:fs';
import path from 'node:path';
import type { PosDatabase } from './databaseAdapter';

export const POSTGRES_TABLES_IN_ORDER = [
  'categories',
  'products',
  'ingredients',
  'product_ingredients',
  'cashier_shifts',
  'extra_tables',
  'ticket_sequences',
  'table_sessions',
  'order_batches',
  'shift_tip_distributions',
  'order_items',
  'item_cancellations',
  'payments',
  'device_tokens',
  'cash_expenses',
  'worker_payouts',
  'admin_users',
  'manager_sessions',
  'section_pins',
  'session_logs',
  'drive_sync_logs',
  'auth_rate_limits',
  'pos_events',
] as const;

export function getPostgresSchemaSql(): string {
  const schemaPath = path.resolve(__dirname, '..', 'supabase', 'schema.sql');
  return fs.readFileSync(schemaPath, 'utf8');
}

/**
 * Aplica de forma idempotente el esquema completo de PostgreSQL (Supabase)
 * usando la misma fuente de verdad `server/supabase/schema.sql`.
 */
export async function applyPostgresSchema(db: PosDatabase): Promise<void> {
  if (db.dialect !== 'postgres') {
    return;
  }
  const sql = getPostgresSchemaSql();
  await db.exec(sql);
  await db.run(
    `ALTER TABLE cashier_shifts
     ADD COLUMN IF NOT EXISTS external_cash_replenishment_cop BIGINT NOT NULL DEFAULT 0`
  );
}
