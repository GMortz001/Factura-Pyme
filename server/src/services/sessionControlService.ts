import type { DbExecutor } from '../databaseAdapter';
import {
  AppError,
  DEVICE_ROLES,
  type DeviceRole,
  type SessionLogRow,
  type SessionLogStatus,
} from '../types';
import { generateOpaqueToken, sha256Hex } from './cryptoUtils';

const LAST_SEEN_TOUCH_INTERVAL_MS = 5000;

export interface SectionSessionDto {
  id: number;
  section_role: DeviceRole;
  entered_at: string;
  last_seen_at: string;
  closed_at: string | null;
  closed_by: string | null;
  device_info: string;
  status: SessionLogStatus;
}

export interface CreatedSectionSession {
  session_id: number;
  session_token: string;
  section_role: DeviceRole;
  entered_at: string;
  device_info: string;
}

export interface SectionSessionsListDto {
  active_sessions: SectionSessionDto[];
  recent_closed_sessions: SectionSessionDto[];
  active_counts_by_role: Record<DeviceRole, number>;
}

function mapSessionLogToDto(row: SessionLogRow): SectionSessionDto {
  return {
    id: row.id,
    section_role: row.section_role,
    entered_at: row.entered_at,
    last_seen_at: row.last_seen_at,
    closed_at: row.closed_at,
    closed_by: row.closed_by,
    device_info: row.device_info,
    status: row.status,
  };
}

/**
 * Resume un User-Agent en una etiqueta amigable para que Gerencia identifique
 * rápidamente el celular o tablet conectado.
 */
export function formatDeviceLabel(userAgent?: string, customLabel?: string): string {
  if (customLabel && customLabel.trim().length > 0) {
    return customLabel.trim().slice(0, 120);
  }
  const ua = (userAgent ?? '').trim();
  if (ua.length === 0) {
    return 'Dispositivo POS';
  }

  let osLabel = 'Dispositivo';
  if (/android/i.test(ua)) osLabel = 'Android';
  else if (/ipad/i.test(ua)) osLabel = 'iPad';
  else if (/iphone/i.test(ua)) osLabel = 'iPhone';
  else if (/windows/i.test(ua)) osLabel = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) osLabel = 'Mac';
  else if (/linux/i.test(ua)) osLabel = 'Linux';

  let browserLabel = 'App / Navegador';
  if (/edg\//i.test(ua)) browserLabel = 'Edge';
  else if (/chrome|crios/i.test(ua) && !/edg\//i.test(ua)) browserLabel = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browserLabel = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browserLabel = 'Safari';
  else if (/supertest/i.test(ua)) browserLabel = 'Cliente API';

  return `${osLabel} · ${browserLabel}`;
}

export async function createSectionSession(
  db: DbExecutor,
  sectionRole: DeviceRole,
  userAgent?: string,
  customLabel?: string
): Promise<CreatedSectionSession> {
  const sessionToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(sessionToken);
  const nowIso = new Date().toISOString();
  const deviceInfo = formatDeviceLabel(userAgent, customLabel);

  const inserted = await db.get<{ id: number }>(
    `INSERT INTO session_logs (
       section_role, entered_at, last_seen_at, device_info, session_token_hash, status
     ) VALUES (?, ?, ?, ?, ?, 'active')
     RETURNING id`,
    [sectionRole, nowIso, nowIso, deviceInfo, tokenHash]
  );

  if (!inserted) {
    throw new AppError(500, 'SESSION_LOG_CREATE_FAILED', 'No se pudo registrar la sesión.');
  }

  return {
    session_id: inserted.id,
    session_token: sessionToken,
    section_role: sectionRole,
    entered_at: nowIso,
    device_info: deviceInfo,
  };
}

/**
 * Valida que el token de sesión operativa exista y continúe activo en BD (PostgreSQL/SQLite).
 * Si fue cerrado remotamente desde Gerencia, rechaza al instante con 401 SESSION_REVOKED.
 */
export async function validateSectionSessionToken(
  db: DbExecutor,
  rawToken: string
): Promise<SectionSessionDto> {
  const cleanToken = rawToken.trim();
  if (cleanToken.length === 0) {
    throw new AppError(
      401,
      'SESSION_REVOKED',
      'Tu sesión fue cerrada por Gerencia. Ingresa nuevamente con el PIN de tu sección.'
    );
  }

  const tokenHash = sha256Hex(cleanToken);
  const row = await db.get<SessionLogRow>(
    `SELECT id, section_role, entered_at, last_seen_at, closed_at, closed_by,
            device_info, session_token_hash, status
     FROM session_logs
     WHERE session_token_hash = ?`,
    [tokenHash]
  );

  if (!row || row.status !== 'active') {
    throw new AppError(
      401,
      'SESSION_REVOKED',
      'Tu sesión fue cerrada remotamente por Gerencia. Ingresa nuevamente con el PIN de tu sección.'
    );
  }

  const nowMs = Date.now();
  const lastSeenMs = Date.parse(row.last_seen_at);
  if (Number.isNaN(lastSeenMs) || nowMs - lastSeenMs >= LAST_SEEN_TOUCH_INTERVAL_MS) {
    const nowIso = new Date(nowMs).toISOString();
    await db.run(`UPDATE session_logs SET last_seen_at = ? WHERE id = ?`, [nowIso, row.id]);
    return mapSessionLogToDto({ ...row, last_seen_at: nowIso });
  }

  return mapSessionLogToDto(row);
}

export async function closeSectionSessionByToken(
  db: DbExecutor,
  rawToken: string,
  closedBy = 'worker'
): Promise<{ closed: boolean }> {
  const cleanToken = rawToken.trim();
  if (cleanToken.length === 0) {
    return { closed: false };
  }
  const tokenHash = sha256Hex(cleanToken);
  const nowIso = new Date().toISOString();
  const result = await db.run(
    `UPDATE session_logs
     SET status = 'closed',
         closed_at = COALESCE(closed_at, ?),
         closed_by = COALESCE(closed_by, ?)
     WHERE session_token_hash = ? AND status = 'active'`,
    [nowIso, closedBy, tokenHash]
  );

  return { closed: result.changes > 0 };
}

export async function closeSectionSessionRemotely(
  db: DbExecutor,
  sessionId: number,
  actorEmail: string
): Promise<SectionSessionDto> {
  const existing = await db.get<SessionLogRow>(
    `SELECT id, section_role, entered_at, last_seen_at, closed_at, closed_by,
            device_info, session_token_hash, status
     FROM session_logs
     WHERE id = ?`,
    [sessionId]
  );

  if (!existing) {
    throw new AppError(404, 'SESSION_LOG_NOT_FOUND', 'La sesión indicada no existe.');
  }

  const nowIso = new Date().toISOString();
  if (existing.status === 'active') {
    await db.run(
      `UPDATE session_logs
       SET status = 'closed',
           closed_at = ?,
           closed_by = ?
       WHERE id = ?`,
      [nowIso, `remoto:${actorEmail}`, sessionId]
    );
  }

  const updated = await db.get<SessionLogRow>(
    `SELECT id, section_role, entered_at, last_seen_at, closed_at, closed_by,
            device_info, session_token_hash, status
     FROM session_logs
     WHERE id = ?`,
    [sessionId]
  );

  if (!updated) {
    throw new AppError(500, 'SESSION_LOG_READ_FAILED', 'No se pudo leer la sesión actualizada.');
  }

  return mapSessionLogToDto(updated);
}

export async function closeAllSectionSessionsByRole(
  db: DbExecutor,
  sectionRole: DeviceRole,
  actorEmail: string
): Promise<{ section_role: DeviceRole; closed_count: number }> {
  const nowIso = new Date().toISOString();
  const result = await db.run(
    `UPDATE session_logs
     SET status = 'closed',
         closed_at = ?,
         closed_by = ?
     WHERE section_role = ? AND status = 'active'`,
    [nowIso, `remoto:${actorEmail}`, sectionRole]
  );

  return {
    section_role: sectionRole,
    closed_count: result.changes,
  };
}

export async function listSectionSessionLogs(
  db: DbExecutor,
  recentClosedLimit = 25
): Promise<SectionSessionsListDto> {
  const activeRows = await db.all<SessionLogRow>(
    `SELECT id, section_role, entered_at, last_seen_at, closed_at, closed_by,
            device_info, session_token_hash, status
     FROM session_logs
     WHERE status = 'active'
     ORDER BY entered_at DESC, id DESC`
  );

  const closedRows = await db.all<SessionLogRow>(
    `SELECT id, section_role, entered_at, last_seen_at, closed_at, closed_by,
            device_info, session_token_hash, status
     FROM session_logs
     WHERE status = 'closed'
     ORDER BY COALESCE(closed_at, last_seen_at) DESC, id DESC
     LIMIT ?`,
    [recentClosedLimit]
  );

  const counts: Record<DeviceRole, number> = {
    MESERO: 0,
    PIZZERIA: 0,
    COCINA: 0,
    CAJERO: 0,
  };
  for (const row of activeRows) {
    if ((DEVICE_ROLES as readonly string[]).includes(row.section_role)) {
      counts[row.section_role] += 1;
    }
  }

  return {
    active_sessions: activeRows.map(mapSessionLogToDto),
    recent_closed_sessions: closedRows.map(mapSessionLogToDto),
    active_counts_by_role: counts,
  };
}
