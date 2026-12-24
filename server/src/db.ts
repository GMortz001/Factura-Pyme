import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {
  PostgresAdapter,
  SqliteAdapter,
  type DatabaseDialect,
  type DbExecutor,
  type DbPingResult,
  type DbRunResult,
  type PosDatabase,
  type SqliteDatabase,
} from './databaseAdapter';

export type {
  DatabaseDialect,
  DbExecutor,
  DbPingResult,
  DbRunResult,
  PosDatabase,
  SqliteDatabase,
};

export type DatabaseInput = PosDatabase | SqliteDatabase;

const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'factura-pyme.db');

let activeDb: SqliteDatabase | null = null;
let activePosDb: PosDatabase | null = null;
const sqliteAdapterCache = new WeakMap<SqliteDatabase, SqliteAdapter>();

function loadBetterSqlite3(): typeof Database {
  // Carga perezosa para que en Render con PostgreSQL (DATABASE_URL) no se inicialice el binario SQLite
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('better-sqlite3') as typeof Database;
}

/**
 * Inicializa una conexión SQLite transaccional blindada para concurrencia en restaurante:
 * - WAL permite lecturas concurrentes sin bloquear escrituras.
 * - foreign_keys garantiza integridad referencial estricta.
 * - busy_timeout = 5000 evita errores SQLITE_BUSY en ráfagas simultáneas de pedidos/pagos.
 */
export function createDatabase(customPath?: string): SqliteDatabase {
  const resolvedPath = customPath ?? process.env.DB_PATH ?? DEFAULT_DB_PATH;

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const DatabaseCtor = loadBetterSqlite3();
  const db = new DatabaseCtor(resolvedPath);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  applySchema(db);
  return db;
}

export function applySchema(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      default_station TEXT NOT NULL CHECK (default_station IN ('PIZZERIA', 'COCINA')),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      name TEXT NOT NULL UNIQUE,
      price_cop INTEGER NOT NULL CHECK (price_cop >= 0),
      station TEXT NOT NULL CHECK (station IN ('PIZZERIA', 'COCINA')),
      is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
      requires_kds INTEGER NOT NULL DEFAULT 1 CHECK (requires_kds IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS cashier_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      closing_notes TEXT,
      opening_bills_cop INTEGER NOT NULL DEFAULT 0 CHECK (opening_bills_cop >= 0),
      opening_coins_cop INTEGER NOT NULL DEFAULT 0 CHECK (opening_coins_cop >= 0),
      inherited_opening_base_cop INTEGER NOT NULL DEFAULT 0 CHECK (inherited_opening_base_cop >= 0),
      opening_base_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (opening_base_confirmed IN (0, 1)),
      opening_variance_cop INTEGER NOT NULL DEFAULT 0,
      opening_variance_note TEXT,
      closing_base_bills_cop INTEGER NOT NULL DEFAULT 0 CHECK (closing_base_bills_cop >= 0),
      closing_base_coins_cop INTEGER NOT NULL DEFAULT 0 CHECK (closing_base_coins_cop >= 0),
      closing_base_cop INTEGER NOT NULL DEFAULT 0 CHECK (closing_base_cop >= 0),
      counted_cash_cop INTEGER CHECK (counted_cash_cop IS NULL OR counted_cash_cop >= 0),
      external_cash_replenishment_cop INTEGER NOT NULL DEFAULT 0 CHECK (external_cash_replenishment_cop >= 0),
      closing_variance_cop INTEGER
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cashier_shifts_single_open
      ON cashier_shifts(status)
      WHERE status = 'OPEN';

    CREATE INDEX IF NOT EXISTS idx_cashier_shifts_business_date
      ON cashier_shifts(business_date, opened_at);

    CREATE TABLE IF NOT EXISTS extra_tables (
      table_number INTEGER PRIMARY KEY CHECK (table_number >= 14 AND table_number <= 99),
      label TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_sequences (
      name TEXT PRIMARY KEY,
      current_value INTEGER NOT NULL DEFAULT 0 CHECK (current_value >= 0)
    );

    INSERT INTO ticket_sequences (name, current_value)
    VALUES ('INTERNAL_TICKET', 0)
    ON CONFLICT(name) DO NOTHING;

    CREATE TABLE IF NOT EXISTS table_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_number INTEGER NOT NULL CHECK (table_number >= 0 AND table_number <= 99),
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PAID', 'CANCELLED')),
      has_cross_station INTEGER NOT NULL DEFAULT 0 CHECK (has_cross_station IN (0, 1)),
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      total_cop INTEGER NOT NULL DEFAULT 0 CHECK (total_cop >= 0),
      service_tip_cop INTEGER NOT NULL DEFAULT 0 CHECK (service_tip_cop >= 0),
      shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
      ticket_number INTEGER
    );

    -- Garantiza a nivel de motor que una mesa (0..13) jamás tenga dos cuentas abiertas al mismo tiempo
    CREATE UNIQUE INDEX IF NOT EXISTS idx_table_sessions_unique_open
      ON table_sessions(table_number)
      WHERE status = 'OPEN';

    CREATE INDEX IF NOT EXISTS idx_table_sessions_status_opened
      ON table_sessions(status, opened_at);

    CREATE INDEX IF NOT EXISTS idx_table_sessions_closed_at
      ON table_sessions(status, closed_at);

    CREATE TABLE IF NOT EXISTS order_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
      batch_number INTEGER NOT NULL CHECK (batch_number >= 1),
      idempotency_key TEXT NOT NULL UNIQUE,
      has_cross_station INTEGER NOT NULL DEFAULT 0 CHECK (has_cross_station IN (0, 1)),
      shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
      shift_order_number INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE (session_id, batch_number)
    );

    CREATE INDEX IF NOT EXISTS idx_order_batches_session_id
      ON order_batches(session_id);

    -- Catálogo de ingredientes y vínculo con productos/sabores (permite marcar agotados sin ocultar el producto)
    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category_label TEXT NOT NULL DEFAULT 'General',
      is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS product_ingredients (
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      flavor_name TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (product_id, ingredient_id, flavor_name)
    );

    CREATE INDEX IF NOT EXISTS idx_product_ingredients_product
      ON product_ingredients(product_id);

    CREATE INDEX IF NOT EXISTS idx_product_ingredients_ingredient
      ON product_ingredients(ingredient_id);

    -- Trazabilidad de reparto equitativo de propinas por turno (evita doble reparto)
    CREATE TABLE IF NOT EXISTS shift_tip_distributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_id INTEGER NOT NULL UNIQUE REFERENCES cashier_shifts(id) ON DELETE CASCADE,
      total_tips_cop INTEGER NOT NULL CHECK (total_tips_cop > 0),
      workers_count INTEGER NOT NULL CHECK (workers_count >= 1),
      share_per_worker_cop INTEGER NOT NULL CHECK (share_per_worker_cop > 0),
      distributed_total_cop INTEGER NOT NULL CHECK (distributed_total_cop > 0),
      remainder_cop INTEGER NOT NULL DEFAULT 0 CHECK (remainder_cop >= 0),
      source_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (
        source_method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA')
      ),
      payment_channel TEXT,
      recipients_snapshot_json TEXT NOT NULL,
      distributed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES order_batches(id) ON DELETE CASCADE,
      session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name_snapshot TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity >= 1),
      unit_price_cop INTEGER NOT NULL CHECK (unit_price_cop >= 0),
      subtotal_cop INTEGER NOT NULL CHECK (subtotal_cop >= 0),
      notes TEXT,
      station TEXT NOT NULL CHECK (station IN ('PIZZERIA', 'COCINA')),
      prep_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        prep_status IN ('PENDING', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED')
      ),
      updated_at TEXT,
      cancelled_at TEXT,
      cancel_reason TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_order_items_session_status
      ON order_items(session_id, prep_status);

    CREATE INDEX IF NOT EXISTS idx_order_items_batch_id
      ON order_items(batch_id);

    CREATE INDEX IF NOT EXISTS idx_order_items_kds_active
      ON order_items(station, prep_status)
      WHERE prep_status IN ('PENDING', 'PREPARING');

    CREATE INDEX IF NOT EXISTS idx_products_category_available
      ON products(category_id, is_available);

    -- Tabla de auditoría inmutable para anulaciones de ítems antes del pago
    CREATE TABLE IF NOT EXISTS item_cancellations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
      order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
      product_name_snapshot TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price_cop INTEGER NOT NULL,
      subtotal_cop INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_item_cancellations_session_id
      ON item_cancellations(session_id);

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL UNIQUE,
      request_key TEXT NOT NULL,
      method TEXT NOT NULL CHECK (
        method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'TRANSFERENCIA')
      ),
      amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
      cash_received_cop INTEGER NOT NULL CHECK (cash_received_cop >= 0),
      change_cop INTEGER NOT NULL CHECK (change_cop >= 0),
      payer_label TEXT,
      payment_channel TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_payments_session_id
      ON payments(session_id);

    CREATE INDEX IF NOT EXISTS idx_payments_request_key
      ON payments(request_key);

    CREATE INDEX IF NOT EXISTS idx_payments_created_at
      ON payments(created_at);

    CREATE TABLE IF NOT EXISTS device_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('MESERO', 'PIZZERIA', 'COCINA', 'CAJERO')),
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_device_tokens_role
      ON device_tokens(role);

    -- Registro de gastos hormiga y salidas menores de caja por jornada operativa
    CREATE TABLE IF NOT EXISTS cash_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
      category TEXT NOT NULL DEFAULT 'GASTO_HORMIGA' CHECK (
        category IN ('GASTO_HORMIGA', 'ASEO_INSUMOS', 'TRANSPORTE', 'OTROS')
      ),
      description TEXT NOT NULL,
      amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
      source_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (
        source_method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA')
      ),
      payment_channel TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cash_expenses_shift_id
      ON cash_expenses(shift_id);

    CREATE INDEX IF NOT EXISTS idx_cash_expenses_created_at
      ON cash_expenses(created_at);

    -- Registro de pagos diarios a trabajadores por jornada operativa
    CREATE TABLE IF NOT EXISTS worker_payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
      worker_name TEXT NOT NULL,
      role_label TEXT,
      amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
      source_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (
        source_method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA')
      ),
      payment_channel TEXT,
      entry_time TEXT,
      exit_time TEXT,
      worked_hours REAL CHECK (worked_hours IS NULL OR worked_hours > 0),
      hourly_rate_cop INTEGER CHECK (hourly_rate_cop IS NULL OR hourly_rate_cop >= 0),
      notes TEXT,
      tip_amount_cop INTEGER NOT NULL DEFAULT 0 CHECK (tip_amount_cop >= 0),
      tip_distribution_id INTEGER REFERENCES shift_tip_distributions(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_worker_payouts_shift_id
      ON worker_payouts(shift_id);

    CREATE INDEX IF NOT EXISTS idx_worker_payouts_created_at
      ON worker_payouts(created_at);

    -- Cuentas de Gerencia y Administración con correo y contraseña (preparado para futura migración a PostgreSQL/Supabase)
    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager')),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_admin_users_email
      ON admin_users(email);

    -- Sesiones autenticadas de Admin y Gerente (Bearer token hasheado)
    CREATE TABLE IF NOT EXISTS manager_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      device_info TEXT,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_manager_sessions_token_hash
      ON manager_sessions(token_hash);

    CREATE INDEX IF NOT EXISTS idx_manager_sessions_user_id
      ON manager_sessions(user_id);

    -- PIN único y exclusivo por sección operativa cifrado con AES-256-GCM en backend
    CREATE TABLE IF NOT EXISTS section_pins (
      section_role TEXT PRIMARY KEY CHECK (section_role IN ('MESERO', 'PIZZERIA', 'COCINA', 'CAJERO')),
      pin_hash TEXT NOT NULL,
      pin_ciphertext TEXT NOT NULL,
      pin_iv TEXT NOT NULL,
      pin_auth_tag TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL
    );

    -- Registro y control remoto de sesiones activas por sección operativa
    CREATE TABLE IF NOT EXISTS session_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section_role TEXT NOT NULL CHECK (section_role IN ('MESERO', 'PIZZERIA', 'COCINA', 'CAJERO')),
      entered_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      closed_at TEXT,
      closed_by TEXT,
      device_info TEXT NOT NULL,
      session_token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed'))
    );

    CREATE INDEX IF NOT EXISTS idx_session_logs_status_role
      ON session_logs(status, section_role);

    CREATE INDEX IF NOT EXISTS idx_session_logs_token_hash
      ON session_logs(session_token_hash);

    CREATE INDEX IF NOT EXISTS idx_session_logs_entered_at
      ON session_logs(entered_at DESC);

    -- Auditoría de envíos de reportes Excel a Google Drive
    CREATE TABLE IF NOT EXISTS drive_sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period TEXT NOT NULL CHECK (period IN ('DAY', 'WEEK', 'MONTH')),
      filename TEXT NOT NULL,
      drive_file_id TEXT,
      drive_web_view_link TEXT,
      triggered_by TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'SKIPPED_UNCONFIGURED')),
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_drive_sync_logs_created_at
      ON drive_sync_logs(created_at DESC);

    -- Control de intentos fallidos de acceso persistido en BD (sin depender de RAM de un solo proceso)
    CREATE TABLE IF NOT EXISTS auth_rate_limits (
      scope_key TEXT PRIMARY KEY,
      failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
      locked_until_ms INTEGER NOT NULL DEFAULT 0 CHECK (locked_until_ms >= 0),
      updated_at TEXT NOT NULL
    );

    -- Cola liviana de eventos operativos en tiempo real (nueva comanda, ítem listo y timbre manual KDS)
    CREATE TABLE IF NOT EXISTS pos_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL CHECK (
        event_type IN ('NEW_ORDER_BATCH', 'ORDER_ITEM_READY', 'STATION_BELL')
      ),
      target_role TEXT NOT NULL CHECK (
        target_role IN ('MESERO', 'PIZZERIA', 'COCINA', 'CAJERO')
      ),
      station TEXT CHECK (station IS NULL OR station IN ('PIZZERIA', 'COCINA')),
      table_number INTEGER,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pos_events_role_id
      ON pos_events(target_role, id);
  `);

  // Migraciones idempotentes para bases existentes en disco
  const orderItemColumns = db.pragma('table_info(order_items)') as Array<{ name: string }>;
  if (!orderItemColumns.some((col) => col.name === 'updated_at')) {
    db.exec(`ALTER TABLE order_items ADD COLUMN updated_at TEXT`);
  }

  const productColumns = db.pragma('table_info(products)') as Array<{ name: string }>;
  if (!productColumns.some((col) => col.name === 'requires_kds')) {
    db.exec(`ALTER TABLE products ADD COLUMN requires_kds INTEGER NOT NULL DEFAULT 1`);
  }

  const sessionColumns = db.pragma('table_info(table_sessions)') as Array<{ name: string }>;
  if (!sessionColumns.some((col) => col.name === 'service_tip_cop')) {
    db.exec(
      `ALTER TABLE table_sessions ADD COLUMN service_tip_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!sessionColumns.some((col) => col.name === 'shift_id')) {
    db.exec(`ALTER TABLE table_sessions ADD COLUMN shift_id INTEGER`);
  }
  if (!sessionColumns.some((col) => col.name === 'ticket_number')) {
    db.exec(`ALTER TABLE table_sessions ADD COLUMN ticket_number INTEGER`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_table_sessions_shift_id ON table_sessions(shift_id);
     CREATE UNIQUE INDEX IF NOT EXISTS idx_table_sessions_ticket_number
       ON table_sessions(ticket_number)
       WHERE ticket_number IS NOT NULL;`
  );

  // Backfill atómico de consecutivo interno (0001 en adelante) para cuentas PAID legadas sin ticket_number
  const unnumberedPaid = db
    .prepare<[], { id: number }>(
      `SELECT id
       FROM table_sessions
       WHERE status = 'PAID' AND ticket_number IS NULL
       ORDER BY COALESCE(closed_at, opened_at) ASC, id ASC`
    )
    .all();

  if (unnumberedPaid.length > 0) {
    const backfillTx = db.transaction(() => {
      const maxRow = db
        .prepare<[], { max_ticket: number }>(
          `SELECT COALESCE(MAX(ticket_number), 0) AS max_ticket FROM table_sessions`
        )
        .get();
      let nextNumber = maxRow?.max_ticket ?? 0;
      const updateStmt = db.prepare(`UPDATE table_sessions SET ticket_number = ? WHERE id = ?`);
      for (const row of unnumberedPaid) {
        nextNumber += 1;
        updateStmt.run(nextNumber, row.id);
      }
      db.prepare(
        `UPDATE ticket_sequences
         SET current_value = MAX(current_value, ?)
         WHERE name = 'INTERNAL_TICKET'`
      ).run(nextNumber);
    });
    backfillTx();
  } else {
    db.prepare(
      `UPDATE ticket_sequences
       SET current_value = MAX(
         current_value,
         COALESCE((SELECT MAX(ticket_number) FROM table_sessions), 0)
       )
       WHERE name = 'INTERNAL_TICKET'`
    ).run();
  }

  const shiftColumns = db.pragma('table_info(cashier_shifts)') as Array<{ name: string }>;
  const hasShiftCol = (colName: string): boolean =>
    shiftColumns.some((col) => col.name === colName);

  if (!hasShiftCol('opening_bills_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN opening_bills_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('opening_coins_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN opening_coins_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('inherited_opening_base_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN inherited_opening_base_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('opening_base_confirmed')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN opening_base_confirmed INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('opening_variance_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN opening_variance_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('opening_variance_note')) {
    db.exec(`ALTER TABLE cashier_shifts ADD COLUMN opening_variance_note TEXT`);
  }
  if (!hasShiftCol('closing_base_bills_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN closing_base_bills_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('closing_base_coins_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN closing_base_coins_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('closing_base_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN closing_base_cop INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!hasShiftCol('counted_cash_cop')) {
    db.exec(`ALTER TABLE cashier_shifts ADD COLUMN counted_cash_cop INTEGER`);
  }
  if (!hasShiftCol('closing_variance_cop')) {
    db.exec(`ALTER TABLE cashier_shifts ADD COLUMN closing_variance_cop INTEGER`);
  }
  if (!hasShiftCol('external_cash_replenishment_cop')) {
    db.exec(
      `ALTER TABLE cashier_shifts ADD COLUMN external_cash_replenishment_cop INTEGER NOT NULL DEFAULT 0`
    );
  }

  const paymentColumns = db.pragma('table_info(payments)') as Array<{ name: string }>;
  if (!paymentColumns.some((col) => col.name === 'payer_label')) {
    db.exec(`ALTER TABLE payments ADD COLUMN payer_label TEXT`);
  }
  if (!paymentColumns.some((col) => col.name === 'payment_channel')) {
    db.exec(`ALTER TABLE payments ADD COLUMN payment_channel TEXT`);
  }

  const expenseColumns = db.pragma('table_info(cash_expenses)') as Array<{ name: string }>;
  if (!expenseColumns.some((col) => col.name === 'payment_channel')) {
    db.exec(`ALTER TABLE cash_expenses ADD COLUMN payment_channel TEXT`);
  }

  const payoutColumns = db.pragma('table_info(worker_payouts)') as Array<{ name: string }>;
  const hasPayoutCol = (colName: string): boolean =>
    payoutColumns.some((col) => col.name === colName);

  if (!hasPayoutCol('payment_channel')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN payment_channel TEXT`);
  }
  if (!hasPayoutCol('entry_time')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN entry_time TEXT`);
  }
  if (!hasPayoutCol('exit_time')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN exit_time TEXT`);
  }
  if (!hasPayoutCol('worked_hours')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN worked_hours REAL`);
  }
  if (!hasPayoutCol('hourly_rate_cop')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN hourly_rate_cop INTEGER`);
  }
  if (!hasPayoutCol('tip_amount_cop')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN tip_amount_cop INTEGER NOT NULL DEFAULT 0`);
  }
  if (!hasPayoutCol('tip_distribution_id')) {
    db.exec(`ALTER TABLE worker_payouts ADD COLUMN tip_distribution_id INTEGER`);
  }

  // Migración idempotente de order_batches para consecutivo FIFO por turno
  const batchColumns = db.pragma('table_info(order_batches)') as Array<{ name: string }>;
  const hasBatchCol = (colName: string): boolean =>
    batchColumns.some((col) => col.name === colName);

  if (!hasBatchCol('shift_id')) {
    db.exec(`ALTER TABLE order_batches ADD COLUMN shift_id INTEGER`);
  }
  if (!hasBatchCol('shift_order_number')) {
    db.exec(`ALTER TABLE order_batches ADD COLUMN shift_order_number INTEGER`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_order_batches_shift_order ON order_batches(shift_id, shift_order_number);`
  );

  // Backfill idempotente de shift_order_number (1, 2, 3...) por turno ordenando por llegada real
  const unnumberedBatches = db
    .prepare<[], { id: number; shift_id: number | null }>(
      `SELECT ob.id, COALESCE(ob.shift_id, ts.shift_id) AS shift_id
       FROM order_batches ob
       INNER JOIN table_sessions ts ON ts.id = ob.session_id
       WHERE ob.shift_order_number IS NULL
       ORDER BY ob.created_at ASC, ob.id ASC`
    )
    .all();

  if (unnumberedBatches.length > 0) {
    const backfillBatchesTx = db.transaction(() => {
      const nextByShift = new Map<number, number>();
      const existingMaxRows = db
        .prepare<[], { shift_key: number; max_num: number }>(
          `SELECT COALESCE(shift_id, 0) AS shift_key, COALESCE(MAX(shift_order_number), 0) AS max_num
           FROM order_batches
           WHERE shift_order_number IS NOT NULL
           GROUP BY COALESCE(shift_id, 0)`
        )
        .all();
      for (const r of existingMaxRows) {
        nextByShift.set(r.shift_key, r.max_num);
      }

      const updateBatchStmt = db.prepare(
        `UPDATE order_batches SET shift_id = ?, shift_order_number = ? WHERE id = ?`
      );
      for (const row of unnumberedBatches) {
        const key = row.shift_id ?? 0;
        const nextNum = (nextByShift.get(key) ?? 0) + 1;
        nextByShift.set(key, nextNum);
        updateBatchStmt.run(row.shift_id, nextNum, row.id);
      }
    });
    backfillBatchesTx();
  }

  // Migración idempotente de CHECK constraints para soportar PAGO_DIGITAL en bases existentes en disco
  const getTableSql = (tableName: string): string =>
    db
      .prepare<[string], { sql: string | null }>(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`
      )
      .get(tableName)?.sql ?? '';

  if (!getTableSql('payments').includes('PAGO_DIGITAL')) {
    db.pragma('foreign_keys = OFF');
    const migratePaymentsTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE payments_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
          idempotency_key TEXT NOT NULL UNIQUE,
          request_key TEXT NOT NULL,
          method TEXT NOT NULL CHECK (
            method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'TRANSFERENCIA')
          ),
          amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
          cash_received_cop INTEGER NOT NULL CHECK (cash_received_cop >= 0),
          change_cop INTEGER NOT NULL CHECK (change_cop >= 0),
          payer_label TEXT,
          payment_channel TEXT,
          created_at TEXT NOT NULL
        );

        INSERT INTO payments_new (
          id, session_id, idempotency_key, request_key, method,
          amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
        )
        SELECT
          id, session_id, idempotency_key, request_key, method,
          amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
        FROM payments;

        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;

        CREATE INDEX IF NOT EXISTS idx_payments_session_id ON payments(session_id);
        CREATE INDEX IF NOT EXISTS idx_payments_request_key ON payments(request_key);
        CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at);
      `);
    });
    migratePaymentsTx();
    db.pragma('foreign_keys = ON');
  }

  if (!getTableSql('cash_expenses').includes('PAGO_DIGITAL')) {
    db.pragma('foreign_keys = OFF');
    const migrateExpensesTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE cash_expenses_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
          category TEXT NOT NULL DEFAULT 'GASTO_HORMIGA' CHECK (
            category IN ('GASTO_HORMIGA', 'ASEO_INSUMOS', 'TRANSPORTE', 'OTROS')
          ),
          description TEXT NOT NULL,
          amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
          source_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (
            source_method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA')
          ),
          payment_channel TEXT,
          created_at TEXT NOT NULL
        );

        INSERT INTO cash_expenses_new (
          id, shift_id, category, description, amount_cop, source_method, payment_channel, created_at
        )
        SELECT
          id, shift_id, category, description, amount_cop, source_method, payment_channel, created_at
        FROM cash_expenses;

        DROP TABLE cash_expenses;
        ALTER TABLE cash_expenses_new RENAME TO cash_expenses;

        CREATE INDEX IF NOT EXISTS idx_cash_expenses_shift_id ON cash_expenses(shift_id);
        CREATE INDEX IF NOT EXISTS idx_cash_expenses_created_at ON cash_expenses(created_at);
      `);
    });
    migrateExpensesTx();
    db.pragma('foreign_keys = ON');
  }

  if (!getTableSql('worker_payouts').includes('PAGO_DIGITAL')) {
    db.pragma('foreign_keys = OFF');
    const migratePayoutsTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE worker_payouts_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
          worker_name TEXT NOT NULL,
          role_label TEXT,
          amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
          source_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (
            source_method IN ('EFECTIVO', 'PAGO_DIGITAL', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA')
          ),
          payment_channel TEXT,
          entry_time TEXT,
          exit_time TEXT,
          worked_hours REAL CHECK (worked_hours IS NULL OR worked_hours > 0),
          hourly_rate_cop INTEGER CHECK (hourly_rate_cop IS NULL OR hourly_rate_cop >= 0),
          notes TEXT,
          tip_amount_cop INTEGER NOT NULL DEFAULT 0 CHECK (tip_amount_cop >= 0),
          tip_distribution_id INTEGER REFERENCES shift_tip_distributions(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );

        INSERT INTO worker_payouts_new (
          id, shift_id, worker_name, role_label, amount_cop, source_method,
          payment_channel, entry_time, exit_time, worked_hours, hourly_rate_cop, notes,
          tip_amount_cop, tip_distribution_id, created_at
        )
        SELECT
          id, shift_id, worker_name, role_label, amount_cop, source_method,
          payment_channel, entry_time, exit_time, worked_hours, hourly_rate_cop, notes,
          COALESCE(tip_amount_cop, 0), tip_distribution_id, created_at
        FROM worker_payouts;

        DROP TABLE worker_payouts;
        ALTER TABLE worker_payouts_new RENAME TO worker_payouts;

        CREATE INDEX IF NOT EXISTS idx_worker_payouts_shift_id ON worker_payouts(shift_id);
        CREATE INDEX IF NOT EXISTS idx_worker_payouts_created_at ON worker_payouts(created_at);
      `);
    });
    migratePayoutsTx();
    db.pragma('foreign_keys = ON');
  }

  // Migración segura para bases existentes que tenían CHECK (table_number <= 13)
  const sessionsTableSql = db
    .prepare<[], { sql: string | null }>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'table_sessions'`
    )
    .get()?.sql;

  if (sessionsTableSql && sessionsTableSql.includes('table_number <= 13')) {
    db.pragma('foreign_keys = OFF');
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE table_sessions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          table_number INTEGER NOT NULL CHECK (table_number >= 0 AND table_number <= 99),
          status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PAID', 'CANCELLED')),
          has_cross_station INTEGER NOT NULL DEFAULT 0 CHECK (has_cross_station IN (0, 1)),
          opened_at TEXT NOT NULL,
          closed_at TEXT,
          total_cop INTEGER NOT NULL DEFAULT 0 CHECK (total_cop >= 0),
          service_tip_cop INTEGER NOT NULL DEFAULT 0 CHECK (service_tip_cop >= 0),
          shift_id INTEGER REFERENCES cashier_shifts(id) ON DELETE SET NULL,
          ticket_number INTEGER
        );

        INSERT INTO table_sessions_new (
          id, table_number, status, has_cross_station, opened_at, closed_at,
          total_cop, service_tip_cop, shift_id, ticket_number
        )
        SELECT
          id, table_number, status, has_cross_station, opened_at, closed_at,
          total_cop, COALESCE(service_tip_cop, 0), shift_id, ticket_number
        FROM table_sessions;

        DROP TABLE table_sessions;
        ALTER TABLE table_sessions_new RENAME TO table_sessions;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_table_sessions_unique_open
          ON table_sessions(table_number)
          WHERE status = 'OPEN';
        CREATE INDEX IF NOT EXISTS idx_table_sessions_status_opened
          ON table_sessions(status, opened_at);
        CREATE INDEX IF NOT EXISTS idx_table_sessions_closed_at
          ON table_sessions(status, closed_at);
        CREATE INDEX IF NOT EXISTS idx_table_sessions_shift_id
          ON table_sessions(shift_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_table_sessions_ticket_number
          ON table_sessions(ticket_number)
          WHERE ticket_number IS NOT NULL;
      `);
    });
    migrateTx();
    db.pragma('foreign_keys = ON');
  }
}

export function getDb(): SqliteDatabase {
  if (!activeDb) {
    activeDb = createDatabase();
  }
  return activeDb;
}

export function setDb(db: SqliteDatabase): void {
  if (activeDb && activeDb !== db && activeDb.open) {
    activeDb.close();
  }
  activeDb = db;
}

export function closeDb(): void {
  if (activeDb && activeDb.open) {
    activeDb.close();
  }
  activeDb = null;
}

export function isPosDatabase(candidate: unknown): candidate is PosDatabase {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'dialect' in candidate &&
    'transaction' in candidate &&
    'ping' in candidate
  );
}

export function wrapSqliteAsPosDb(sqliteDb: SqliteDatabase): SqliteAdapter {
  let adapter = sqliteAdapterCache.get(sqliteDb);
  if (!adapter) {
    adapter = new SqliteAdapter(sqliteDb);
    sqliteAdapterCache.set(sqliteDb, adapter);
  }
  return adapter;
}

/**
 * Devuelve la instancia activa de base de datos desacoplada:
 * - Si existe `DATABASE_URL` (PostgreSQL / Supabase), usa `PostgresAdapter` con pool SSL.
 * - Si no existe `DATABASE_URL`, usa `SqliteAdapter` local (`factura-pyme.db`) como fallback.
 */
export function getPosDb(): PosDatabase {
  if (activePosDb) {
    return activePosDb;
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && databaseUrl.length > 0) {
    activePosDb = new PostgresAdapter(databaseUrl);
    return activePosDb;
  }

  activePosDb = wrapSqliteAsPosDb(getDb());
  return activePosDb;
}

export function setPosDb(db: PosDatabase | null): void {
  activePosDb = db;
}

export function resolvePosDb(customDb?: DatabaseInput): PosDatabase {
  if (!customDb) {
    return getPosDb();
  }
  if (isPosDatabase(customDb)) {
    return customDb;
  }
  return wrapSqliteAsPosDb(customDb);
}

export async function closePosDb(): Promise<void> {
  if (activePosDb) {
    await activePosDb.close();
    activePosDb = null;
  }
  closeDb();
}
