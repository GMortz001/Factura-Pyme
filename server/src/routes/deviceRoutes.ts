import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  listPosEventsForRole,
  registerDeviceToken,
} from '../services/notificationService';

export function createDeviceRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as { token?: unknown; role?: unknown };
    const device = await registerDeviceToken(db, body);
    res.status(200).json({ device });
  });

  router.get('/events', async (req, res) => {
    const db = resolvePosDb(customDb);
    const roleParam = typeof req.query.role === 'string' ? req.query.role : undefined;
    const afterIdParam =
      typeof req.query.after_id === 'string' ? req.query.after_id : undefined;
    const result = await listPosEventsForRole(db, {
      roleInput: roleParam,
      afterIdInput: afterIdParam,
    });
    res.status(200).json(result);
  });

  return router;
}
