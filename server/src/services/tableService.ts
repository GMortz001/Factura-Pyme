import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import { AppError, type OrderItemRow, type SessionStatus, type TableSessionRow } from '../types';
import { resolveBogotaDayBounds } from './paymentService';

export interface LiveTableStatusDto {
  table_number: number;
  label: string;
  status: 'FREE' | 'OCCUPIED';
  session_id: number | null;
  opened_at: string | null;
  elapsed_minutes: number;
  total_cop: number;
  paid_cop: number;
  remaining_cop: number;
  has_cross_station: boolean;
  pending_items_count: number;
  ready_items_count: number;
}

interface OpenSessionAggregateRow {
  session_id: number;
  table_number: number;
  opened_at: string;
  total_cop: number;
  has_cross_station: number;
  pending_items_count: number;
  ready_items_count: number;
  paid_cop: number;
}

const BASE_TABLE_NUMBERS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

interface ExtraTableRow {
  table_number: number;
  label: string;
  created_at: string;
}

export function normalizeExtraTableLabel(
  tableNumber: number,
  rawLabel?: string | null
): string {
  if (tableNumber === 0) return 'Para Llevar';
  const trimmed = typeof rawLabel === 'string' ? rawLabel.trim() : '';
  if (tableNumber < 14) {
    return trimmed || `Mesa ${tableNumber}`;
  }
  const baseLabel = `Mesa ${tableNumber}+`;
  if (trimmed.length === 0 || trimmed === `Mesa ${tableNumber}` || trimmed === baseLabel) {
    return baseLabel;
  }
  if (trimmed.startsWith(`${baseLabel} · `)) {
    return trimmed;
  }
  const legacyPrefix = `Mesa ${tableNumber} · `;
  if (trimmed.startsWith(legacyPrefix)) {
    return `${baseLabel} · ${trimmed.slice(legacyPrefix.length)}`;
  }
  return trimmed;
}

export async function getExtraTablesMap(db: DbExecutor): Promise<Map<number, string>> {
  const rows = await db.all<ExtraTableRow>(
    `SELECT table_number, label, created_at FROM extra_tables ORDER BY table_number ASC`
  );
  const map = new Map<number, string>();
  for (const r of rows) {
    map.set(r.table_number, normalizeExtraTableLabel(r.table_number, r.label));
  }
  return map;
}

export async function isValidConfiguredTableNumber(
  db: DbExecutor,
  tableNumber: number
): Promise<boolean> {
  if (!Number.isInteger(tableNumber) || tableNumber < 0 || tableNumber > 99) {
    return false;
  }
  if (tableNumber <= 13) return true;
  const exists = await db.get<{ table_number: number }>(
    `SELECT table_number FROM extra_tables WHERE table_number = ?`,
    [tableNumber]
  );
  return Boolean(exists);
}

export function formatTableLabel(
  tableNumber: number,
  customLabels?: ReadonlyMap<number, string>
): string {
  if (tableNumber === 0) return 'Para Llevar';
  const custom = customLabels?.get(tableNumber);
  if (custom) return custom;
  return tableNumber >= 14 ? `Mesa ${tableNumber}+` : `Mesa ${tableNumber}`;
}

export function computeElapsedMinutes(openedAtIso: string, nowMs: number = Date.now()): number {
  const openedMs = Date.parse(openedAtIso);
  if (Number.isNaN(openedMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - openedMs) / 60000));
}

export async function getLiveTablesStatus(
  db: DbExecutor
): Promise<{ tables: LiveTableStatusDto[] }> {
  const openRows = await db.all<OpenSessionAggregateRow>(
    `SELECT
       ts.id AS session_id,
       ts.table_number,
       ts.opened_at,
       ts.total_cop,
       ts.has_cross_station,
       COALESCE(
         (
           SELECT SUM(oi.quantity)
           FROM order_items oi
           WHERE oi.session_id = ts.id
             AND oi.prep_status IN ('PENDING', 'PREPARING')
         ),
         0
       ) AS pending_items_count,
       COALESCE(
         (
           SELECT SUM(oi.quantity)
           FROM order_items oi
           WHERE oi.session_id = ts.id
             AND oi.prep_status = 'READY'
         ),
         0
       ) AS ready_items_count,
       COALESCE(
         (
           SELECT SUM(p.amount_cop)
           FROM payments p
           WHERE p.session_id = ts.id
         ),
         0
       ) AS paid_cop
     FROM table_sessions ts
     WHERE ts.status = 'OPEN'`
  );

  const byTable = new Map<number, OpenSessionAggregateRow>();
  for (const row of openRows) {
    byTable.set(row.table_number, row);
  }

  const nowMs = Date.now();
  const extraLabels = await getExtraTablesMap(db);
  const allTableNumbers = [
    ...BASE_TABLE_NUMBERS,
    ...Array.from(extraLabels.keys()),
    0,
  ];

  const tables: LiveTableStatusDto[] = allTableNumbers.map((tableNumber) => {
    const active = byTable.get(tableNumber);
    if (!active) {
      return {
        table_number: tableNumber,
        label: formatTableLabel(tableNumber, extraLabels),
        status: 'FREE',
        session_id: null,
        opened_at: null,
        elapsed_minutes: 0,
        total_cop: 0,
        paid_cop: 0,
        remaining_cop: 0,
        has_cross_station: false,
        pending_items_count: 0,
        ready_items_count: 0,
      };
    }

    return {
      table_number: tableNumber,
      label: formatTableLabel(tableNumber, extraLabels),
      status: 'OCCUPIED',
      session_id: active.session_id,
      opened_at: active.opened_at,
      elapsed_minutes: computeElapsedMinutes(active.opened_at, nowMs),
      total_cop: active.total_cop,
      paid_cop: active.paid_cop,
      remaining_cop: Math.max(0, active.total_cop - active.paid_cop),
      has_cross_station: active.has_cross_station === 1,
      pending_items_count: active.pending_items_count,
      ready_items_count: active.ready_items_count,
    };
  });

  return { tables };
}

export async function addExtraTable(
  db: PosDatabase,
  labelInput?: unknown
): Promise<LiveTableStatusDto> {
  if (labelInput !== undefined && labelInput !== null && typeof labelInput !== 'string') {
    throw new AppError(400, 'INVALID_TABLE_LABEL', 'La etiqueta de la mesa extra debe ser texto.');
  }

  const cleanTag =
    typeof labelInput === 'string' && labelInput.trim().length > 0
      ? labelInput.trim().slice(0, 32)
      : null;

  return db.transaction(async (tx): Promise<LiveTableStatusDto> => {
    const existingRows = await tx.all<{ table_number: number }>(
      `SELECT table_number FROM extra_tables ORDER BY table_number ASC`
    );
    const used = new Set(existingRows.map((r) => r.table_number));

    let nextNumber = 14;
    while (used.has(nextNumber) && nextNumber <= 99) {
      nextNumber += 1;
    }

    if (nextNumber > 99) {
      throw new AppError(
        409,
        'MAX_EXTRA_TABLES_REACHED',
        'Se alcanzó el límite máximo de mesas extra (hasta Mesa 99).'
      );
    }

    const finalLabel = cleanTag ? `Mesa ${nextNumber}+ · ${cleanTag}` : `Mesa ${nextNumber}+`;
    const nowIso = new Date().toISOString();

    await tx.run(
      `INSERT INTO extra_tables (table_number, label, created_at)
       VALUES (?, ?, ?)`,
      [nextNumber, finalLabel, nowIso]
    );

    return {
      table_number: nextNumber,
      label: finalLabel,
      status: 'FREE',
      session_id: null,
      opened_at: null,
      elapsed_minutes: 0,
      total_cop: 0,
      paid_cop: 0,
      remaining_cop: 0,
      has_cross_station: false,
      pending_items_count: 0,
      ready_items_count: 0,
    };
  });
}

export async function removeExtraTable(
  db: PosDatabase,
  tableNumber: number
): Promise<{ removed_table_number: number }> {
  if (!Number.isInteger(tableNumber) || tableNumber < 14 || tableNumber > 99) {
    throw new AppError(
      400,
      'INVALID_EXTRA_TABLE_NUMBER',
      'Solo se pueden eliminar mesas extra (Mesa 14 en adelante).'
    );
  }

  return db.transaction(async (tx): Promise<{ removed_table_number: number }> => {
    const exists = await tx.get<{ table_number: number }>(
      `SELECT table_number FROM extra_tables WHERE table_number = ?`,
      [tableNumber]
    );

    if (!exists) {
      throw new AppError(404, 'EXTRA_TABLE_NOT_FOUND', `La Mesa ${tableNumber} no existe.`);
    }

    const openSession = await tx.get<{ id: number }>(
      `SELECT id FROM table_sessions WHERE table_number = ? AND status = 'OPEN'`,
      [tableNumber]
    );

    if (openSession) {
      throw new AppError(
        409,
        'TABLE_OCCUPIED',
        'No se puede eliminar una mesa extra mientras tenga una cuenta abierta.'
      );
    }

    await tx.run(`DELETE FROM extra_tables WHERE table_number = ?`, [tableNumber]);
    return { removed_table_number: tableNumber };
  });
}

export interface WaiterSessionHistoryItemDto extends OrderItemRow {
  batch_number: number;
}

export interface WaiterAttendedSessionDto {
  session_id: number;
  table_number: number;
  table_label: string;
  status: SessionStatus;
  opened_at: string;
  closed_at: string | null;
  total_cop: number;
  rounds_count: number;
  items_count: number;
  items: WaiterSessionHistoryItemDto[];
}

export interface WaiterDailyHistoryDto {
  date: string;
  timezone: 'America/Bogota';
  total_sessions_count: number;
  sessions: WaiterAttendedSessionDto[];
}

export async function getWaiterAttendedHistory(
  db: DbExecutor,
  dateQuery?: string
): Promise<WaiterDailyHistoryDto> {
  const { targetDate, startUtcIso, endUtcIso } = resolveBogotaDayBounds(dateQuery);

  const sessionRows = await db.all<TableSessionRow>(
    `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
     FROM table_sessions
     WHERE status IN ('OPEN', 'PAID')
       AND (
         (opened_at >= ? AND opened_at < ?)
         OR (closed_at IS NOT NULL AND closed_at >= ? AND closed_at < ?)
       )
     ORDER BY opened_at DESC, id DESC`,
    [startUtcIso, endUtcIso, startUtcIso, endUtcIso]
  );

  const extraLabels = await getExtraTablesMap(db);
  const sessions: WaiterAttendedSessionDto[] = [];

  for (const s of sessionRows) {
    const items = await db.all<WaiterSessionHistoryItemDto>(
      `SELECT
         oi.id,
         oi.batch_id,
         ob.batch_number,
         oi.session_id,
         oi.product_id,
         oi.product_name_snapshot,
         oi.quantity,
         oi.unit_price_cop,
         oi.subtotal_cop,
         oi.notes,
         oi.station,
         oi.prep_status,
         oi.updated_at,
         oi.cancelled_at,
         oi.cancel_reason
       FROM order_items oi
       INNER JOIN order_batches ob ON ob.id = oi.batch_id
       WHERE oi.session_id = ?
       ORDER BY ob.batch_number ASC, oi.id ASC`,
      [s.id]
    );
    const activeItemsUnits = items
      .filter((i) => i.prep_status !== 'CANCELLED')
      .reduce((acc, i) => acc + i.quantity, 0);
    const distinctBatches = new Set(items.map((i) => i.batch_id));

    sessions.push({
      session_id: s.id,
      table_number: s.table_number,
      table_label: formatTableLabel(s.table_number, extraLabels),
      status: s.status,
      opened_at: s.opened_at,
      closed_at: s.closed_at,
      total_cop: s.total_cop,
      rounds_count: distinctBatches.size,
      items_count: activeItemsUnits,
      items,
    });
  }

  return {
    date: targetDate,
    timezone: 'America/Bogota',
    total_sessions_count: sessions.length,
    sessions,
  };
}

export interface TransferTableResultDto {
  session: {
    id: number;
    table_number: number;
    table_label: string;
    status: SessionStatus;
    opened_at: string;
    total_cop: number;
    has_cross_station: boolean;
  };
  from_table_number: number;
  to_table_number: number;
  to_table_label: string;
}

export async function transferTableSession(
  db: PosDatabase,
  sessionId: number,
  targetTableInput: unknown
): Promise<TransferTableResultDto> {
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new AppError(400, 'INVALID_SESSION_ID', 'ID de sesión inválido.');
  }

  if (
    typeof targetTableInput !== 'number' ||
    !(await isValidConfiguredTableNumber(db, targetTableInput))
  ) {
    throw new AppError(
      400,
      'INVALID_TARGET_TABLE',
      'La mesa destino no existe o no está habilitada.'
    );
  }

  const targetTableNumber = targetTableInput;

  return db.transaction(async (tx): Promise<TransferTableResultDto> => {
    const session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
       FROM table_sessions
       WHERE id = ?`,
      [sessionId]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión solicitada no existe.');
    }

    if (session.status !== 'OPEN') {
      throw new AppError(
        409,
        'SESSION_NOT_OPEN',
        'Solo se pueden trasladar cuentas que estén abiertas.'
      );
    }

    if (session.table_number === targetTableNumber) {
      throw new AppError(
        400,
        'SAME_TABLE_TRANSFER',
        'La cuenta ya se encuentra en esa misma mesa.'
      );
    }

    const occupiedTarget = await tx.get<{ id: number }>(
      `SELECT id FROM table_sessions WHERE table_number = ? AND status = 'OPEN'`,
      [targetTableNumber]
    );

    if (occupiedTarget) {
      throw new AppError(
        409,
        'TARGET_TABLE_OCCUPIED',
        `${formatTableLabel(targetTableNumber)} ya tiene una cuenta abierta.`
      );
    }

    await tx.run(`UPDATE table_sessions SET table_number = ? WHERE id = ?`, [
      targetTableNumber,
      session.id,
    ]);

    const extraLabels = await getExtraTablesMap(tx);
    const toLabel = formatTableLabel(targetTableNumber, extraLabels);
    return {
      session: {
        id: session.id,
        table_number: targetTableNumber,
        table_label: toLabel,
        status: session.status,
        opened_at: session.opened_at,
        total_cop: session.total_cop,
        has_cross_station: session.has_cross_station === 1,
      },
      from_table_number: session.table_number,
      to_table_number: targetTableNumber,
      to_table_label: toLabel,
    };
  });
}
