import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import { listDatabaseBackups, runCloudOrLocalBackup } from '../services/backupService';
import {
  createCashExpense,
  deleteCashExpense,
  listCashExpenses,
  type CreateCashExpenseInput,
} from '../services/expenseService';
import {
  getDailyCashierHistory,
  getDailySalesReport,
} from '../services/paymentService';
import {
  getDriveSyncStatus,
  uploadReportExcelToDrive,
} from '../services/googleDriveService';
import {
  generateArqueoExcelExport,
  listAvailableReportPeriods,
} from '../services/reportExportService';
import {
  closeActiveShift,
  getActiveShift,
  getInheritedBaseInfo,
  listRecentShifts,
  mapShiftRowToDto,
  openNewShift,
  updateActiveShiftBase,
  type CloseShiftInput,
  type OpenShiftInput,
  type UpdateShiftBaseInput,
} from '../services/shiftService';
import {
  createWorkerPayout,
  deleteWorkerPayout,
  distributeShiftTipsEqually,
  listWorkerPayouts,
  type CreateWorkerPayoutInput,
  type DistributeShiftTipsInput,
} from '../services/workerPayoutService';
import { AppError } from '../types';

export function createReportRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.get('/daily', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    let shiftIdParam: number | undefined;
    if (typeof req.query.shiftId === 'string' && req.query.shiftId.trim().length > 0) {
      if (!/^\d+$/.test(req.query.shiftId.trim())) {
        throw new AppError(400, 'INVALID_SHIFT_ID', 'shiftId debe ser un entero positivo.');
      }
      shiftIdParam = Number(req.query.shiftId.trim());
    }
    const report = await getDailySalesReport(db, dateParam, shiftIdParam);
    res.status(200).json(report);
  });

  router.get('/shifts', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const activeShiftRow = await getActiveShift(db);
    const activeShift = activeShiftRow ? mapShiftRowToDto(activeShiftRow) : null;
    const inheritedBase = await getInheritedBaseInfo(db);
    const shifts = await listRecentShifts(db, 20);
    res.status(200).json({
      active_shift: activeShift,
      inherited_base: inheritedBase,
      shifts,
    });
  });

  router.post('/shifts/open', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as OpenShiftInput;
    const result = await openNewShift(db, body);
    res.status(201).json(result);
  });

  router.patch('/shifts/base', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as UpdateShiftBaseInput;
    const shift = await updateActiveShiftBase(db, body);
    res.status(200).json({ shift });
  });

  router.post('/shifts/close', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as CloseShiftInput;
    const closedShift = await closeActiveShift(db, body);

    // En modo nube (PostgreSQL / Render) nunca escribimos archivos locales en disco efímero
    if (db.dialect === 'sqlite' && !db.isEphemeralOrCloud) {
      void runCloudOrLocalBackup(db).catch((err: unknown) => {
        console.error('[Backup SQLite] Error respaldando al cerrar turno:', err);
      });
    }

    res.status(200).json({ shift: closedShift });
  });

  router.get('/expenses', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    let shiftIdParam: number | undefined;
    if (typeof req.query.shiftId === 'string' && req.query.shiftId.trim().length > 0) {
      if (!/^\d+$/.test(req.query.shiftId.trim())) {
        throw new AppError(400, 'INVALID_SHIFT_ID', 'shiftId debe ser un entero positivo.');
      }
      shiftIdParam = Number(req.query.shiftId.trim());
    }
    const result = await listCashExpenses(db, {
      ...(dateParam ? { date: dateParam } : {}),
      ...(shiftIdParam !== undefined ? { shiftId: shiftIdParam } : {}),
    });
    res.status(200).json(result);
  });

  router.post('/expenses', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as CreateCashExpenseInput;
    const expense = await createCashExpense(db, body);
    res.status(201).json({ expense });
  });

  router.delete('/expenses/:id', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawId = req.params.id;
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(400, 'INVALID_EXPENSE_ID', 'ID de gasto inválido.');
    }
    const result = await deleteCashExpense(db, Number(rawId));
    res.status(200).json(result);
  });

  router.get('/worker-payouts', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    let shiftIdParam: number | undefined;
    if (typeof req.query.shiftId === 'string' && req.query.shiftId.trim().length > 0) {
      if (!/^\d+$/.test(req.query.shiftId.trim())) {
        throw new AppError(400, 'INVALID_SHIFT_ID', 'shiftId debe ser un entero positivo.');
      }
      shiftIdParam = Number(req.query.shiftId.trim());
    }
    const result = await listWorkerPayouts(db, {
      ...(dateParam ? { date: dateParam } : {}),
      ...(shiftIdParam !== undefined ? { shiftId: shiftIdParam } : {}),
    });
    res.status(200).json(result);
  });

  router.post('/worker-payouts', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as CreateWorkerPayoutInput;
    const payout = await createWorkerPayout(db, body);
    res.status(201).json({ payout });
  });

  router.delete('/worker-payouts/:id', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawId = req.params.id;
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(400, 'INVALID_PAYOUT_ID', 'ID de pago inválido.');
    }
    const result = await deleteWorkerPayout(db, Number(rawId));
    res.status(200).json(result);
  });

  router.post('/tips/distribute', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as DistributeShiftTipsInput;
    const result = await distributeShiftTipsEqually(db, body);
    res.status(201).json(result);
  });

  router.get('/periods', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const periods = await listAvailableReportPeriods(db);
    res.status(200).json(periods);
  });

  router.get('/export', async (req, res) => {
    const db = resolvePosDb(customDb);
    const periodParam = typeof req.query.period === 'string' ? req.query.period : 'DAY';
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    const monthParam = typeof req.query.month === 'string' ? req.query.month : undefined;
    const startDateParam =
      typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDateParam =
      typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
    let shiftIdParam: number | undefined;
    if (typeof req.query.shiftId === 'string' && req.query.shiftId.trim().length > 0) {
      if (!/^\d+$/.test(req.query.shiftId.trim())) {
        throw new AppError(400, 'INVALID_SHIFT_ID', 'shiftId debe ser un entero positivo.');
      }
      shiftIdParam = Number(req.query.shiftId.trim());
    }

    const exported = await generateArqueoExcelExport(db, {
      period: periodParam,
      ...(dateParam ? { date: dateParam } : {}),
      ...(monthParam ? { month: monthParam } : {}),
      ...(startDateParam ? { startDate: startDateParam } : {}),
      ...(endDateParam ? { endDate: endDateParam } : {}),
      ...(shiftIdParam !== undefined ? { shiftId: shiftIdParam } : {}),
    });

    res.setHeader('Content-Type', exported.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.status(200).send(exported.xml);
  });

  router.get('/history', async (req, res) => {
    const db = resolvePosDb(customDb);
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    const history = await getDailyCashierHistory(db, dateParam);
    res.status(200).json(history);
  });

  router.get('/backups', (_req, res) => {
    const db = resolvePosDb(customDb);
    if (db.dialect === 'postgres') {
      res.status(200).json({
        backups: [],
        cloud_managed: true,
        provider: 'supabase-postgres',
      });
      return;
    }
    const backups = listDatabaseBackups();
    res.status(200).json({ backups, cloud_managed: false });
  });

  router.post('/backup', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const backup = await runCloudOrLocalBackup(db);
    res.status(201).json({ backup });
  });

  router.get('/drive/status', async (_req, res) => {
    const db = resolvePosDb(customDb);
    res.status(200).json(await getDriveSyncStatus(db));
  });

  router.post('/drive/upload', async (req, res) => {
    const db = resolvePosDb(customDb);
    const body = (req.body ?? {}) as {
      period?: unknown;
      date?: unknown;
      shiftId?: unknown;
      month?: unknown;
      startDate?: unknown;
      endDate?: unknown;
      triggered_by?: unknown;
    };

    const periodParam = typeof body.period === 'string' ? body.period : 'DAY';
    const dateParam = typeof body.date === 'string' ? body.date : undefined;
    const monthParam = typeof body.month === 'string' ? body.month : undefined;
    const startDateParam =
      typeof body.startDate === 'string' ? body.startDate : undefined;
    const endDateParam =
      typeof body.endDate === 'string' ? body.endDate : undefined;
    const triggeredByParam =
      typeof body.triggered_by === 'string' ? body.triggered_by : undefined;

    let shiftIdParam: number | undefined;
    if (typeof body.shiftId === 'number' && Number.isSafeInteger(body.shiftId) && body.shiftId > 0) {
      shiftIdParam = body.shiftId;
    } else if (typeof body.shiftId === 'string' && /^\d+$/.test(body.shiftId.trim())) {
      shiftIdParam = Number(body.shiftId.trim());
    }

    const result = await uploadReportExcelToDrive(db, {
      period: periodParam,
      ...(dateParam ? { date: dateParam } : {}),
      ...(shiftIdParam !== undefined ? { shiftId: shiftIdParam } : {}),
      ...(monthParam ? { month: monthParam } : {}),
      ...(startDateParam ? { startDate: startDateParam } : {}),
      ...(endDateParam ? { endDate: endDateParam } : {}),
      ...(triggeredByParam ? { triggeredBy: triggeredByParam } : {}),
    });

    res.status(200).json(result);
  });

  return router;
}
