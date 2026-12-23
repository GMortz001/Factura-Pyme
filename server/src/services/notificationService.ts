import type { DbExecutor } from '../databaseAdapter';
import {
  AppError,
  DEVICE_ROLES,
  STATIONS,
  type DeviceRole,
  type DeviceTokenRow,
  type Station,
} from '../types';
import { formatTableLabel, getExtraTablesMap } from './tableService';

export type PosEventType = 'NEW_ORDER_BATCH' | 'ORDER_ITEM_READY' | 'STATION_BELL';

export interface PosEventDto {
  id: number;
  event_type: PosEventType;
  target_role: DeviceRole;
  station: Station | null;
  table_number: number | null;
  title: string;
  body: string;
  data: Record<string, string>;
  created_at: string;
}

interface PosEventRow {
  id: number;
  event_type: PosEventType;
  target_role: DeviceRole;
  station: Station | null;
  table_number: number | null;
  title: string;
  body: string;
  payload_json: string;
  created_at: string;
}

export interface AndroidPushPayload {
  tokens: string[];
  targetRole: DeviceRole;
  title: string;
  body: string;
  channelId: 'comandas_urgentes';
  priority: 'high';
  data: Record<string, string>;
  dispatchedAt: string;
}

export interface FcmTransport {
  sendMulticast(payload: AndroidPushPayload): Promise<void>;
}

/**
 * Transporte local preparado para inyectar Firebase Admin SDK (messaging().sendEachForMulticast)
 * en cuanto se configuren las credenciales FCM del proyecto Android.
 */
class ReadyForFcmTransport implements FcmTransport {
  public async sendMulticast(_payload: AndroidPushPayload): Promise<void> {
    // Punto de integración listo para firebase-admin / FCM HTTP v1 API.
  }
}

let activeTransport: FcmTransport = new ReadyForFcmTransport();
const recentNotifications: AndroidPushPayload[] = [];
const MAX_NOTIFICATION_LOG = 200;
const MAX_STORED_POS_EVENTS = 300;
let fallbackMemoryEventSeq = 1;

export function setNotificationTransport(transport: FcmTransport): void {
  activeTransport = transport;
}

export function getRecentNotifications(): readonly AndroidPushPayload[] {
  return recentNotifications;
}

export function clearRecentNotifications(): void {
  recentNotifications.length = 0;
}

export async function registerDeviceToken(
  db: DbExecutor,
  input: { token?: unknown; role?: unknown }
): Promise<DeviceTokenRow> {
  if (typeof input.token !== 'string' || input.token.trim().length < 8) {
    throw new AppError(
      400,
      'INVALID_DEVICE_TOKEN',
      'El token del dispositivo es obligatorio y debe tener al menos 8 caracteres.'
    );
  }

  if (typeof input.role !== 'string' || !(DEVICE_ROLES as readonly string[]).includes(input.role)) {
    throw new AppError(
      400,
      'INVALID_DEVICE_ROLE',
      `Rol de dispositivo inválido. Roles permitidos: ${DEVICE_ROLES.join(', ')}.`
    );
  }

  const cleanToken = input.token.trim();
  const role = input.role as DeviceRole;
  const nowIso = new Date().toISOString();

  await db.run(
    `INSERT INTO device_tokens (token, role, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT (token) DO UPDATE SET
       role = excluded.role,
       updated_at = excluded.updated_at`,
    [cleanToken, role, nowIso]
  );

  const row = await db.get<DeviceTokenRow>(
    `SELECT id, token, role, updated_at FROM device_tokens WHERE token = ?`,
    [cleanToken]
  );

  if (!row) {
    throw new AppError(500, 'DEVICE_REGISTER_ERROR', 'No se pudo recuperar el dispositivo registrado.');
  }

  return row;
}

export async function notifyNewOrderBatch(
  db: DbExecutor,
  params: {
    tableNumber: number;
    sessionId: number;
    batchId: number;
    batchNumber: number;
    stationsInBatch: Station[];
    hasCrossStation: boolean;
  }
): Promise<AndroidPushPayload[]> {
  const uniqueStations = Array.from(new Set(params.stationsInBatch));
  const extraLabels = await getExtraTablesMap(db);
  const tableLabel = formatTableLabel(params.tableNumber, extraLabels);
  const dispatched: AndroidPushPayload[] = [];

  for (const station of uniqueStations) {
    const tokenRows = await db.all<{ token: string }>(
      `SELECT token FROM device_tokens WHERE role = ?`,
      [station]
    );
    const tokens = tokenRows.map((r) => r.token);

    const crossAlert = params.hasCrossStation
      ? station === 'PIZZERIA'
        ? ' ⚠️ VA ACOMPAÑADO DE COCINA'
        : ' ⚠️ VA ACOMPAÑADO DE PIZZERÍA'
      : '';

    const dispatchedAt = new Date().toISOString();
    const data: Record<string, string> = {
      type: 'NEW_ORDER_BATCH',
      station,
      table_number: String(params.tableNumber),
      session_id: String(params.sessionId),
      batch_id: String(params.batchId),
      batch_number: String(params.batchNumber),
      has_cross_station: String(params.hasCrossStation),
    };
    const title = `Nueva comanda - ${tableLabel} (Ronda #${params.batchNumber})`;
    const body = `Pedido activo para ${station}.${crossAlert}`;

    await persistPosEvent(db, {
      eventType: 'NEW_ORDER_BATCH',
      targetRole: station,
      station,
      tableNumber: params.tableNumber,
      title,
      body,
      data,
      createdAt: dispatchedAt,
    });

    const payload: AndroidPushPayload = {
      tokens,
      targetRole: station,
      title,
      body,
      channelId: 'comandas_urgentes',
      priority: 'high',
      data,
      dispatchedAt,
    };

    recordNotification(payload);
    if (tokens.length > 0) {
      await activeTransport.sendMulticast(payload);
    }
    dispatched.push(payload);
  }

  return dispatched;
}

export async function notifyItemReady(
  db: DbExecutor,
  params: {
    tableNumber: number;
    sessionId: number;
    itemId: number;
    productName: string;
    station: Station;
  }
): Promise<AndroidPushPayload> {
  const tokenRows = await db.all<{ token: string }>(
    `SELECT token FROM device_tokens WHERE role = ?`,
    ['MESERO']
  );
  const tokens = tokenRows.map((r) => r.token);

  const extraLabels = await getExtraTablesMap(db);
  const tableLabel = formatTableLabel(params.tableNumber, extraLabels);
  const dispatchedAt = new Date().toISOString();
  const stationLabel = params.station === 'PIZZERIA' ? 'Pizzería' : 'Cocina';
  const title = `Pedido listo en ${stationLabel} - ${tableLabel}`;
  const body = `${params.productName} está listo para entregar.`;
  const data: Record<string, string> = {
    type: 'ORDER_ITEM_READY',
    station: params.station,
    table_number: String(params.tableNumber),
    session_id: String(params.sessionId),
    item_id: String(params.itemId),
    product_name: params.productName,
  };

  await persistPosEvent(db, {
    eventType: 'ORDER_ITEM_READY',
    targetRole: 'MESERO',
    station: params.station,
    tableNumber: params.tableNumber,
    title,
    body,
    data,
    createdAt: dispatchedAt,
  });

  const payload: AndroidPushPayload = {
    tokens,
    targetRole: 'MESERO',
    title,
    body,
    channelId: 'comandas_urgentes',
    priority: 'high',
    data,
    dispatchedAt,
  };

  recordNotification(payload);
  if (tokens.length > 0) {
    await activeTransport.sendMulticast(payload);
  }
  return payload;
}

export async function notifyStationBell(
  db: DbExecutor,
  params: {
    stationInput: unknown;
    tableNumberInput?: unknown;
    sessionIdInput?: unknown;
    batchIdInput?: unknown;
    shiftOrderNumberInput?: unknown;
    messageInput?: unknown;
  }
): Promise<{ event: PosEventDto; notification: AndroidPushPayload }> {
  if (typeof params.stationInput !== 'string') {
    throw new AppError(400, 'INVALID_STATION', 'Estación inválida para timbre manual.');
  }
  const normalizedStation = params.stationInput.trim().toUpperCase();
  if (!(STATIONS as readonly string[]).includes(normalizedStation)) {
    throw new AppError(
      400,
      'INVALID_STATION',
      `Estación inválida "${params.stationInput}". Estaciones permitidas: ${STATIONS.join(', ')}.`
    );
  }
  const station = normalizedStation as Station;
  const stationLabel = station === 'PIZZERIA' ? 'Pizzería' : 'Cocina';

  let tableNumber: number | null = null;
  if (params.tableNumberInput !== undefined && params.tableNumberInput !== null) {
    if (
      typeof params.tableNumberInput !== 'number' ||
      !Number.isInteger(params.tableNumberInput) ||
      params.tableNumberInput < 0 ||
      params.tableNumberInput > 99
    ) {
      throw new AppError(400, 'INVALID_TABLE_NUMBER', 'Número de mesa inválido para timbre.');
    }
    tableNumber = params.tableNumberInput;
  }

  let customMessage: string | null = null;
  if (params.messageInput !== undefined && params.messageInput !== null) {
    if (typeof params.messageInput !== 'string') {
      throw new AppError(400, 'INVALID_BELL_MESSAGE', 'El mensaje del timbre debe ser texto.');
    }
    const trimmed = params.messageInput.trim();
    if (trimmed.length > 140) {
      throw new AppError(
        400,
        'BELL_MESSAGE_TOO_LONG',
        'El mensaje del timbre no puede superar los 140 caracteres.'
      );
    }
    customMessage = trimmed.length > 0 ? trimmed : null;
  }

  const extraLabels = await getExtraTablesMap(db);
  const tableLabel =
    tableNumber !== null ? formatTableLabel(tableNumber, extraLabels) : null;

  const orderTag =
    typeof params.shiftOrderNumberInput === 'number' &&
    Number.isInteger(params.shiftOrderNumberInput) &&
    params.shiftOrderNumberInput > 0
      ? `Orden #${params.shiftOrderNumberInput}`
      : null;

  const titleParts = [`Timbre de ${stationLabel}`];
  if (orderTag) titleParts.push(orderTag);
  if (tableLabel) titleParts.push(tableLabel);
  const title = titleParts.join(' · ');

  const body =
    customMessage ??
    (tableLabel
      ? `Acércate a ${stationLabel} para recoger pedido de ${tableLabel}.`
      : `${stationLabel} solicita a Mesero en ventanilla.`);

  const dispatchedAt = new Date().toISOString();
  const data: Record<string, string> = {
    type: 'STATION_BELL',
    station,
    ...(tableNumber !== null ? { table_number: String(tableNumber) } : {}),
    ...(typeof params.sessionIdInput === 'number' && Number.isInteger(params.sessionIdInput)
      ? { session_id: String(params.sessionIdInput) }
      : {}),
    ...(typeof params.batchIdInput === 'number' && Number.isInteger(params.batchIdInput)
      ? { batch_id: String(params.batchIdInput) }
      : {}),
    ...(orderTag ? { order_tag: orderTag } : {}),
  };

  const event = await persistPosEvent(db, {
    eventType: 'STATION_BELL',
    targetRole: 'MESERO',
    station,
    tableNumber,
    title,
    body,
    data,
    createdAt: dispatchedAt,
  });

  const tokenRows = await db.all<{ token: string }>(
    `SELECT token FROM device_tokens WHERE role = ?`,
    ['MESERO']
  );
  const tokens = tokenRows.map((r) => r.token);

  const notification: AndroidPushPayload = {
    tokens,
    targetRole: 'MESERO',
    title,
    body,
    channelId: 'comandas_urgentes',
    priority: 'high',
    data,
    dispatchedAt,
  };

  recordNotification(notification);
  if (tokens.length > 0) {
    await activeTransport.sendMulticast(notification);
  }

  return { event, notification };
}

export async function listPosEventsForRole(
  db: DbExecutor,
  params: {
    roleInput?: unknown;
    afterIdInput?: unknown;
    limitInput?: number;
  }
): Promise<{
  role: DeviceRole;
  latest_event_id: number;
  events: PosEventDto[];
}> {
  if (
    typeof params.roleInput !== 'string' ||
    !(DEVICE_ROLES as readonly string[]).includes(params.roleInput.trim().toUpperCase())
  ) {
    throw new AppError(
      400,
      'INVALID_DEVICE_ROLE',
      `Rol inválido. Roles permitidos: ${DEVICE_ROLES.join(', ')}.`
    );
  }
  const role = params.roleInput.trim().toUpperCase() as DeviceRole;

  const latestRow = await db.get<{ latest_id: number }>(
    `SELECT COALESCE(MAX(id), 0) AS latest_id FROM pos_events`
  );
  const latestEventId = Number(latestRow?.latest_id ?? 0);

  if (params.afterIdInput === undefined || params.afterIdInput === null || params.afterIdInput === '') {
    return {
      role,
      latest_event_id: latestEventId,
      events: [],
    };
  }

  const rawAfter = String(params.afterIdInput).trim();
  if (!/^\d+$/.test(rawAfter)) {
    throw new AppError(400, 'INVALID_AFTER_ID', 'El parámetro after_id debe ser un entero >= 0.');
  }
  const afterId = Number(rawAfter);
  const safeLimit = Math.min(50, Math.max(1, params.limitInput ?? 30));

  const rows = await db.all<PosEventRow>(
    `SELECT id, event_type, target_role, station, table_number, title, body, payload_json, created_at
     FROM pos_events
     WHERE target_role = ? AND id > ?
     ORDER BY id ASC
     LIMIT ?`,
    [role, afterId, safeLimit]
  );

  const events: PosEventDto[] = rows.map((row) => {
    let parsedData: Record<string, string> = {};
    try {
      const parsed = JSON.parse(row.payload_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedData = parsed as Record<string, string>;
      }
    } catch {
      parsedData = {};
    }
    return {
      id: row.id,
      event_type: row.event_type,
      target_role: row.target_role,
      station: row.station,
      table_number: row.table_number,
      title: row.title,
      body: row.body,
      data: parsedData,
      created_at: row.created_at,
    };
  });

  const resolvedLatest =
    events.length > 0 ? Math.max(latestEventId, events[events.length - 1]!.id) : latestEventId;

  return {
    role,
    latest_event_id: resolvedLatest,
    events,
  };
}

async function persistPosEvent(
  db: DbExecutor,
  params: {
    eventType: PosEventType;
    targetRole: DeviceRole;
    station: Station | null;
    tableNumber: number | null;
    title: string;
    body: string;
    data: Record<string, string>;
    createdAt: string;
  }
): Promise<PosEventDto> {
  const payloadJson = JSON.stringify(params.data);
  const inserted = await db.get<{ id: number }>(
    `INSERT INTO pos_events (
       event_type,
       target_role,
       station,
       table_number,
       title,
       body,
       payload_json,
       created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id`,
    [
      params.eventType,
      params.targetRole,
      params.station,
      params.tableNumber,
      params.title,
      params.body,
      payloadJson,
      params.createdAt,
    ]
  );

  const eventId = inserted?.id ?? fallbackMemoryEventSeq++;
  if (inserted && inserted.id > MAX_STORED_POS_EVENTS && inserted.id % 50 === 0) {
    await db.run(`DELETE FROM pos_events WHERE id <= ?`, [
      inserted.id - MAX_STORED_POS_EVENTS,
    ]);
  }

  return {
    id: eventId,
    event_type: params.eventType,
    target_role: params.targetRole,
    station: params.station,
    table_number: params.tableNumber,
    title: params.title,
    body: params.body,
    data: params.data,
    created_at: params.createdAt,
  };
}

function recordNotification(payload: AndroidPushPayload): void {
  recentNotifications.push(payload);
  if (recentNotifications.length > MAX_NOTIFICATION_LOG) {
    recentNotifications.shift();
  }
}
