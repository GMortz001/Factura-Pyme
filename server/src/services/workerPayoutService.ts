import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  EXPENSE_SOURCE_METHODS,
  type CashierShiftRow,
  type ExpenseSourceMethod,
  type WorkerPayoutRow,
} from '../types';
import { resolveBogotaDayBounds } from './paymentService';
import {
  getActiveShift,
  getOrOpenActiveShift,
  getShiftById,
} from './shiftService';

export interface CreateWorkerPayoutInput {
  worker_name?: unknown;
  role_label?: unknown;
  amount_cop?: unknown;
  source_method?: unknown;
  payment_channel?: unknown;
  entry_time?: unknown;
  exit_time?: unknown;
  worked_hours?: unknown;
  hourly_rate_cop?: unknown;
  notes?: unknown;
}

export interface WorkerPayoutsListDto {
  shift: CashierShiftRow | null;
  total_payouts_cop: number;
  total_base_payouts_cop: number;
  total_tip_payouts_cop: number;
  cash_payouts_cop: number;
  payouts: WorkerPayoutRow[];
}

const HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function computeExactWorkedHours(entryTime: string, exitTime: string): number {
  const entryMatch = HH_MM_REGEX.exec(entryTime.trim());
  const exitMatch = HH_MM_REGEX.exec(exitTime.trim());
  if (!entryMatch || !exitMatch) {
    throw new AppError(
      400,
      'INVALID_TIME_FORMAT',
      'Las horas de entrada y salida deben tener formato HH:mm (ej. 16:00, 00:00).'
    );
  }

  const entryMinutes = Number(entryMatch[1]) * 60 + Number(entryMatch[2]);
  const exitMinutes = Number(exitMatch[1]) * 60 + Number(exitMatch[2]);

  if (entryMinutes === exitMinutes) {
    throw new AppError(
      400,
      'INVALID_TIME_RANGE',
      'La hora de salida debe ser distinta a la hora de entrada.'
    );
  }

  const elapsedMinutes =
    exitMinutes > entryMinutes
      ? exitMinutes - entryMinutes
      : 24 * 60 - entryMinutes + exitMinutes;

  return Math.round((elapsedMinutes / 60) * 100) / 100;
}

const PAYOUT_COLUMNS_SQL = `
  id,
  shift_id,
  worker_name,
  role_label,
  amount_cop,
  (amount_cop - COALESCE(tip_amount_cop, 0)) AS base_amount_cop,
  source_method,
  payment_channel,
  entry_time,
  exit_time,
  worked_hours,
  hourly_rate_cop,
  notes,
  COALESCE(tip_amount_cop, 0) AS tip_amount_cop,
  tip_distribution_id,
  created_at
`;

export async function createWorkerPayout(
  db: PosDatabase,
  input: CreateWorkerPayoutInput
): Promise<WorkerPayoutRow> {
  if (typeof input.worker_name !== 'string' || input.worker_name.trim().length < 2) {
    throw new AppError(
      400,
      'INVALID_WORKER_NAME',
      'Ingresa el nombre del trabajador (mínimo 2 caracteres).'
    );
  }

  const cleanName = input.worker_name.trim();
  if (cleanName.length > 80) {
    throw new AppError(
      400,
      'WORKER_NAME_TOO_LONG',
      'El nombre del trabajador no puede superar los 80 caracteres.'
    );
  }

  let roleLabel: string | null = null;
  if (input.role_label !== undefined && input.role_label !== null) {
    if (typeof input.role_label !== 'string') {
      throw new AppError(400, 'INVALID_WORKER_ROLE', 'El cargo del trabajador debe ser texto.');
    }
    const trimmedRole = input.role_label.trim();
    if (trimmedRole.length > 40) {
      throw new AppError(
        400,
        'WORKER_ROLE_TOO_LONG',
        'El cargo del trabajador no puede superar los 40 caracteres.'
      );
    }
    roleLabel = trimmedRole.length > 0 ? trimmedRole : null;
  }

  let entryTime: string | null = null;
  if (input.entry_time !== undefined && input.entry_time !== null && input.entry_time !== '') {
    if (typeof input.entry_time !== 'string' || !HH_MM_REGEX.test(input.entry_time.trim())) {
      throw new AppError(
        400,
        'INVALID_ENTRY_TIME',
        'La hora de entrada debe estar en formato HH:mm.'
      );
    }
    entryTime = input.entry_time.trim();
  }

  let exitTime: string | null = null;
  if (input.exit_time !== undefined && input.exit_time !== null && input.exit_time !== '') {
    if (typeof input.exit_time !== 'string' || !HH_MM_REGEX.test(input.exit_time.trim())) {
      throw new AppError(
        400,
        'INVALID_EXIT_TIME',
        'La hora de salida debe estar en formato HH:mm.'
      );
    }
    exitTime = input.exit_time.trim();
  }

  if ((entryTime && !exitTime) || (!entryTime && exitTime)) {
    throw new AppError(
      400,
      'INCOMPLETE_TIME_RANGE',
      'Debes indicar tanto la hora de entrada como la hora de salida.'
    );
  }

  let workedHours: number | null = null;
  if (entryTime && exitTime) {
    workedHours = computeExactWorkedHours(entryTime, exitTime);
  } else if (input.worked_hours !== undefined && input.worked_hours !== null) {
    if (
      typeof input.worked_hours !== 'number' ||
      !Number.isFinite(input.worked_hours) ||
      input.worked_hours <= 0 ||
      input.worked_hours > 24
    ) {
      throw new AppError(
        400,
        'INVALID_WORKED_HOURS',
        'Las horas trabajadas deben ser un número mayor a 0 y menor o igual a 24.'
      );
    }
    workedHours = Math.round(input.worked_hours * 100) / 100;
  }

  let hourlyRateCop: number | null = null;
  if (input.hourly_rate_cop !== undefined && input.hourly_rate_cop !== null) {
    if (
      typeof input.hourly_rate_cop !== 'number' ||
      !Number.isInteger(input.hourly_rate_cop) ||
      input.hourly_rate_cop < 0
    ) {
      throw new AppError(
        400,
        'INVALID_HOURLY_RATE',
        'La tarifa por hora debe ser un entero mayor o igual a 0 en COP.'
      );
    }
    hourlyRateCop = input.hourly_rate_cop > 0 ? input.hourly_rate_cop : null;
  }

  let resolvedAmountCop: number | null = null;
  if (input.amount_cop !== undefined && input.amount_cop !== null) {
    if (
      typeof input.amount_cop !== 'number' ||
      !Number.isInteger(input.amount_cop) ||
      input.amount_cop <= 0
    ) {
      throw new AppError(
        400,
        'INVALID_PAYOUT_AMOUNT',
        'El valor del pago debe ser un entero positivo en pesos colombianos (COP).'
      );
    }
    resolvedAmountCop = input.amount_cop;
  } else if (workedHours !== null && hourlyRateCop !== null && hourlyRateCop > 0) {
    resolvedAmountCop = Math.round(workedHours * hourlyRateCop);
  }

  if (resolvedAmountCop === null || resolvedAmountCop <= 0) {
    throw new AppError(
      400,
      'INVALID_PAYOUT_AMOUNT',
      'El valor del pago debe ser un entero positivo en pesos colombianos (COP).'
    );
  }

  let sourceMethod: ExpenseSourceMethod = 'EFECTIVO';
  if (input.source_method !== undefined && input.source_method !== null) {
    if (
      typeof input.source_method !== 'string' ||
      !(EXPENSE_SOURCE_METHODS as readonly string[]).includes(input.source_method)
    ) {
      throw new AppError(
        400,
        'INVALID_PAYOUT_SOURCE',
        `Origen inválido. Permitidos: ${EXPENSE_SOURCE_METHODS.join(', ')}.`
      );
    }
    sourceMethod = input.source_method as ExpenseSourceMethod;
  }

  let paymentChannel: string | null = null;
  if (input.payment_channel !== undefined && input.payment_channel !== null) {
    if (typeof input.payment_channel !== 'string') {
      throw new AppError(400, 'INVALID_PAYMENT_CHANNEL', 'El canal de pago debe ser texto.');
    }
    const trimmedChannel = input.payment_channel.trim();
    if (trimmedChannel.length > 60) {
      throw new AppError(
        400,
        'PAYMENT_CHANNEL_TOO_LONG',
        'El canal o referencia de pago no puede superar los 60 caracteres.'
      );
    }
    paymentChannel = trimmedChannel.length > 0 ? trimmedChannel : null;
  } else if (
    sourceMethod === 'NEQUI' ||
    sourceMethod === 'TRANSFERENCIA' ||
    sourceMethod === 'DAVIPLATA'
  ) {
    paymentChannel =
      sourceMethod === 'NEQUI'
        ? 'Nequi'
        : sourceMethod === 'DAVIPLATA'
          ? 'Daviplata'
          : 'Transferencia';
  }

  let notes: string | null = null;
  if (input.notes !== undefined && input.notes !== null) {
    if (typeof input.notes !== 'string') {
      throw new AppError(400, 'INVALID_PAYOUT_NOTES', 'Las notas deben ser texto.');
    }
    const trimmedNotes = input.notes.trim();
    if (trimmedNotes.length > 160) {
      throw new AppError(
        400,
        'PAYOUT_NOTES_TOO_LONG',
        'Las notas no pueden superar los 160 caracteres.'
      );
    }
    notes = trimmedNotes.length > 0 ? trimmedNotes : null;
  }

  const finalAmountCop = resolvedAmountCop;

  return db.transaction(async (tx): Promise<WorkerPayoutRow> => {
    const nowIso = new Date().toISOString();
    const activeShift = await getOrOpenActiveShift(tx, nowIso);
    const effectiveChannel = sourceMethod === 'EFECTIVO' ? null : paymentChannel;

    // Si las propinas del turno ya se repartieron antes de registrar el pago base del trabajador,
    // consolidamos pago_base + propina_asignada en el mismo registro del turno (mismo medio de pago).
    const existingTipOnlyRow = await tx.get<WorkerPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS_SQL}
       FROM worker_payouts
       WHERE shift_id = ?
         AND LOWER(worker_name) = LOWER(?)
         AND source_method = ?
         AND tip_distribution_id IS NOT NULL
         AND (amount_cop - COALESCE(tip_amount_cop, 0)) = 0
       ORDER BY id ASC`,
      [activeShift.id, cleanName, sourceMethod]
    );

    if (existingTipOnlyRow) {
      const tipAssignedCop = existingTipOnlyRow.tip_amount_cop ?? 0;
      const combinedTotalCop = finalAmountCop + tipAssignedCop;
      const combinedNotes = notes
        ? appendTipNote(notes, tipAssignedCop)
        : existingTipOnlyRow.notes;

      const updated = await tx.get<WorkerPayoutRow>(
        `UPDATE worker_payouts
         SET role_label = COALESCE(?, role_label),
             amount_cop = ?,
             payment_channel = COALESCE(?, payment_channel),
             entry_time = ?,
             exit_time = ?,
             worked_hours = ?,
             hourly_rate_cop = ?,
             notes = ?
         WHERE id = ?
         RETURNING ${PAYOUT_COLUMNS_SQL}`,
        [
          roleLabel,
          combinedTotalCop,
          effectiveChannel,
          entryTime,
          exitTime,
          workedHours,
          hourlyRateCop,
          combinedNotes,
          existingTipOnlyRow.id,
        ]
      );

      if (!updated) {
        throw new AppError(
          500,
          'WORKER_PAYOUT_CREATE_FAILED',
          'No se pudo consolidar el pago base con la propina del trabajador.'
        );
      }
      return updated;
    }

    const created = await tx.get<WorkerPayoutRow>(
      `INSERT INTO worker_payouts (
         shift_id,
         worker_name,
         role_label,
         amount_cop,
         source_method,
         payment_channel,
         entry_time,
         exit_time,
         worked_hours,
         hourly_rate_cop,
         notes,
         created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING ${PAYOUT_COLUMNS_SQL}`,
      [
        activeShift.id,
        cleanName,
        roleLabel,
        finalAmountCop,
        sourceMethod,
        effectiveChannel,
        entryTime,
        exitTime,
        workedHours,
        hourlyRateCop,
        notes,
        nowIso,
      ]
    );

    if (!created) {
      throw new AppError(
        500,
        'WORKER_PAYOUT_CREATE_FAILED',
        'No se pudo registrar el pago al trabajador.'
      );
    }

    return created;
  });
}

export async function listWorkerPayouts(
  db: DbExecutor,
  options?: { shiftId?: number; date?: string }
): Promise<WorkerPayoutsListDto> {
  let targetShift: CashierShiftRow | null = null;
  if (options?.shiftId !== undefined) {
    targetShift = await getShiftById(db, options.shiftId);
    if (!targetShift) {
      throw new AppError(404, 'SHIFT_NOT_FOUND', 'La jornada solicitada no existe.');
    }
  } else if (!options?.date || options.date.trim().length === 0) {
    targetShift = await getActiveShift(db);
  }

  let payouts: WorkerPayoutRow[];
  if (targetShift) {
    payouts = await db.all<WorkerPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS_SQL}
       FROM worker_payouts
       WHERE shift_id = ?
       ORDER BY created_at DESC, id DESC`,
      [targetShift.id]
    );
  } else {
    const { targetDate, startUtcIso, endUtcIso } = resolveBogotaDayBounds(options?.date);
    payouts = await db.all<WorkerPayoutRow>(
      `SELECT wp.id, wp.shift_id, wp.worker_name, wp.role_label, wp.amount_cop,
              (wp.amount_cop - COALESCE(wp.tip_amount_cop, 0)) AS base_amount_cop,
              wp.source_method, wp.payment_channel, wp.entry_time, wp.exit_time,
              wp.worked_hours, wp.hourly_rate_cop, wp.notes,
              COALESCE(wp.tip_amount_cop, 0) AS tip_amount_cop,
              wp.tip_distribution_id, wp.created_at
       FROM worker_payouts wp
       LEFT JOIN cashier_shifts cs ON cs.id = wp.shift_id
       WHERE cs.business_date = ?
          OR (wp.shift_id IS NULL AND wp.created_at >= ? AND wp.created_at < ?)
       ORDER BY wp.created_at DESC, wp.id DESC`,
      [targetDate, startUtcIso, endUtcIso]
    );
  }

  const totalPayoutsCop = payouts.reduce((sum, p) => sum + p.amount_cop, 0);
  const totalTipPayoutsCop = payouts.reduce((sum, p) => sum + (p.tip_amount_cop ?? 0), 0);
  const totalBasePayoutsCop = Math.max(0, totalPayoutsCop - totalTipPayoutsCop);
  const cashPayoutsCop = payouts
    .filter((p) => p.source_method === 'EFECTIVO')
    .reduce((sum, p) => sum + p.amount_cop, 0);

  return {
    shift: targetShift,
    total_payouts_cop: totalPayoutsCop,
    total_base_payouts_cop: totalBasePayoutsCop,
    total_tip_payouts_cop: totalTipPayoutsCop,
    cash_payouts_cop: cashPayoutsCop,
    payouts,
  };
}

export async function deleteWorkerPayout(
  db: PosDatabase,
  payoutId: number
): Promise<{ deleted_id: number }> {
  if (!Number.isInteger(payoutId) || payoutId <= 0) {
    throw new AppError(400, 'INVALID_PAYOUT_ID', 'ID de pago inválido.');
  }

  return db.transaction(async (tx): Promise<{ deleted_id: number }> => {
    const payout = await tx.get<WorkerPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS_SQL}
       FROM worker_payouts
       WHERE id = ?`,
      [payoutId]
    );

    if (!payout) {
      throw new AppError(404, 'WORKER_PAYOUT_NOT_FOUND', 'El pago indicado no existe.');
    }

    if (payout.shift_id !== null) {
      const shift = await tx.get<{ status: 'OPEN' | 'CLOSED' }>(
        `SELECT status FROM cashier_shifts WHERE id = ?`,
        [payout.shift_id]
      );

      if (shift && shift.status === 'CLOSED') {
        throw new AppError(
          409,
          'SHIFT_ALREADY_CLOSED',
          'No se puede eliminar un pago de una jornada de caja que ya fue cerrada.'
        );
      }
    }

    if (payout.tip_distribution_id != null) {
      throw new AppError(
        409,
        'PAYOUT_HAS_DISTRIBUTED_TIPS',
        'No se puede eliminar un pago que ya incluye reparto auditado de propinas.'
      );
    }

    await tx.run(`DELETE FROM worker_payouts WHERE id = ?`, [payoutId]);
    return { deleted_id: payoutId };
  });
}

export interface TipDistributionRecipientInput {
  payout_id?: unknown;
  worker_name?: unknown;
  role_label?: unknown;
}

export interface DistributeShiftTipsInput {
  shift_id?: unknown;
  workers?: unknown;
  source_method?: unknown;
  payment_channel?: unknown;
}

export interface TipDistributionRecipientDto {
  payout_id: number;
  worker_name: string;
  role_label: string | null;
  base_amount_cop?: number;
  tip_share_cop: number;
  total_paid_cop?: number;
}

export interface ShiftTipDistributionDto {
  id: number;
  shift_id: number;
  total_tips_cop: number;
  pending_tips_cop: number;
  workers_count: number;
  share_per_worker_cop: number;
  distributed_total_cop: number;
  remainder_cop: number;
  source_method: ExpenseSourceMethod;
  payment_channel: string | null;
  recipients: TipDistributionRecipientDto[];
  distributed_at: string;
}

export interface DistributeShiftTipsResultDto {
  distribution: ShiftTipDistributionDto;
  updated_payouts: WorkerPayoutRow[];
}

export async function getShiftTipDistribution(
  db: DbExecutor,
  shiftId: number
): Promise<ShiftTipDistributionDto | null> {
  const row = await db.get<{
    id: number;
    shift_id: number;
    total_tips_cop: number;
    workers_count: number;
    share_per_worker_cop: number;
    distributed_total_cop: number;
    remainder_cop: number;
    source_method: ExpenseSourceMethod;
    payment_channel: string | null;
    recipients_snapshot_json: string;
    distributed_at: string;
    current_total_tips_cop: number;
  }>(
    `SELECT id, shift_id, total_tips_cop, workers_count, share_per_worker_cop,
            distributed_total_cop, remainder_cop, source_method, payment_channel,
            recipients_snapshot_json, distributed_at,
            (SELECT COALESCE(SUM(service_tip_cop), 0)
             FROM table_sessions
             WHERE status = 'PAID' AND shift_id = ?) AS current_total_tips_cop
     FROM shift_tip_distributions
     WHERE shift_id = ?`,
    [shiftId, shiftId]
  );

  if (!row) {
    return null;
  }

  let recipients: TipDistributionRecipientDto[] = [];
  try {
    const parsed = JSON.parse(row.recipients_snapshot_json) as unknown;
    if (Array.isArray(parsed)) {
      recipients = parsed as TipDistributionRecipientDto[];
    }
  } catch {
    recipients = [];
  }

  return {
    id: row.id,
    shift_id: row.shift_id,
    total_tips_cop: row.current_total_tips_cop,
    pending_tips_cop: Math.max(0, row.current_total_tips_cop - row.distributed_total_cop),
    workers_count: row.workers_count,
    share_per_worker_cop: row.share_per_worker_cop,
    distributed_total_cop: row.distributed_total_cop,
    remainder_cop: row.remainder_cop,
    source_method: row.source_method,
    payment_channel: row.payment_channel,
    recipients,
    distributed_at: row.distributed_at,
  };
}

/**
 * Reparte exactamente el 100% de las propinas en COP enteros entre N trabajadores sin perder pesos:
 * cada trabajador recibe `Math.floor(total / N)` y los primeros `total % N` reciben `+$1` COP.
 */
export function computeEqualTipShares(
  totalTipsCop: number,
  workersCount: number
): {
  baseShareCop: number;
  remainderAssignedCop: number;
  shares: number[];
} {
  const baseShareCop = Math.floor(totalTipsCop / workersCount);
  const remainderAssignedCop = totalTipsCop - baseShareCop * workersCount;
  const shares = Array.from({ length: workersCount }, (_, idx) =>
    baseShareCop + (idx < remainderAssignedCop ? 1 : 0)
  );
  return { baseShareCop, remainderAssignedCop, shares };
}

function appendTipNote(existingNotes: string | null, shareCop: number): string {
  const formatted = shareCop.toLocaleString('es-CO');
  const tag = `Propina turno: +$${formatted}`;
  if (!existingNotes || existingNotes.trim().length === 0) {
    return tag;
  }
  const combined = `${existingNotes.trim()} · ${tag}`;
  return combined.length <= 160 ? combined : combined.slice(0, 160);
}

export async function distributeShiftTipsEqually(
  db: PosDatabase,
  input: DistributeShiftTipsInput
): Promise<DistributeShiftTipsResultDto> {
  let explicitShiftId: number | null = null;
  if (input.shift_id !== undefined && input.shift_id !== null) {
    if (
      typeof input.shift_id !== 'number' ||
      !Number.isInteger(input.shift_id) ||
      input.shift_id <= 0
    ) {
      throw new AppError(400, 'INVALID_SHIFT_ID', 'shift_id debe ser un entero positivo.');
    }
    explicitShiftId = input.shift_id;
  }

  if (!Array.isArray(input.workers) || input.workers.length === 0 || input.workers.length > 100) {
    throw new AppError(
      400,
      'INVALID_TIP_WORKERS',
      'Selecciona entre 1 y 100 trabajadores registrados para repartir las propinas.'
    );
  }

  const normalizedWorkers: Array<{
    payoutId: number;
    workerName: string;
    roleLabel: string | null;
  }> = [];

  const suppliedPayoutIds = new Set<number>();
  for (const raw of input.workers as TipDistributionRecipientInput[]) {
    if (!raw || typeof raw !== 'object') {
      throw new AppError(400, 'INVALID_TIP_WORKER_ENTRY', 'Trabajador inválido.');
    }
    if (typeof raw.worker_name !== 'string' || raw.worker_name.trim().length < 2) {
      throw new AppError(
        400,
        'INVALID_WORKER_NAME',
        'Cada trabajador debe tener un nombre válido (mínimo 2 caracteres).'
      );
    }
    const cleanName = raw.worker_name.trim().slice(0, 80);
    const roleLabel =
      typeof raw.role_label === 'string' && raw.role_label.trim().length > 0
        ? raw.role_label.trim().slice(0, 40)
        : null;
    if (
      typeof raw.payout_id !== 'number' ||
      !Number.isInteger(raw.payout_id) ||
      raw.payout_id <= 0 ||
      suppliedPayoutIds.has(raw.payout_id)
    ) {
      throw new AppError(
        400,
        'INVALID_PAYOUT_ID',
        'Cada trabajador debe corresponder a un pago registrado único.'
      );
    }
    suppliedPayoutIds.add(raw.payout_id);

    normalizedWorkers.push({ payoutId: raw.payout_id, workerName: cleanName, roleLabel });
  }

  let sourceMethod: ExpenseSourceMethod = 'EFECTIVO';
  if (input.source_method !== undefined && input.source_method !== null) {
    if (
      typeof input.source_method !== 'string' ||
      !(EXPENSE_SOURCE_METHODS as readonly string[]).includes(input.source_method)
    ) {
      throw new AppError(
        400,
        'INVALID_PAYOUT_SOURCE',
        `Origen inválido. Permitidos: ${EXPENSE_SOURCE_METHODS.join(', ')}.`
      );
    }
    sourceMethod = input.source_method as ExpenseSourceMethod;
  }

  let paymentChannel: string | null = null;
  if (
    sourceMethod !== 'EFECTIVO' &&
    typeof input.payment_channel === 'string' &&
    input.payment_channel.trim().length > 0
  ) {
    paymentChannel = input.payment_channel.trim().slice(0, 60);
  }

  return db.transaction(async (tx): Promise<DistributeShiftTipsResultDto> => {
    const targetShift =
      explicitShiftId !== null ? await getShiftById(tx, explicitShiftId) : await getActiveShift(tx);

    if (!targetShift) {
      throw new AppError(
        404,
        'SHIFT_NOT_FOUND',
        'No se encontró la jornada de caja para repartir las propinas.'
      );
    }

    const registeredPayouts = await tx.all<WorkerPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS_SQL}
       FROM worker_payouts
       WHERE shift_id = ?
         AND (amount_cop - COALESCE(tip_amount_cop, 0)) > 0
       ORDER BY id ASC`,
      [targetShift.id]
    );
    const registeredWorkers = new Map<string, WorkerPayoutRow>();
    for (const payout of registeredPayouts) {
      const key = payout.worker_name.trim().toLocaleLowerCase();
      if (key.length > 0 && !registeredWorkers.has(key)) {
        registeredWorkers.set(key, payout);
      }
    }
    if (registeredWorkers.size === 0) {
      throw new AppError(
        400,
        'NO_REGISTERED_WORKERS',
        'Registra al menos un pago base de trabajador antes de repartir las propinas.'
      );
    }

    const existingDist = await tx.get<{
      id: number;
      distributed_total_cop: number;
    }>(
      `SELECT id, distributed_total_cop
       FROM shift_tip_distributions
       WHERE shift_id = ?`,
      [targetShift.id]
    );

    const tipSumRow = await tx.get<{ total_tips_cop: number }>(
      `SELECT COALESCE(SUM(service_tip_cop), 0) AS total_tips_cop
       FROM table_sessions
       WHERE status = 'PAID'
         AND shift_id = ?`,
      [targetShift.id]
    );

    const totalTipsCop = tipSumRow?.total_tips_cop ?? 0;
    if (totalTipsCop <= 0) {
      throw new AppError(
        400,
        'NO_TIPS_TO_DISTRIBUTE',
        'No hay propinas acumuladas en esta jornada para repartir.'
      );
    }

    const priorDistributedCop = existingDist?.distributed_total_cop ?? 0;
    const pendingTipsCop = Math.max(0, totalTipsCop - priorDistributedCop);
    if (pendingTipsCop === 0) {
      throw new AppError(
        409,
        'NO_PENDING_TIPS',
        'No hay propinas nuevas pendientes de repartir en esta jornada.'
      );
    }

    const requestedWorkerKeys = new Set<string>();
    for (const worker of normalizedWorkers) {
      const payout = registeredPayouts.find((candidate) => candidate.id === worker.payoutId);
      const key = worker.workerName.trim().toLocaleLowerCase();
      if (
        !payout ||
        key !== payout.worker_name.trim().toLocaleLowerCase() ||
        !registeredWorkers.has(key) ||
        requestedWorkerKeys.has(key)
      ) {
        throw new AppError(
          400,
          'UNREGISTERED_TIP_WORKER',
          'El reparto solo puede incluir trabajadores con un pago base registrado en esta jornada.'
        );
      }
      requestedWorkerKeys.add(key);
    }
    if (requestedWorkerKeys.size !== registeredWorkers.size) {
      throw new AppError(
        400,
        'INCOMPLETE_TIP_WORKERS',
        'Incluye a todos los trabajadores registrados para repartir las propinas.'
      );
    }

    const workersCount = normalizedWorkers.length;
    const {
      baseShareCop: sharePerWorkerCop,
      remainderAssignedCop: remainderCop,
      shares,
    } = computeEqualTipShares(pendingTipsCop, workersCount);
    if (sharePerWorkerCop <= 0) {
      throw new AppError(
        400,
        'TIP_SHARE_TOO_SMALL',
        'El acumulado de propinas no alcanza para repartir al menos $1 COP por trabajador.'
      );
    }

    const distributedTotalCop = priorDistributedCop + pendingTipsCop;
    const nowIso = new Date().toISOString();

    let distId = existingDist?.id;
    if (distId === undefined) {
      const distInserted = await tx.get<{ id: number }>(
        `INSERT INTO shift_tip_distributions (
           shift_id,
           total_tips_cop,
           workers_count,
           share_per_worker_cop,
           distributed_total_cop,
           remainder_cop,
           source_method,
           payment_channel,
           recipients_snapshot_json,
           distributed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [
          targetShift.id,
          totalTipsCop,
          workersCount,
          sharePerWorkerCop,
          distributedTotalCop,
          remainderCop,
          sourceMethod,
          paymentChannel,
          '[]',
          nowIso,
        ]
      );
      if (!distInserted) {
        throw new AppError(500, 'TIP_DISTRIBUTION_FAILED', 'No se pudo registrar el reparto de propinas.');
      }
      distId = distInserted.id;
    }

    const recipientsSnapshot: TipDistributionRecipientDto[] = [];
    const updatedPayouts: WorkerPayoutRow[] = [];
    const usedPayoutIds = new Set<number>();

    for (let idx = 0; idx < normalizedWorkers.length; idx++) {
      const worker = normalizedWorkers[idx]!;
      const workerShareCop = shares[idx] ?? sharePerWorkerCop;
      let existingPayout: WorkerPayoutRow | undefined;

      if (!usedPayoutIds.has(worker.payoutId)) {
        const byId = await tx.get<WorkerPayoutRow>(
          `SELECT ${PAYOUT_COLUMNS_SQL}
           FROM worker_payouts
           WHERE id = ? AND shift_id = ?`,
          [worker.payoutId, targetShift.id]
        );
        if (
          byId &&
          byId.source_method === sourceMethod &&
          byId.worker_name.trim().toLocaleLowerCase() ===
            worker.workerName.trim().toLocaleLowerCase() &&
          (byId.amount_cop - (byId.tip_amount_cop ?? 0) > 0 ||
            byId.tip_distribution_id === distId)
        ) {
          existingPayout = byId;
        }
      }

      if (!existingPayout) {
        const candidates = await tx.all<WorkerPayoutRow>(
          `SELECT ${PAYOUT_COLUMNS_SQL}
           FROM worker_payouts
           WHERE shift_id = ?
             AND LOWER(worker_name) = LOWER(?)
             AND source_method = ?
             AND ((amount_cop - COALESCE(tip_amount_cop, 0)) > 0
                  OR tip_distribution_id = ?)
           ORDER BY CASE WHEN tip_distribution_id = ? THEN 0 ELSE 1 END, id ASC`,
          [targetShift.id, worker.workerName, sourceMethod, distId, distId]
        );
        existingPayout = candidates.find((c) => !usedPayoutIds.has(c.id));
      }

      let finalPayoutId: number;
      if (existingPayout) {
        usedPayoutIds.add(existingPayout.id);
        const nextAmount = existingPayout.amount_cop + workerShareCop;
        const nextTip = (existingPayout.tip_amount_cop ?? 0) + workerShareCop;
        const nextNotes = appendTipNote(existingPayout.notes, workerShareCop);

        await tx.run(
          `UPDATE worker_payouts
           SET amount_cop = ?,
               tip_amount_cop = ?,
               tip_distribution_id = ?,
               notes = ?
           WHERE id = ?`,
          [nextAmount, nextTip, distId, nextNotes, existingPayout.id]
        );
        finalPayoutId = existingPayout.id;
      } else {
        const insertedPayout = await tx.get<{ id: number }>(
          `INSERT INTO worker_payouts (
             shift_id,
             worker_name,
             role_label,
             amount_cop,
             source_method,
             payment_channel,
             notes,
             tip_amount_cop,
             tip_distribution_id,
             created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
          [
            targetShift.id,
            worker.workerName,
            worker.roleLabel,
            workerShareCop,
            sourceMethod,
            sourceMethod === 'EFECTIVO' ? null : paymentChannel,
            'Reparto equitativo de propinas',
            workerShareCop,
            distId,
            nowIso,
          ]
        );
        if (!insertedPayout) {
          throw new AppError(500, 'WORKER_PAYOUT_CREATE_FAILED', 'Error creando pago de propina.');
        }
        finalPayoutId = insertedPayout.id;
        usedPayoutIds.add(finalPayoutId);
      }

      const refreshed = await tx.get<WorkerPayoutRow>(
        `SELECT ${PAYOUT_COLUMNS_SQL}
         FROM worker_payouts
         WHERE id = ?`,
        [finalPayoutId]
      );

      if (refreshed) {
        updatedPayouts.push(refreshed);
        const tipTotalOnRow = refreshed.tip_amount_cop ?? workerShareCop;
        recipientsSnapshot.push({
          payout_id: refreshed.id,
          worker_name: refreshed.worker_name,
          role_label: refreshed.role_label,
          base_amount_cop: Math.max(0, refreshed.amount_cop - tipTotalOnRow),
          tip_share_cop: workerShareCop,
          total_paid_cop: refreshed.amount_cop,
        });
      }
    }

    await tx.run(
      `UPDATE shift_tip_distributions
       SET total_tips_cop = ?,
           workers_count = ?,
           share_per_worker_cop = ?,
           distributed_total_cop = ?,
           remainder_cop = ?,
           source_method = ?,
           payment_channel = ?,
           recipients_snapshot_json = ?,
           distributed_at = ?
       WHERE id = ?`,
      [
        totalTipsCop,
        workersCount,
        sharePerWorkerCop,
        distributedTotalCop,
        remainderCop,
        sourceMethod,
        paymentChannel,
        JSON.stringify(recipientsSnapshot),
        nowIso,
        distId,
      ]
    );

    return {
      distribution: {
        id: distId,
        shift_id: targetShift.id,
        total_tips_cop: totalTipsCop,
        pending_tips_cop: 0,
        workers_count: workersCount,
        share_per_worker_cop: sharePerWorkerCop,
        distributed_total_cop: distributedTotalCop,
        remainder_cop: remainderCop,
        source_method: sourceMethod,
        payment_channel: paymentChannel,
        recipients: recipientsSnapshot,
        distributed_at: nowIso,
      },
      updated_payouts: updatedPayouts,
    };
  });
}
