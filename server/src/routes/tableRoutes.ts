import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  addExtraTable,
  getLiveTablesStatus,
  getWaiterAttendedHistory,
  removeExtraTable,
} from '../services/tableService';
import { AppError } from '../types';

export function createTableRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.get('/history', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    const history = await getWaiterAttendedHistory(db, dateParam);
    res.status(200).json(history);
  });

  router.post('/extra', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as { label?: unknown };
    const table = await addExtraTable(db, body.label);
    res.status(201).json({ table });
  });

  router.delete('/extra/:tableNumber', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawNum = req.params.tableNumber;
    if (!/^\d+$/.test(rawNum)) {
      throw new AppError(400, 'INVALID_EXTRA_TABLE_NUMBER', 'Número de mesa inválido.');
    }
    const result = await removeExtraTable(db, Number(rawNum));
    res.status(200).json(result);
  });

  router.get('/', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const status = await getLiveTablesStatus(db);
    res.status(200).json(status);
  });

  return router;
}
