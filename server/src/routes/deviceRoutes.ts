import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import { registerDeviceToken } from '../services/notificationService';

export function createDeviceRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as { token?: unknown; role?: unknown };
    const device = await registerDeviceToken(db, body);
    res.status(200).json({ device });
  });

  return router;
}
