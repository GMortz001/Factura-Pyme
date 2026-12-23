import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  getActiveKdsByStation,
  getKdsHistoryByStation,
  updateKdsItemStatus,
} from '../services/kdsService';
import { notifyStationBell } from '../services/notificationService';
import { AppError } from '../types';

function parsePositiveInt(raw: string, paramName: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_PARAM', `El parámetro ${paramName} debe ser un entero positivo.`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new AppError(400, 'INVALID_PARAM', `El parámetro ${paramName} está fuera de rango.`);
  }
  return parsed;
}

export function createKdsRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.get('/:station/history', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    const history = await getKdsHistoryByStation(db, req.params.station, dateParam);
    res.status(200).json(history);
  });

  router.post('/:station/bell', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as {
      table_number?: unknown;
      session_id?: unknown;
      batch_id?: unknown;
      shift_order_number?: unknown;
      message?: unknown;
    };
    const dispatched = await notifyStationBell(db, {
      stationInput: req.params.station,
      tableNumberInput: body.table_number,
      sessionIdInput: body.session_id,
      batchIdInput: body.batch_id,
      shiftOrderNumberInput: body.shift_order_number,
      messageInput: body.message,
    });
    res.status(201).json(dispatched);
  });

  router.get('/:station', async (req, res) => {
    const db = resolvePosDb(customDb);
    const result = await getActiveKdsByStation(db, req.params.station);
    res.status(200).json(result);
  });

  router.patch('/items/:id/status', async (req, res) => {
    const db = resolvePosDb(customDb);
    const itemId = parsePositiveInt(req.params.id, 'id');
    const body = (req.body ?? {}) as { status?: unknown; prep_status?: unknown };
    const statusValue = body.status ?? body.prep_status;
    const result = await updateKdsItemStatus(db, itemId, statusValue);
    res.status(200).json(result);
  });

  return router;
}
