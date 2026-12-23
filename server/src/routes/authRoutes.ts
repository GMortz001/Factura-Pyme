import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  checkAuthRateLimit,
  clearAuthFailures,
  recordAuthFailure,
} from '../services/rateLimitService';
import {
  assertValidSectionRole,
  verifySectionPin,
} from '../services/sectionPinService';
import {
  closeSectionSessionByToken,
  createSectionSession,
  validateSectionSessionToken,
} from '../services/sessionControlService';
import { AppError, DEVICE_ROLES, type DeviceRole } from '../types';

export type AccessRole = DeviceRole | 'GERENTE';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;

export function createAuthRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.post('/cashier-pin', async (req, res) => {
    const db = resolvePosDb(customDb);
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const scopeKey = `pin:${clientIp}`;
    await checkAuthRateLimit(db, scopeKey, 'PIN_TEMPORARILY_LOCKED');

    const body = (req.body ?? {}) as { pin?: unknown };
    if (typeof body.pin !== 'string' || body.pin.trim().length === 0) {
      throw new AppError(400, 'PIN_REQUIRED', 'Ingresa el PIN numérico de Caja.');
    }

    const entered = body.pin.trim();
    const isValid = await verifySectionPin(db, 'CAJERO', entered);
    if (!isValid) {
      const failure = await recordAuthFailure(db, scopeKey, MAX_FAILED_ATTEMPTS, LOCKOUT_MS);
      throw new AppError(
        401,
        'INVALID_SECTION_PIN',
        failure.locked
          ? 'PIN incorrecto. Acceso bloqueado por 60 segundos por seguridad.'
          : `PIN incorrecto (${failure.remainingAttempts} intento(s) restante(s)).`
      );
    }

    await clearAuthFailures(db, scopeKey);
    res.status(200).json({ valid: true });
  });

  router.post('/login-pin', async (req, res) => {
    const db = resolvePosDb(customDb);
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const scopeKey = `pin:${clientIp}`;
    await checkAuthRateLimit(db, scopeKey, 'PIN_TEMPORARILY_LOCKED');

    const body = (req.body ?? {}) as {
      role?: unknown;
      pin?: unknown;
      device_label?: unknown;
    };

    if (
      typeof body.role !== 'string' ||
      !(DEVICE_ROLES as readonly string[]).includes(body.role.trim().toUpperCase())
    ) {
      throw new AppError(
        400,
        'INVALID_ROLE',
        'Rol operativo inválido. Gerencia ingresa con correo y contraseña.'
      );
    }
    if (typeof body.pin !== 'string' || body.pin.trim().length === 0) {
      throw new AppError(400, 'PIN_REQUIRED', 'Ingresa tu PIN numérico de acceso.');
    }

    const role = assertValidSectionRole(body.role);
    const entered = body.pin.trim();
    const isValid = await verifySectionPin(db, role, entered);

    if (!isValid) {
      const failure = await recordAuthFailure(db, scopeKey, MAX_FAILED_ATTEMPTS, LOCKOUT_MS);
      throw new AppError(
        401,
        'INVALID_SECTION_PIN',
        failure.locked
          ? 'PIN incorrecto. Acceso bloqueado por 60 segundos por seguridad.'
          : `PIN incorrecto (${failure.remainingAttempts} intento(s) restante(s)).`
      );
    }

    await clearAuthFailures(db, scopeKey);
    const deviceLabel =
      typeof body.device_label === 'string' ? body.device_label : undefined;
    const createdSession = await createSectionSession(
      db,
      role,
      req.header('user-agent') ?? undefined,
      deviceLabel
    );

    res.status(200).json({
      valid: true,
      role,
      allowed_views: [role],
      session_token: createdSession.session_token,
      session_id: createdSession.session_id,
      entered_at: createdSession.entered_at,
      device_info: createdSession.device_info,
    });
  });

  router.get('/session-check', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawToken = req.header('x-section-token');
    if (!rawToken || rawToken.trim().length === 0) {
      throw new AppError(
        401,
        'SECTION_TOKEN_REQUIRED',
        'No se encontró un token de sesión operativa activo.'
      );
    }
    const session = await validateSectionSessionToken(db, rawToken);
    res.status(200).json({ active: true, session });
  });

  router.post('/logout-section', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawToken = req.header('x-section-token') ?? '';
    const result = await closeSectionSessionByToken(db, rawToken, 'worker');
    res.status(200).json(result);
  });

  return router;
}
