import type { DbExecutor } from '../databaseAdapter';
import {
  AppError,
  DEVICE_ROLES,
  type DeviceRole,
  type DeviceTokenRow,
  type Station,
} from '../types';
import { formatTableLabel, getExtraTablesMap } from './tableService';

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

    const payload: AndroidPushPayload = {
      tokens,
      targetRole: station,
      title: `Nueva comanda - ${tableLabel} (Ronda #${params.batchNumber})`,
      body: `Pedido activo para ${station}.${crossAlert}`,
      channelId: 'comandas_urgentes',
      priority: 'high',
      data: {
        type: 'NEW_ORDER_BATCH',
        station,
        table_number: String(params.tableNumber),
        session_id: String(params.sessionId),
        batch_id: String(params.batchId),
        batch_number: String(params.batchNumber),
        has_cross_station: String(params.hasCrossStation),
      },
      dispatchedAt: new Date().toISOString(),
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
  const payload: AndroidPushPayload = {
    tokens,
    targetRole: 'MESERO',
    title: `Pedido listo en ${params.station} - ${tableLabel}`,
    body: `${params.productName} está listo para entregar.`,
    channelId: 'comandas_urgentes',
    priority: 'high',
    data: {
      type: 'ORDER_ITEM_READY',
      station: params.station,
      table_number: String(params.tableNumber),
      session_id: String(params.sessionId),
      item_id: String(params.itemId),
    },
    dispatchedAt: new Date().toISOString(),
  };

  recordNotification(payload);
  if (tokens.length > 0) {
    await activeTransport.sendMulticast(payload);
  }
  return payload;
}

function recordNotification(payload: AndroidPushPayload): void {
  recentNotifications.push(payload);
  if (recentNotifications.length > MAX_NOTIFICATION_LOG) {
    recentNotifications.shift();
  }
}
