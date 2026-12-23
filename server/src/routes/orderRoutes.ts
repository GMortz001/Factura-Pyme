import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import { createOrderBatch, type CreateOrderInput } from '../services/orderService';

export function createOrderRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as CreateOrderInput;
    const result = await createOrderBatch(db, body);
    const statusCode = result.idempotent_replay ? 200 : 201;
    res.status(statusCode).json(result);
  });

  return router;
}
