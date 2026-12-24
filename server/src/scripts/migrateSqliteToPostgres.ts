import path from 'node:path';
import dotenv from 'dotenv';
import { PostgresAdapter, type DbExecutor, type PosDatabase } from '../databaseAdapter';
import { createDatabase, type SqliteDatabase } from '../db';
import { applyPostgresSchema } from '../postgresSchema';

dotenv.config();

interface TableMigrationSpec {
  name: string;
  columns: readonly string[];
  conflictTarget: string;
  hasIdentityId: boolean;
  onConflictDoNothing?: boolean;
}

/**
 * Orden estricto respetando claves foráneas (padres antes que hijos).
 * Excluye `auth_rate_limits` por ser contadores efímeros de intentos fallidos.
 */
export const MIGRATION_TABLES: readonly TableMigrationSpec[] = [
  {
    name: 'categories',
    columns: ['id', 'name', 'default_station', 'sort_order'],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'products',
    columns: ['id', 'category_id', 'name', 'price_cop', 'station', 'is_available', 'requires_kds'],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'ingredients',
    columns: ['id', 'name', 'category_label', 'is_available', 'sort_order'],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'product_ingredients',
    columns: ['product_id', 'ingredient_id', 'flavor_name'],
    conflictTarget: 'product_id, ingredient_id, flavor_name',
    hasIdentityId: false,
    onConflictDoNothing: true,
  },
  {
    name: 'cashier_shifts',
    columns: [
      'id',
      'business_date',
      'status',
      'opened_at',
      'closed_at',
      'closing_notes',
      'opening_bills_cop',
      'opening_coins_cop',
      'inherited_opening_base_cop',
      'opening_base_confirmed',
      'opening_variance_cop',
      'opening_variance_note',
      'closing_base_bills_cop',
      'closing_base_coins_cop',
      'closing_base_cop',
      'counted_cash_cop',
      'external_cash_replenishment_cop',
      'closing_variance_cop',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'extra_tables',
    columns: ['table_number', 'label', 'created_at'],
    conflictTarget: 'table_number',
    hasIdentityId: false,
  },
  {
    name: 'ticket_sequences',
    columns: ['name', 'current_value'],
    conflictTarget: 'name',
    hasIdentityId: false,
  },
  {
    name: 'table_sessions',
    columns: [
      'id',
      'table_number',
      'status',
      'has_cross_station',
      'opened_at',
      'closed_at',
      'total_cop',
      'service_tip_cop',
      'shift_id',
      'ticket_number',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'order_batches',
    columns: [
      'id',
      'session_id',
      'batch_number',
      'idempotency_key',
      'has_cross_station',
      'shift_id',
      'shift_order_number',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'shift_tip_distributions',
    columns: [
      'id',
      'shift_id',
      'total_tips_cop',
      'workers_count',
      'share_per_worker_cop',
      'distributed_total_cop',
      'remainder_cop',
      'worker_names_json',
      'distributed_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'order_items',
    columns: [
      'id',
      'batch_id',
      'session_id',
      'product_id',
      'product_name_snapshot',
      'quantity',
      'unit_price_cop',
      'subtotal_cop',
      'notes',
      'station',
      'prep_status',
      'updated_at',
      'cancelled_at',
      'cancel_reason',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'item_cancellations',
    columns: [
      'id',
      'session_id',
      'order_item_id',
      'product_name_snapshot',
      'quantity',
      'unit_price_cop',
      'subtotal_cop',
      'reason',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'payments',
    columns: [
      'id',
      'session_id',
      'idempotency_key',
      'request_key',
      'method',
      'amount_cop',
      'cash_received_cop',
      'change_cop',
      'payer_label',
      'payment_channel',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'device_tokens',
    columns: ['id', 'token', 'role', 'updated_at'],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'cash_expenses',
    columns: [
      'id',
      'shift_id',
      'category',
      'description',
      'amount_cop',
      'source_method',
      'payment_channel',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'worker_payouts',
    columns: [
      'id',
      'shift_id',
      'worker_name',
      'role_label',
      'amount_cop',
      'source_method',
      'payment_channel',
      'entry_time',
      'exit_time',
      'worked_hours',
      'hourly_rate_cop',
      'notes',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'admin_users',
    columns: [
      'id',
      'email',
      'full_name',
      'password_hash',
      'role',
      'is_active',
      'created_by_user_id',
      'created_at',
      'updated_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'manager_sessions',
    columns: [
      'id',
      'user_id',
      'token_hash',
      'device_info',
      'created_at',
      'last_seen_at',
      'expires_at',
      'revoked_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'section_pins',
    columns: ['section_role', 'pin_hash', 'pin_encrypted', 'updated_at', 'updated_by_user_id'],
    conflictTarget: 'section_role',
    hasIdentityId: false,
  },
  {
    name: 'session_logs',
    columns: [
      'id',
      'section_role',
      'entered_at',
      'last_seen_at',
      'closed_at',
      'closed_by',
      'device_info',
      'session_token_hash',
      'status',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
  {
    name: 'drive_sync_logs',
    columns: [
      'id',
      'period',
      'filename',
      'drive_file_id',
      'drive_web_view_link',
      'triggered_by',
      'status',
      'error_message',
      'created_at',
    ],
    conflictTarget: 'id',
    hasIdentityId: true,
  },
];

export interface TableMigrationReport {
  table: string;
  sqliteCount: number;
  migratedCount: number;
  postgresCount: number;
}

export interface SqliteToPostgresMigrationResult {
  tables: TableMigrationReport[];
  totalMigratedRows: number;
}

function getSqliteTableColumns(sqliteDb: SqliteDatabase, tableName: string): string[] {
  const rows = sqliteDb
    .prepare<[], { name: string }>(`PRAGMA table_info(${tableName})`)
    .all();
  return rows.map((r) => r.name);
}

async function getPostgresTableColumns(
  pgDb: DbExecutor,
  tableName: string
): Promise<Set<string>> {
  const rows = await pgDb.all<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ?`,
    [tableName]
  );
  return new Set(rows.map((r) => r.column_name));
}

/**
 * Migra de forma idempotente todas las tablas de `factura-pyme.db` (SQLite) hacia
 * PostgreSQL (Supabase), preservando IDs exactos y sincronizando las secuencias IDENTITY.
 */
export async function migrateSqliteToPostgres(
  sqliteDb: SqliteDatabase,
  pgDb: PosDatabase
): Promise<SqliteToPostgresMigrationResult> {
  if (pgDb.dialect !== 'postgres') {
    throw new Error('El destino de migrateSqliteToPostgres debe ser una base PostgreSQL.');
  }

  await applyPostgresSchema(pgDb);

  const reports: TableMigrationReport[] = [];
  let totalMigratedRows = 0;

  await pgDb.transaction(async (tx) => {
    for (const spec of MIGRATION_TABLES) {
      const existingCols = getSqliteTableColumns(sqliteDb, spec.name);
      if (existingCols.length === 0) {
        reports.push({
          table: spec.name,
          sqliteCount: 0,
          migratedCount: 0,
          postgresCount: 0,
        });
        continue;
      }

      // Columnas reales = intersección SQLite ∩ PostgreSQL (evita desajustes por migraciones históricas)
      const pgCols = await getPostgresTableColumns(tx, spec.name);
      const activeColumns =
        pgCols.size > 0 ? existingCols.filter((c) => pgCols.has(c)) : existingCols;
      if (activeColumns.length === 0) {
        continue;
      }

      const selectColsSql = activeColumns.join(', ');
      const rows = sqliteDb
        .prepare<[], Record<string, unknown>>(`SELECT ${selectColsSql} FROM ${spec.name}`)
        .all();

      const placeholders = activeColumns.map(() => '?').join(', ');
      const conflictColumns = spec.conflictTarget.split(',').map((c) => c.trim());
      const updateColumns = activeColumns.filter((c) => !conflictColumns.includes(c));

      const conflictClause =
        spec.onConflictDoNothing || updateColumns.length === 0
          ? `ON CONFLICT (${spec.conflictTarget}) DO NOTHING`
          : `ON CONFLICT (${spec.conflictTarget}) DO UPDATE SET ${updateColumns
              .map((col) =>
                spec.name === 'ticket_sequences' && col === 'current_value'
                  ? `current_value = GREATEST(ticket_sequences.current_value, excluded.current_value)`
                  : `${col} = excluded.${col}`
              )
              .join(', ')}`;

      const insertSql = `INSERT INTO ${spec.name} (${selectColsSql}) VALUES (${placeholders}) ${conflictClause}`;

      for (const row of rows) {
        const params = activeColumns.map((col) => {
          const val = row[col];
          return val === undefined ? null : val;
        });
        await tx.run(insertSql, params);
      }

      if (spec.hasIdentityId) {
        await tx.get(
          `SELECT setval(
             pg_get_serial_sequence('public.${spec.name}', 'id'),
             COALESCE((SELECT MAX(id) FROM public.${spec.name}), 1),
             (SELECT COUNT(*) > 0 FROM public.${spec.name})
           )`
        );
      }

      const pgCountRow = await tx.get<{ total: number }>(
        `SELECT COUNT(*) AS total FROM ${spec.name}`
      );
      const postgresCount = Number(pgCountRow?.total ?? 0);

      totalMigratedRows += rows.length;
      reports.push({
        table: spec.name,
        sqliteCount: rows.length,
        migratedCount: rows.length,
        postgresCount,
      });
    }
  }, 'migrate_sqlite_to_postgres');

  return {
    tables: reports,
    totalMigratedRows,
  };
}

async function runCli(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      'Falta la variable DATABASE_URL. Configura la cadena PostgreSQL de Supabase antes de ejecutar db:migrate:supabase.'
    );
  }

  const sqlitePath =
    process.env.SQLITE_SOURCE_PATH?.trim() ||
    process.env.DB_PATH?.trim() ||
    path.resolve(__dirname, '..', '..', 'data', 'factura-pyme.db');

  console.log(`[migrate] Origen SQLite: ${sqlitePath}`);
  const sqliteDb = createDatabase(sqlitePath);
  const pgDb = new PostgresAdapter(databaseUrl);

  try {
    await pgDb.ping();
    const result = await migrateSqliteToPostgres(sqliteDb, pgDb);
    console.log('\nResumen de migración SQLite -> Supabase (PostgreSQL):');
    for (const item of result.tables) {
      console.log(
        `  - ${item.table.padEnd(25)} SQLite: ${String(item.sqliteCount).padStart(5)} | Supabase: ${String(item.postgresCount).padStart(5)}`
      );
    }
    console.log(`\nTotal de filas procesadas: ${result.totalMigratedRows}`);
  } finally {
    sqliteDb.close();
    await pgDb.close();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('[migrate] Error durante la migración:', err);
    process.exit(1);
  });
}
