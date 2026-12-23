import { Router, type NextFunction, type Request, type Response } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  checkAuthRateLimit,
  clearAuthFailures,
  recordAuthFailure,
} from '../services/rateLimitService';
import {
  authenticateManagerBearer,
  bootstrapFirstAdmin,
  createManagementUser,
  deleteManagementUser,
  getBootstrapStatus,
  listManagementUsers,
  loginManagementUser,
  logoutManagementSession,
  resetManagementUserPassword,
  updateManagementUserStatus,
} from '../services/managementAuthService';
import {
  assertValidSectionRole,
  listSectionPinsOverview,
  revealSectionPin,
  rotateSectionPin,
} from '../services/sectionPinService';
import {
  closeAllSectionSessionsByRole,
  closeSectionSessionRemotely,
  listSectionSessionLogs,
} from '../services/sessionControlService';
import { AppError, type AuthenticatedManager } from '../types';

const MAX_LOGIN_FAILURES = 7;
const LOGIN_LOCKOUT_MS = 60 * 1000;

interface ManagerRequest extends Request {
  manager?: AuthenticatedManager;
}

function parsePositiveInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_ID', `El parámetro ${label} debe ser un entero positivo.`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new AppError(400, 'INVALID_ID', `El parámetro ${label} está fuera de rango.`);
  }
  return parsed;
}

export function createManagementRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  async function requireManagerAuth(
    req: ManagerRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    const db = resolvePosDb(customDb);
    req.manager = await authenticateManagerBearer(db, req.header('authorization'));
    next();
  }

  function requireAdminRole(req: ManagerRequest, _res: Response, next: NextFunction): void {
    if (!req.manager || req.manager.role !== 'admin') {
      throw new AppError(
        403,
        'ADMIN_ONLY',
        'Esta acción requiere permisos de Administrador.'
      );
    }
    next();
  }

  // Endpoints públicos de autenticación de Gerencia/Admin
  router.get('/bootstrap-status', async (_req, res) => {
    const db = resolvePosDb(customDb);
    res.status(200).json(await getBootstrapStatus(db));
  });

  router.post('/bootstrap', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as {
      email?: unknown;
      full_name?: unknown;
      password?: unknown;
    };
    const result = await bootstrapFirstAdmin(db, body, req.header('user-agent') ?? undefined);
    res.status(201).json(result);
  });

  router.post('/login', async (req, res) => {
    const db = resolvePosDb(customDb);
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const scopeKey = `mgmt:${clientIp}`;
    await checkAuthRateLimit(db, scopeKey, 'LOGIN_TEMPORARILY_LOCKED');

    const body = (req.body ?? {}) as { email?: unknown; password?: unknown };
    try {
      const result = await loginManagementUser(
        db,
        body,
        req.header('user-agent') ?? undefined
      );
      await clearAuthFailures(db, scopeKey);
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof AppError && err.statusCode === 401) {
        await recordAuthFailure(db, scopeKey, MAX_LOGIN_FAILURES, LOGIN_LOCKOUT_MS);
      }
      throw err;
    }
  });

  // Endpoints autenticados (admin y manager)
  router.get('/me', requireManagerAuth, (req: ManagerRequest, res) => {
    const actor = req.manager!;
    res.status(200).json({
      user: {
        id: actor.userId,
        email: actor.email,
        full_name: actor.fullName,
        role: actor.role,
        is_active: true,
      },
    });
  });

  router.post('/logout', async (req, res) => {
    const db = resolvePosDb(customDb);
    const result = await logoutManagementSession(db, req.header('authorization'));
    res.status(200).json(result);
  });

  // Gestión de PIN único por sección (MESERO, PIZZERIA, COCINA, CAJERO)
  router.get('/pins', requireManagerAuth, async (_req, res) => {
    const db = resolvePosDb(customDb);
    res.status(200).json({ pins: await listSectionPinsOverview(db) });
  });

  router.get('/pins/:role/reveal', requireManagerAuth, async (req, res) => {
    const db = resolvePosDb(customDb);
    const role = assertValidSectionRole(req.params.role);
    res.status(200).json(await revealSectionPin(db, role));
  });

  router.post('/pins/:role/rotate', requireManagerAuth, async (req: ManagerRequest, res) => {
    const db = resolvePosDb(customDb);
    const role = assertValidSectionRole(req.params.role);
    const body = (req.body ?? {}) as { custom_pin?: unknown };
    const rotated = await rotateSectionPin(db, role, req.manager!.userId, body.custom_pin);
    res.status(200).json(rotated);
  });

  // Control y cierre remoto de sesiones activas por sección
  router.get('/sessions', requireManagerAuth, async (_req, res) => {
    const db = resolvePosDb(customDb);
    res.status(200).json(await listSectionSessionLogs(db));
  });

  router.post('/sessions/:id/close', requireManagerAuth, async (req: ManagerRequest, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(String(req.params.id ?? ''), 'id');
    const closed = await closeSectionSessionRemotely(db, sessionId, req.manager!.email);
    res.status(200).json({ session: closed });
  });

  router.post('/sessions/close-role', requireManagerAuth, async (req: ManagerRequest, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as { section_role?: unknown };
    const role = assertValidSectionRole(body.section_role);
    const result = await closeAllSectionSessionsByRole(db, role, req.manager!.email);
    res.status(200).json(result);
  });

  // Administración de cuentas de Gerencia/Admin (exclusivo para admin)
  router.get('/users', requireManagerAuth, requireAdminRole, async (req: ManagerRequest, res) => {
    const db = resolvePosDb(customDb);
    res.status(200).json({ users: await listManagementUsers(db, req.manager!) });
  });

  router.post('/users', requireManagerAuth, requireAdminRole, async (req: ManagerRequest, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as {
      email?: unknown;
      full_name?: unknown;
      password?: unknown;
      role?: unknown;
    };
    const user = await createManagementUser(db, req.manager!, body);
    res.status(201).json({ user });
  });

  router.patch(
    '/users/:id/status',
    requireManagerAuth,
    requireAdminRole,
    async (req: ManagerRequest, res) => {
      const db = resolvePosDb(customDb);
      const userId = parsePositiveInt(String(req.params.id ?? ''), 'id');
      const body = (req.body ?? {}) as { is_active?: unknown };
      const user = await updateManagementUserStatus(db, req.manager!, userId, body.is_active);
      res.status(200).json({ user });
    }
  );

  router.patch(
    '/users/:id/password',
    requireManagerAuth,
    requireAdminRole,
    async (req: ManagerRequest, res) => {
      const db = resolvePosDb(customDb);
      const userId = parsePositiveInt(String(req.params.id ?? ''), 'id');
      const body = (req.body ?? {}) as { password?: unknown };
      const user = await resetManagementUserPassword(db, req.manager!, userId, body.password);
      res.status(200).json({ user });
    }
  );

  router.delete(
    '/users/:id',
    requireManagerAuth,
    requireAdminRole,
    async (req: ManagerRequest, res) => {
      const db = resolvePosDb(customDb);
      const userId = parsePositiveInt(String(req.params.id ?? ''), 'id');
      const result = await deleteManagementUser(db, req.manager!, userId);
      res.status(200).json(result);
    }
  );

  return router;
}
