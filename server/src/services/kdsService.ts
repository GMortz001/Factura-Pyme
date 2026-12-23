import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  STATIONS,
  UPDATABLE_KDS_STATUSES,
  type OrderItemRow,
  type Station,
  type TableSessionRow,
  type UpdatableKdsStatus,
} from '../types';
import { resolveMissingIngredientsForOrderItem } from './menuService';
import { notifyItemReady } from './notificationService';
import { recalculateSessionState } from './orderService';
import { resolveBogotaDayBounds } from './paymentService';
import { computeElapsedMinutes, formatTableLabel, getExtraTablesMap } from './tableService';

export interface KdsItemDto {
  id: number;
  batch_id: number;
  batch_number: number;
  shift_order_number: number;
  session_id: number;
  table_number: number;
  table_label: string;
  opened_at: string;
  elapsed_minutes: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'PENDING' | 'PREPARING';
  has_cross_station: boolean;
  cross_station_alert: string | null;
  missing_ingredients: string[];
}

export interface KdsCounterpartItemDto {
  id: number;
  product_name_snapshot: string;
  quantity: number;
  prep_status: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED';
}

export interface KdsCounterpartStatusDto {
  station: Station;
  status: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED';
  pending_count: number;
  preparing_count: number;
  ready_count: number;
  delivered_count: number;
  total_units: number;
  summary_label: string;
  items: KdsCounterpartItemDto[];
  items_summary: string;
}

export interface KdsBatchCardDto {
  batch_id: number;
  batch_number: number;
  shift_order_number: number;
  batch_created_at: string;
  session_id: number;
  table_number: number;
  table_label: string;
  opened_at: string;
  elapsed_minutes: number;
  has_cross_station: boolean;
  cross_station_alert: string | null;
  counterpart_status: KdsCounterpartStatusDto | null;
  items: KdsItemDto[];
}

export interface KdsStationResponseDto {
  station: Station;
  batches: KdsBatchCardDto[];
  items: KdsItemDto[];
}

interface KdsJoinedRow {
  item_id: number;
  batch_id: number;
  batch_number: number;
  shift_order_number: number;
  batch_created_at: string;
  batch_has_cross_station: number;
  session_id: number;
  table_number: number;
  opened_at: string;
  session_has_cross_station: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'PENDING' | 'PREPARING';
}

interface CounterpartItemJoinedRow {
  id: number;
  session_id: number;
  product_name_snapshot: string;
  quantity: number;
  prep_status: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED';
}

export function buildCrossStationAlert(station: Station, hasCrossStation: boolean): string | null {
  if (!hasCrossStation) {
    return null;
  }
  return station === 'PIZZERIA'
    ? '⚠️ VA ACOMPAÑADO DE COCINA'
    : '⚠️ VA ACOMPAÑADO DE PIZZERÍA';
}

export async function getActiveKdsByStation(
  db: DbExecutor,
  stationInput: string
): Promise<KdsStationResponseDto> {
  const normalizedStation = stationInput.trim().toUpperCase();
  if (!(STATIONS as readonly string[]).includes(normalizedStation)) {
    throw new AppError(
      400,
      'INVALID_STATION',
      `Estación inválida "${stationInput}". Estaciones permitidas: ${STATIONS.join(', ')}.`
    );
  }

  const station = normalizedStation as Station;

  const rows = await db.all<KdsJoinedRow>(
    `SELECT
       oi.id AS item_id,
       ob.id AS batch_id,
       ob.batch_number,
       COALESCE(ob.shift_order_number, ob.id) AS shift_order_number,
       ob.created_at AS batch_created_at,
       ob.has_cross_station AS batch_has_cross_station,
       ts.id AS session_id,
       ts.table_number,
       ts.opened_at,
       ts.has_cross_station AS session_has_cross_station,
       oi.product_id,
       oi.product_name_snapshot,
       oi.quantity,
       oi.notes,
       oi.station,
       oi.prep_status
     FROM order_items oi
     INNER JOIN order_batches ob ON ob.id = oi.batch_id
     INNER JOIN table_sessions ts ON ts.id = oi.session_id
     WHERE oi.station = ?
       AND oi.prep_status IN ('PENDING', 'PREPARING')
       AND ts.status = 'OPEN'
     ORDER BY ob.created_at ASC, ob.id ASC, oi.id ASC`,
    [station]
  );

  const nowMs = Date.now();
  const extraLabels = await getExtraTablesMap(db);
  const batchesMap = new Map<number, KdsBatchCardDto>();
  const flatItems: KdsItemDto[] = [];

  const counterpartStation: Station = station === 'PIZZERIA' ? 'COCINA' : 'PIZZERIA';
  const counterpartLabel = counterpartStation === 'COCINA' ? 'Cocina' : 'Pizzería';
  const distinctSessionIds = Array.from(new Set(rows.map((r) => r.session_id)));
  const counterpartBySession = new Map<number, KdsCounterpartStatusDto>();

  if (distinctSessionIds.length > 0) {
    const placeholders = distinctSessionIds.map(() => '?').join(', ');
    const counterpartRows = await db.all<CounterpartItemJoinedRow>(
      `SELECT
         oi.id,
         oi.session_id,
         oi.product_name_snapshot,
         oi.quantity,
         oi.prep_status
       FROM order_items oi
       INNER JOIN products p ON p.id = oi.product_id
       WHERE oi.station = ?
         AND oi.session_id IN (${placeholders})
         AND oi.prep_status != 'CANCELLED'
         AND (p.requires_kds = 1 OR oi.product_name_snapshot LIKE '%Michelada%')
       ORDER BY oi.id ASC`,
      [counterpartStation, ...distinctSessionIds]
    );

    const groupedBySession = new Map<number, CounterpartItemJoinedRow[]>();
    for (const cpRow of counterpartRows) {
      const list = groupedBySession.get(cpRow.session_id);
      if (list) {
        list.push(cpRow);
      } else {
        groupedBySession.set(cpRow.session_id, [cpRow]);
      }
    }

    for (const [sessionId, cpItems] of groupedBySession.entries()) {
      let pendingCount = 0;
      let preparingCount = 0;
      let readyCount = 0;
      let deliveredCount = 0;

      for (const it of cpItems) {
        if (it.prep_status === 'PENDING') pendingCount += it.quantity;
        else if (it.prep_status === 'PREPARING') preparingCount += it.quantity;
        else if (it.prep_status === 'READY') readyCount += it.quantity;
        else if (it.prep_status === 'DELIVERED') deliveredCount += it.quantity;
      }

      const totalUnits = pendingCount + preparingCount + readyCount + deliveredCount;
      if (totalUnits === 0) continue;

      let overallStatus: KdsCounterpartStatusDto['status'];
      if (preparingCount > 0) {
        overallStatus = 'PREPARING';
      } else if (pendingCount > 0) {
        overallStatus = 'PENDING';
      } else if (readyCount > 0) {
        overallStatus = 'READY';
      } else {
        overallStatus = 'DELIVERED';
      }

      const parts: string[] = [];
      if (preparingCount > 0) parts.push(`${preparingCount} preparando`);
      if (pendingCount > 0) parts.push(`${pendingCount} pendiente`);
      if (readyCount > 0) parts.push(`${readyCount} listo`);
      if (deliveredCount > 0) parts.push(`${deliveredCount} entregado`);

      const itemsSummary = cpItems
        .map((it) => `${it.quantity}x ${it.product_name_snapshot}`)
        .join(', ');

      counterpartBySession.set(sessionId, {
        station: counterpartStation,
        status: overallStatus,
        pending_count: pendingCount,
        preparing_count: preparingCount,
        ready_count: readyCount,
        delivered_count: deliveredCount,
        total_units: totalUnits,
        summary_label: `${counterpartLabel}: ${parts.join(' · ')}`,
        items: cpItems.map((it) => ({
          id: it.id,
          product_name_snapshot: it.product_name_snapshot,
          quantity: it.quantity,
          prep_status: it.prep_status,
        })),
        items_summary: itemsSummary,
      });
    }
  }

  for (const row of rows) {
    const hasCross = row.session_has_cross_station === 1 || row.batch_has_cross_station === 1;
    const alert = buildCrossStationAlert(station, hasCross);
    const tableLabel = formatTableLabel(row.table_number, extraLabels);
    const elapsedMinutes = computeElapsedMinutes(row.batch_created_at || row.opened_at, nowMs);
    const missingIngredients = await resolveMissingIngredientsForOrderItem(
      db,
      row.product_id,
      row.product_name_snapshot
    );

    const itemDto: KdsItemDto = {
      id: row.item_id,
      batch_id: row.batch_id,
      batch_number: row.batch_number,
      shift_order_number: row.shift_order_number,
      session_id: row.session_id,
      table_number: row.table_number,
      table_label: tableLabel,
      opened_at: row.opened_at,
      elapsed_minutes: elapsedMinutes,
      product_id: row.product_id,
      product_name_snapshot: row.product_name_snapshot,
      quantity: row.quantity,
      notes: row.notes,
      station: row.station,
      prep_status: row.prep_status,
      has_cross_station: hasCross,
      cross_station_alert: alert,
      missing_ingredients: missingIngredients,
    };

    flatItems.push(itemDto);

    const existingBatch = batchesMap.get(row.batch_id);
    if (existingBatch) {
      existingBatch.items.push(itemDto);
    } else {
      batchesMap.set(row.batch_id, {
        batch_id: row.batch_id,
        batch_number: row.batch_number,
        shift_order_number: row.shift_order_number,
        batch_created_at: row.batch_created_at,
        session_id: row.session_id,
        table_number: row.table_number,
        table_label: tableLabel,
        opened_at: row.opened_at,
        elapsed_minutes: elapsedMinutes,
        has_cross_station: hasCross,
        cross_station_alert: alert,
        counterpart_status: counterpartBySession.get(row.session_id) ?? null,
        items: [itemDto],
      });
    }
  }

  return {
    station,
    batches: Array.from(batchesMap.values()),
    items: flatItems,
  };
}

export interface UpdateKdsItemResultDto {
  item: {
    id: number;
    batch_id: number;
    session_id: number;
    product_id: number;
    product_name_snapshot: string;
    quantity: number;
    notes: string | null;
    station: Station;
    prep_status: OrderItemRow['prep_status'];
  };
  session: {
    id: number;
    table_number: number;
    has_cross_station: boolean;
    total_cop: number;
  };
}

export async function updateKdsItemStatus(
  db: PosDatabase,
  itemId: number,
  statusInput: unknown
): Promise<UpdateKdsItemResultDto> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw new AppError(400, 'INVALID_ITEM_ID', 'El ID del ítem debe ser un entero positivo.');
  }

  if (
    typeof statusInput !== 'string' ||
    !(UPDATABLE_KDS_STATUSES as readonly string[]).includes(statusInput)
  ) {
    throw new AppError(
      400,
      'INVALID_PREP_STATUS',
      `Estado inválido. Estados permitidos: ${UPDATABLE_KDS_STATUSES.join(', ')}.`
    );
  }

  const nextStatus = statusInput as UpdatableKdsStatus;
  let readyNotifyData: {
    tableNumber: number;
    sessionId: number;
    itemId: number;
    productName: string;
    station: Station;
  } | null = null;

  const result = await db.transaction(async (tx): Promise<UpdateKdsItemResultDto> => {
    const existingItem = await tx.get<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE id = ?`,
      [itemId]
    );

    if (!existingItem) {
      throw new AppError(404, 'ORDER_ITEM_NOT_FOUND', 'El ítem solicitado no existe.');
    }

    if (existingItem.prep_status === 'CANCELLED') {
      throw new AppError(
        409,
        'ITEM_CANCELLED',
        'No se puede actualizar el estado de preparación de un ítem anulado.'
      );
    }

    const session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
       FROM table_sessions
       WHERE id = ?`,
      [existingItem.session_id]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'No se encontró la sesión de este ítem.');
    }

    if (session.status === 'CANCELLED') {
      throw new AppError(409, 'SESSION_CANCELLED', 'La sesión asociada está cancelada.');
    }

    const nowIso = new Date().toISOString();
    await tx.run(`UPDATE order_items SET prep_status = ?, updated_at = ? WHERE id = ?`, [
      nextStatus,
      nowIso,
      existingItem.id,
    ]);

    const { totalCop, hasCrossStation } = await recalculateSessionState(tx, session.id);

    if (nextStatus === 'READY' && existingItem.prep_status !== 'READY') {
      readyNotifyData = {
        tableNumber: session.table_number,
        sessionId: session.id,
        itemId: existingItem.id,
        productName: existingItem.product_name_snapshot,
        station: existingItem.station,
      };
    }

    return {
      item: {
        id: existingItem.id,
        batch_id: existingItem.batch_id,
        session_id: existingItem.session_id,
        product_id: existingItem.product_id,
        product_name_snapshot: existingItem.product_name_snapshot,
        quantity: existingItem.quantity,
        notes: existingItem.notes,
        station: existingItem.station,
        prep_status: nextStatus,
      },
      session: {
        id: session.id,
        table_number: session.table_number,
        has_cross_station: hasCrossStation,
        total_cop: totalCop,
      },
    };
  });

  if (readyNotifyData) {
    try {
      await notifyItemReady(db, readyNotifyData);
    } catch (err) {
      console.error('Error enviando notificación de ítem listo:', err);
    }
  }

  return result;
}

export interface KdsHistoryItemDto {
  id: number;
  batch_id: number;
  batch_number: number;
  shift_order_number: number;
  session_id: number;
  table_number: number;
  table_label: string;
  session_status: TableSessionRow['status'];
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'READY' | 'DELIVERED' | 'CANCELLED';
  cancel_reason: string | null;
  ordered_at: string;
  completed_at: string;
}

export interface KdsStationHistoryResponseDto {
  station: Station;
  date: string;
  dispatched_units_count: number;
  cancelled_units_count: number;
  items: KdsHistoryItemDto[];
}

interface KdsHistoryJoinedRow {
  id: number;
  batch_id: number;
  batch_number: number;
  shift_order_number: number;
  batch_created_at: string;
  session_id: number;
  table_number: number;
  session_status: TableSessionRow['status'];
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'READY' | 'DELIVERED' | 'CANCELLED';
  cancel_reason: string | null;
  effective_timestamp: string;
}

export async function getKdsHistoryByStation(
  db: DbExecutor,
  stationInput: string,
  dateQuery?: string
): Promise<KdsStationHistoryResponseDto> {
  const normalizedStation = stationInput.trim().toUpperCase();
  if (!(STATIONS as readonly string[]).includes(normalizedStation)) {
    throw new AppError(
      400,
      'INVALID_STATION',
      `Estación inválida "${stationInput}". Estaciones permitidas: ${STATIONS.join(', ')}.`
    );
  }

  const station = normalizedStation as Station;
  const { targetDate, startUtcIso, endUtcIso } = resolveBogotaDayBounds(dateQuery);

  const rows = await db.all<KdsHistoryJoinedRow>(
    `SELECT
       oi.id,
       ob.id AS batch_id,
       ob.batch_number,
       COALESCE(ob.shift_order_number, ob.id) AS shift_order_number,
       ob.created_at AS batch_created_at,
       ts.id AS session_id,
       ts.table_number,
       ts.status AS session_status,
       oi.product_id,
       oi.product_name_snapshot,
       oi.quantity,
       oi.notes,
       oi.station,
       oi.prep_status,
       oi.cancel_reason,
       COALESCE(oi.updated_at, oi.cancelled_at, ob.created_at) AS effective_timestamp
     FROM order_items oi
     INNER JOIN order_batches ob ON ob.id = oi.batch_id
     INNER JOIN table_sessions ts ON ts.id = oi.session_id
     INNER JOIN products p ON p.id = oi.product_id
     WHERE oi.station = ?
       AND (p.requires_kds = 1 OR oi.product_name_snapshot LIKE '%Michelada%')
       AND oi.prep_status IN ('READY', 'DELIVERED', 'CANCELLED')
       AND COALESCE(oi.updated_at, oi.cancelled_at, ob.created_at) >= ?
       AND COALESCE(oi.updated_at, oi.cancelled_at, ob.created_at) < ?
     ORDER BY effective_timestamp DESC, oi.id DESC`,
    [station, startUtcIso, endUtcIso]
  );

  let dispatchedUnits = 0;
  let cancelledUnits = 0;
  const extraLabels = await getExtraTablesMap(db);

  const items: KdsHistoryItemDto[] = rows.map((row) => {
    if (row.prep_status === 'CANCELLED') {
      cancelledUnits += row.quantity;
    } else {
      dispatchedUnits += row.quantity;
    }

    return {
      id: row.id,
      batch_id: row.batch_id,
      batch_number: row.batch_number,
      shift_order_number: row.shift_order_number,
      session_id: row.session_id,
      table_number: row.table_number,
      table_label: formatTableLabel(row.table_number, extraLabels),
      session_status: row.session_status,
      product_id: row.product_id,
      product_name_snapshot: row.product_name_snapshot,
      quantity: row.quantity,
      notes: row.notes,
      station: row.station,
      prep_status: row.prep_status,
      cancel_reason: row.cancel_reason,
      ordered_at: row.batch_created_at,
      completed_at: row.effective_timestamp,
    };
  });

  return {
    station,
    date: targetDate,
    dispatched_units_count: dispatchedUnits,
    cancelled_units_count: cancelledUnits,
    items,
  };
}
