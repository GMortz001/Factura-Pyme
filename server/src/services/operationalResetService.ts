import type { DbExecutor, PosDatabase } from '../databaseAdapter';

/**
 * Tablas operativas (datos de prueba / transaccionales) que se purgan para arrancar en producción.
 * Orden hijo -> padre para respetar llaves foráneas en SQLite con `foreign_keys = ON`.
 */
export const OPERATIONAL_TABLES_TO_PURGE = [
  'payments',
  'item_cancellations',
  'order_items',
  'order_batches',
  'table_sessions',
  'worker_payouts',
  'shift_tip_distributions',
  'cash_expenses',
  'cashier_shifts',
  'extra_tables',
  'session_logs',
  'drive_sync_logs',
  'manager_sessions',
  'auth_rate_limits',
  'pos_events',
] as const;

/**
 * Tablas que se conservan intactas: catálogo/menú, ingredientes y agotados,
 * cuentas admin/manager, PINs cifrados por sección y dispositivos registrados.
 */
export const PRESERVED_TABLES = [
  'categories',
  'products',
  'ingredients',
  'product_ingredients',
  'admin_users',
  'section_pins',
  'device_tokens',
] as const;

export type TableCounts = Record<string, number>;

export interface OperationalResetResult {
  dialect: PosDatabase['dialect'];
  purgedBefore: TableCounts;
  purgedAfter: TableCounts;
  preservedBefore: TableCounts;
  preservedAfter: TableCounts;
  ticketSequenceValue: number;
}

async function countTables(db: DbExecutor, tables: readonly string[]): Promise<TableCounts> {
  const counts: TableCounts = {};
  for (const table of tables) {
    const row = await db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`);
    counts[table] = Number(row?.total ?? 0);
  }
  return counts;
}

async function readTicketSequence(db: DbExecutor): Promise<number> {
  const row = await db.get<{ current_value: number }>(
    `SELECT current_value FROM ticket_sequences WHERE name = 'INTERNAL_TICKET'`
  );
  return Number(row?.current_value ?? 0);
}

/**
 * Purga idempotente de datos operativos en SQLite o PostgreSQL (Supabase):
 * - Elimina facturas/sesiones, rondas, ítems, cobros, anulaciones, propinas, gastos,
 *   pagos a trabajadores, jornadas de caja, mesas extra, session_logs, drive_sync_logs,
 *   sesiones de gerencia y contadores de intentos fallidos.
 * - Reinicia consecutivos (ticket interno a 0 -> próximo 0001) y secuencias de IDs.
 * - Nunca toca catálogo, ingredientes/agotados, admin_users ni section_pins.
 */
export async function resetOperationalDataPos(db: PosDatabase): Promise<OperationalResetResult> {
  const purgedBefore = await countTables(db, OPERATIONAL_TABLES_TO_PURGE);
  const preservedBefore = await countTables(db, PRESERVED_TABLES);

  await db.transaction(async (tx) => {
    if (db.dialect === 'postgres') {
      // TRUNCATE conjunto: respeta FKs entre las tablas listadas y reinicia IDENTITY
      const tableList = OPERATIONAL_TABLES_TO_PURGE.map((t) => `public.${t}`).join(', ');
      await tx.run(`TRUNCATE TABLE ${tableList} RESTART IDENTITY`);
    } else {
      for (const table of OPERATIONAL_TABLES_TO_PURGE) {
        await tx.run(`DELETE FROM ${table}`);
      }
      const hasSqliteSequence = await tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`
      );
      if (hasSqliteSequence) {
        const placeholders = OPERATIONAL_TABLES_TO_PURGE.map(() => '?').join(', ');
        await tx.run(
          `DELETE FROM sqlite_sequence WHERE name IN (${placeholders})`,
          [...OPERATIONAL_TABLES_TO_PURGE]
        );
      }
    }

    await tx.run(
      `INSERT INTO ticket_sequences (name, current_value)
       VALUES ('INTERNAL_TICKET', 0)
       ON CONFLICT (name) DO UPDATE SET current_value = 0`
    );
  }, 'reset_operational_data');

  return {
    dialect: db.dialect,
    purgedBefore,
    purgedAfter: await countTables(db, OPERATIONAL_TABLES_TO_PURGE),
    preservedBefore,
    preservedAfter: await countTables(db, PRESERVED_TABLES),
    ticketSequenceValue: await readTicketSequence(db),
  };
}
