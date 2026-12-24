import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  mapMethodToUnifiedGroup,
  PAYMENT_METHODS,
  UNIFIED_PAYMENT_GROUPS,
  type CashierShiftRow,
  type ItemCancellationRow,
  type OrderItemRow,
  type PaymentMethod,
  type PaymentRow,
  type TableSessionRow,
  type UnifiedPaymentGroup,
} from '../types';
import {
  getActiveShift,
  getInheritedBaseInfo,
  getOrOpenActiveShift,
  getShiftById,
  mapShiftRowToDto,
  type CashierShiftDto,
  type InheritedBaseInfoDto,
} from './shiftService';
import { formatTableLabel } from './tableService';
import {
  getShiftTipDistribution,
  type ShiftTipDistributionDto,
} from './workerPayoutService';

export interface SinglePaymentEntryInput {
  idempotency_key?: unknown;
  method?: unknown;
  amount_cop?: unknown;
  cash_received_cop?: unknown;
  payer_label?: unknown;
  payment_channel?: unknown;
}

export interface PaySessionInput {
  idempotency_key?: unknown;
  payments?: unknown;
  method?: unknown;
  amount_cop?: unknown;
  cash_received_cop?: unknown;
  payment_channel?: unknown;
  close_session?: unknown;
  service_tip_cop?: unknown;
}

interface NormalizedPaymentEntry {
  rowIdempotencyKey: string;
  method: PaymentMethod;
  amountCop: number;
  cashReceivedCop: number;
  changeCop: number;
  payerLabel: string | null;
  paymentChannel: string | null;
}

export interface PaySessionResultDto {
  idempotent_replay: boolean;
  session: {
    id: number;
    table_number: number;
    status: TableSessionRow['status'];
    opened_at: string;
    closed_at: string | null;
    total_cop: number;
    service_tip_cop: number;
    ticket_number: number | null;
  };
  payments: PaymentRow[];
  all_session_payments: PaymentRow[];
  total_paid_cop: number;
  remaining_cop: number;
  total_change_cop: number;
}

function normalizePaymentEntries(input: PaySessionInput): {
  requestKey: string;
  closeSession: boolean;
  entries: NormalizedPaymentEntry[];
} {
  if (typeof input.idempotency_key !== 'string' || input.idempotency_key.trim().length === 0) {
    throw new AppError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Se requiere un idempotency_key válido para procesar el pago.'
    );
  }

  const requestKey = input.idempotency_key.trim();

  if (input.close_session !== undefined && typeof input.close_session !== 'boolean') {
    throw new AppError(400, 'INVALID_CLOSE_SESSION_FLAG', 'close_session debe ser booleano.');
  }
  const closeSession = input.close_session ?? true;

  let rawList: SinglePaymentEntryInput[];
  if (input.payments !== undefined) {
    if (!Array.isArray(input.payments) || input.payments.length === 0) {
      throw new AppError(
        400,
        'EMPTY_PAYMENTS',
        'Debe proporcionar al menos un método de pago en la lista payments.'
      );
    }
    rawList = input.payments as SinglePaymentEntryInput[];
  } else if (input.method !== undefined || input.amount_cop !== undefined) {
    rawList = [
      {
        method: input.method,
        amount_cop: input.amount_cop,
        cash_received_cop: input.cash_received_cop,
        payment_channel: input.payment_channel,
      },
    ];
  } else {
    throw new AppError(
      400,
      'MISSING_PAYMENT_DATA',
      'Debe enviar la lista payments o un objeto de pago con method y amount_cop.'
    );
  }

  const entries: NormalizedPaymentEntry[] = rawList.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new AppError(400, 'INVALID_PAYMENT_ENTRY', 'Entrada de pago inválida.');
    }

    if (
      typeof raw.method !== 'string' ||
      !(PAYMENT_METHODS as readonly string[]).includes(raw.method)
    ) {
      throw new AppError(
        400,
        'INVALID_PAYMENT_METHOD',
        `Método de pago inválido. Métodos permitidos: ${PAYMENT_METHODS.join(', ')}.`
      );
    }

    const method = raw.method as PaymentMethod;

    if (
      typeof raw.amount_cop !== 'number' ||
      !Number.isInteger(raw.amount_cop) ||
      raw.amount_cop <= 0
    ) {
      throw new AppError(
        400,
        'INVALID_AMOUNT_COP',
        'amount_cop debe ser un número entero positivo en pesos colombianos.'
      );
    }

    const amountCop = raw.amount_cop;
    let cashReceivedCop = amountCop;
    let changeCop = 0;

    if (method === 'EFECTIVO') {
      if (raw.cash_received_cop !== undefined && raw.cash_received_cop !== null) {
        if (
          typeof raw.cash_received_cop !== 'number' ||
          !Number.isInteger(raw.cash_received_cop)
        ) {
          throw new AppError(
            400,
            'INVALID_CASH_RECEIVED',
            'cash_received_cop debe ser un número entero en pesos colombianos.'
          );
        }
        if (raw.cash_received_cop < amountCop) {
          throw new AppError(
            400,
            'INSUFFICIENT_CASH_RECEIVED',
            `El efectivo recibido (${raw.cash_received_cop} COP) es menor al monto a cubrir en efectivo (${amountCop} COP).`
          );
        }
        cashReceivedCop = raw.cash_received_cop;
        changeCop = cashReceivedCop - amountCop;
      }
    } else if (
      raw.cash_received_cop !== undefined &&
      raw.cash_received_cop !== null &&
      raw.cash_received_cop !== amountCop &&
      raw.cash_received_cop !== 0
    ) {
      throw new AppError(
        400,
        'INVALID_NON_CASH_RECEIVED',
        `El método ${method} no admite efectivo recibido distinto al monto cobrado ni devuelta.`
      );
    }

    const customSubKey =
      typeof raw.idempotency_key === 'string' && raw.idempotency_key.trim().length > 0
        ? raw.idempotency_key.trim()
        : rawList.length === 1
          ? requestKey
          : `${requestKey}:${index}`;

    const payerLabel =
      typeof raw.payer_label === 'string' && raw.payer_label.trim().length > 0
        ? raw.payer_label.trim().slice(0, 220)
        : null;

    if (
      raw.payment_channel !== undefined &&
      raw.payment_channel !== null &&
      typeof raw.payment_channel !== 'string'
    ) {
      throw new AppError(
        400,
        'INVALID_PAYMENT_CHANNEL',
        'payment_channel debe ser texto válido.'
      );
    }

    let paymentChannel =
      typeof raw.payment_channel === 'string' && raw.payment_channel.trim().length > 0
        ? raw.payment_channel.trim().slice(0, 60)
        : null;

    if (method === 'EFECTIVO' || method === 'TARJETA') {
      paymentChannel = null;
    } else if (paymentChannel === null) {
      if (method === 'NEQUI') paymentChannel = 'Nequi';
      else if (method === 'TRANSFERENCIA') paymentChannel = 'Transferencia';
      else if (method === 'DAVIPLATA') paymentChannel = 'Daviplata';
    }

    return {
      rowIdempotencyKey: customSubKey,
      method,
      amountCop,
      cashReceivedCop,
      changeCop,
      payerLabel,
      paymentChannel,
    };
  });

  const seenKeys = new Set<string>();
  for (const entry of entries) {
    if (seenKeys.has(entry.rowIdempotencyKey)) {
      throw new AppError(
        400,
        'DUPLICATE_SUB_IDEMPOTENCY_KEY',
        'No se permiten llaves de idempotencia repetidas dentro del mismo arreglo de pagos.'
      );
    }
    seenKeys.add(entry.rowIdempotencyKey);
  }

  return { requestKey, closeSession, entries };
}

async function buildPaymentReceipt(
  db: DbExecutor,
  sessionId: number,
  requestPayments: PaymentRow[],
  idempotentReplay: boolean
): Promise<PaySessionResultDto> {
  const session = await db.get<TableSessionRow>(
    `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, service_tip_cop, ticket_number
     FROM table_sessions
     WHERE id = ?`,
    [sessionId]
  );

  if (!session) {
    throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión no existe.');
  }

  const allSessionPayments = await db.all<PaymentRow>(
    `SELECT id, session_id, idempotency_key, request_key, method,
            amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
     FROM payments
     WHERE session_id = ?
     ORDER BY id ASC`,
    [sessionId]
  );

  const totalPaidCop = allSessionPayments.reduce((acc, row) => acc + row.amount_cop, 0);
  const totalChangeCop = requestPayments.reduce((acc, row) => acc + row.change_cop, 0);

  return {
    idempotent_replay: idempotentReplay,
    session: {
      id: session.id,
      table_number: session.table_number,
      status: session.status,
      opened_at: session.opened_at,
      closed_at: session.closed_at,
      total_cop: session.total_cop,
      service_tip_cop: session.service_tip_cop ?? 0,
      ticket_number: session.ticket_number ?? null,
    },
    payments: requestPayments,
    all_session_payments: allSessionPayments,
    total_paid_cop: totalPaidCop,
    remaining_cop: Math.max(0, session.total_cop - totalPaidCop),
    total_change_cop: totalChangeCop,
  };
}

export async function paySession(
  db: PosDatabase,
  sessionId: number,
  input: PaySessionInput
): Promise<PaySessionResultDto> {
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new AppError(400, 'INVALID_SESSION_ID', 'ID de sesión inválido.');
  }

  const { requestKey, closeSession, entries } = normalizePaymentEntries(input);

  let requestedServiceTipCop: number | null = null;
  if (input.service_tip_cop !== undefined && input.service_tip_cop !== null) {
    if (
      typeof input.service_tip_cop !== 'number' ||
      !Number.isInteger(input.service_tip_cop) ||
      input.service_tip_cop < 0
    ) {
      throw new AppError(
        400,
        'INVALID_SERVICE_TIP',
        'service_tip_cop debe ser un número entero mayor o igual a 0 en COP.'
      );
    }
    requestedServiceTipCop = input.service_tip_cop;
  }

  return db.transaction(async (tx): Promise<PaySessionResultDto> => {
    const existingByRequest = await tx.all<PaymentRow>(
      `SELECT id, session_id, idempotency_key, request_key, method,
              amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
       FROM payments
       WHERE request_key = ? OR idempotency_key = ?
       ORDER BY id ASC`,
      [requestKey, requestKey]
    );

    if (existingByRequest.length > 0) {
      const targetSessionId = existingByRequest[0]?.session_id;
      if (targetSessionId !== sessionId) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED_ACROSS_SESSIONS',
          'Este idempotency_key ya fue utilizado en otra sesión distinta.'
        );
      }
      return buildPaymentReceipt(tx, sessionId, existingByRequest, true);
    }

    for (const entry of entries) {
      const dupSub = await tx.get<PaymentRow>(
        `SELECT id, session_id, idempotency_key, request_key, method,
                amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
         FROM payments
         WHERE idempotency_key = ?`,
        [entry.rowIdempotencyKey]
      );

      if (dupSub) {
        if (dupSub.session_id !== sessionId) {
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED_ACROSS_SESSIONS',
            'Una llave de pago ya fue utilizada en otra sesión distinta.'
          );
        }
        return buildPaymentReceipt(tx, sessionId, [dupSub], true);
      }
    }

    const session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, service_tip_cop, shift_id, ticket_number
       FROM table_sessions
       WHERE id = ?`,
      [sessionId]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión de mesa indicada no existe.');
    }

    if (session.status === 'PAID') {
      throw new AppError(
        409,
        'SESSION_ALREADY_PAID',
        'Esta cuenta ya fue pagada y cerrada previamente.'
      );
    }

    if (session.status === 'CANCELLED') {
      throw new AppError(
        409,
        'SESSION_CANCELLED',
        'No se puede registrar un pago sobre una sesión cancelada.'
      );
    }

    const itemsSumRow = await tx.get<{ authoritative_total: number; active_count: number }>(
      `SELECT
         COALESCE(SUM(subtotal_cop), 0) AS authoritative_total,
         COUNT(*) AS active_count
       FROM order_items
       WHERE session_id = ?
         AND prep_status != 'CANCELLED'`,
      [sessionId]
    );

    const itemsSubtotalCop = itemsSumRow?.authoritative_total ?? 0;
    const activeCount = itemsSumRow?.active_count ?? 0;

    if (activeCount === 0 || itemsSubtotalCop <= 0) {
      throw new AppError(
        400,
        'EMPTY_BILL',
        'No se puede cobrar una cuenta sin ítems activos por pagar.'
      );
    }

    const effectiveServiceTipCop =
      requestedServiceTipCop !== null
        ? requestedServiceTipCop
        : (session.service_tip_cop ?? 0);
    const authoritativeTotalCop = itemsSubtotalCop + effectiveServiceTipCop;

    const alreadyPaidRow = await tx.get<{ paid_cop: number }>(
      `SELECT COALESCE(SUM(amount_cop), 0) AS paid_cop
       FROM payments
       WHERE session_id = ?`,
      [sessionId]
    );

    const alreadyPaidCop = alreadyPaidRow?.paid_cop ?? 0;
    const incomingAmountCop = entries.reduce((acc, e) => acc + e.amountCop, 0);
    const projectedPaidCop = alreadyPaidCop + incomingAmountCop;

    if (projectedPaidCop > authoritativeTotalCop) {
      throw new AppError(
        400,
        'OVERPAYMENT_NOT_ALLOWED',
        `El pago supera el saldo de la cuenta. Total cuenta: ${authoritativeTotalCop} COP, pagado + nuevo: ${projectedPaidCop} COP.`
      );
    }

    if (closeSession && projectedPaidCop < authoritativeTotalCop) {
      const missingCop = authoritativeTotalCop - projectedPaidCop;
      throw new AppError(
        400,
        'INCOMPLETE_PAYMENT',
        `Pago insuficiente para cerrar la cuenta. Faltan ${missingCop} COP.`
      );
    }

    const nowIso = new Date().toISOString();
    const insertedPayments: PaymentRow[] = [];

    for (const entry of entries) {
      const inserted = await tx.get<PaymentRow>(
        `INSERT INTO payments (
           session_id,
           idempotency_key,
           request_key,
           method,
           amount_cop,
           cash_received_cop,
           change_cop,
           payer_label,
           payment_channel,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id, session_id, idempotency_key, request_key, method,
                   amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at`,
        [
          sessionId,
          entry.rowIdempotencyKey,
          requestKey,
          entry.method,
          entry.amountCop,
          entry.cashReceivedCop,
          entry.changeCop,
          entry.payerLabel,
          entry.paymentChannel,
          nowIso,
        ]
      );
      if (!inserted) {
        throw new AppError(500, 'PAYMENT_READ_ERROR', 'Error leyendo el pago registrado.');
      }
      insertedPayments.push(inserted);
    }

    const effectiveShiftId = session.shift_id ?? (await getOrOpenActiveShift(tx, nowIso)).id;

    if (projectedPaidCop === authoritativeTotalCop) {
      let assignedTicketNumber = session.ticket_number ?? null;
      if (assignedTicketNumber === null) {
        const seqRow = await tx.get<{ current_value: number }>(
          `UPDATE ticket_sequences
           SET current_value = current_value + 1
           WHERE name = 'INTERNAL_TICKET'
           RETURNING current_value`
        );
        assignedTicketNumber = seqRow?.current_value ?? 1;
      }

      await tx.run(
        `UPDATE table_sessions
         SET status = 'PAID',
             closed_at = ?,
             total_cop = ?,
             service_tip_cop = ?,
             shift_id = ?,
             ticket_number = ?,
             has_cross_station = 0
         WHERE id = ?`,
        [
          nowIso,
          authoritativeTotalCop,
          effectiveServiceTipCop,
          effectiveShiftId,
          assignedTicketNumber,
          sessionId,
        ]
      );

      await tx.run(
        `UPDATE order_batches
         SET has_cross_station = 0
         WHERE session_id = ?`,
        [sessionId]
      );
    } else if (
      session.total_cop !== authoritativeTotalCop ||
      (session.service_tip_cop ?? 0) !== effectiveServiceTipCop ||
      session.shift_id !== effectiveShiftId
    ) {
      await tx.run(
        `UPDATE table_sessions SET total_cop = ?, service_tip_cop = ?, shift_id = ? WHERE id = ?`,
        [authoritativeTotalCop, effectiveServiceTipCop, effectiveShiftId, sessionId]
      );
    }

    return buildPaymentReceipt(tx, sessionId, insertedPayments, false);
  });
}

export interface PaymentMethodSummaryDto {
  method: PaymentMethod;
  total_cop: number;
  transactions_count: number;
  total_cash_received_cop: number;
  total_change_cop: number;
}

export interface UnifiedPaymentSummaryDto {
  group: UnifiedPaymentGroup;
  total_cop: number;
  transactions_count: number;
  total_cash_received_cop: number;
  total_change_cop: number;
}

export interface DailyReportDto {
  date: string;
  timezone: 'America/Bogota';
  shift: CashierShiftDto | null;
  active_shift: CashierShiftDto | null;
  inherited_base: InheritedBaseInfoDto;
  opening_bills_cop: number;
  opening_coins_cop: number;
  opening_base_cop: number;
  inherited_opening_base_cop: number;
  opening_base_confirmed: boolean;
  opening_variance_cop: number;
  opening_variance_note: string | null;
  closing_base_bills_cop: number;
  closing_base_coins_cop: number;
  closing_base_cop: number;
  counted_cash_cop: number | null;
  external_cash_replenishment_cop: number;
  closing_variance_cop: number | null;
  total_collected_cop: number;
  total_service_tips_cop: number;
  total_expenses_cop: number;
  cash_expenses_cop: number;
  total_worker_payouts_cop: number;
  total_worker_base_payouts_cop: number;
  total_worker_tip_payouts_cop: number;
  cash_worker_payouts_cop: number;
  net_cash_sales_cop: number;
  expected_cash_in_drawer_cop: number;
  attended_sessions_count: number;
  tables_served_count: number;
  open_sessions_count: number;
  by_method: Record<PaymentMethod, number>;
  methods_breakdown: PaymentMethodSummaryDto[];
  grouped_by_method: Record<UnifiedPaymentGroup, number>;
  grouped_methods_breakdown: UnifiedPaymentSummaryDto[];
  tip_distribution: ShiftTipDistributionDto | null;
}

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

function getBogotaDateString(now: Date = new Date()): string {
  const bogotaTime = new Date(now.getTime() + BOGOTA_OFFSET_MS);
  return bogotaTime.toISOString().slice(0, 10);
}

function getBogotaUtcBounds(dateStr: string): { startUtcIso: string; endUtcIso: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new AppError(400, 'INVALID_DATE_FORMAT', 'El formato de fecha debe ser YYYY-MM-DD.');
  }

  const startUtcMs = Date.parse(`${dateStr}T00:00:00.000-05:00`);
  if (Number.isNaN(startUtcMs)) {
    throw new AppError(400, 'INVALID_DATE_VALUE', 'Fecha inválida.');
  }

  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  return {
    startUtcIso: new Date(startUtcMs).toISOString(),
    endUtcIso: new Date(endUtcMs).toISOString(),
  };
}

export function resolveBogotaDayBounds(dateQuery?: string): {
  targetDate: string;
  startUtcIso: string;
  endUtcIso: string;
} {
  const targetDate =
    dateQuery && dateQuery.trim().length > 0 ? dateQuery.trim() : getBogotaDateString();
  const { startUtcIso, endUtcIso } = getBogotaUtcBounds(targetDate);
  return { targetDate, startUtcIso, endUtcIso };
}

export async function getDailySalesReport(
  db: DbExecutor,
  dateQuery?: string,
  shiftIdQuery?: number
): Promise<DailyReportDto> {
  const activeShift = await getActiveShift(db);
  const openSessionsRow = await db.get<{ open_count: number }>(
    `SELECT COUNT(*) AS open_count
     FROM table_sessions
     WHERE status = 'OPEN'`
  );

  let targetShift: CashierShiftRow | null = null;
  if (shiftIdQuery !== undefined) {
    if (!Number.isInteger(shiftIdQuery) || shiftIdQuery <= 0) {
      throw new AppError(400, 'INVALID_SHIFT_ID', 'shiftId debe ser un entero positivo.');
    }
    const found = await getShiftById(db, shiftIdQuery);
    if (!found) {
      throw new AppError(404, 'SHIFT_NOT_FOUND', 'La jornada de caja solicitada no existe.');
    }
    targetShift = found;
  } else if (!dateQuery || dateQuery.trim().length === 0) {
    targetShift = activeShift;
  }

  let targetDate: string;
  let sessionsRow: { attended_count: number; total_tips_cop: number } | undefined;
  let expensesRow: { total_expenses_cop: number; cash_expenses_cop: number } | undefined;
  let workerPayoutsRow:
    | {
        total_worker_payouts_cop: number;
        total_worker_tip_payouts_cop: number;
        cash_worker_payouts_cop: number;
      }
    | undefined;
  let openingBillsCop = 0;
  let openingCoinsCop = 0;
  let externalCashReplenishmentCop = 0;
  let methodRows: Array<{
    method: PaymentMethod;
    total_cop: number;
    transactions_count: number;
    total_cash_received_cop: number;
    total_change_cop: number;
  }>;

  if (targetShift) {
    targetDate = targetShift.business_date;
    openingBillsCop = targetShift.opening_bills_cop ?? 0;
    openingCoinsCop = targetShift.opening_coins_cop ?? 0;
    externalCashReplenishmentCop =
      targetShift.external_cash_replenishment_cop ?? 0;

    sessionsRow = await db.get<{ attended_count: number; total_tips_cop: number }>(
      `SELECT
         COUNT(*) AS attended_count,
         COALESCE(SUM(service_tip_cop), 0) AS total_tips_cop
       FROM table_sessions
       WHERE status = 'PAID'
         AND shift_id = ?`,
      [targetShift.id]
    );

    expensesRow = await db.get<{ total_expenses_cop: number; cash_expenses_cop: number }>(
      `SELECT
         COALESCE(SUM(amount_cop), 0) AS total_expenses_cop,
         COALESCE(SUM(CASE WHEN source_method = 'EFECTIVO' THEN amount_cop ELSE 0 END), 0) AS cash_expenses_cop
       FROM cash_expenses
       WHERE shift_id = ?`,
      [targetShift.id]
    );

    workerPayoutsRow = await db.get<{
      total_worker_payouts_cop: number;
      total_worker_tip_payouts_cop: number;
      cash_worker_payouts_cop: number;
    }>(
      `SELECT
         COALESCE(SUM(amount_cop), 0) AS total_worker_payouts_cop,
         COALESCE(SUM(COALESCE(tip_amount_cop, 0)), 0) AS total_worker_tip_payouts_cop,
         COALESCE(SUM(CASE WHEN source_method = 'EFECTIVO' THEN amount_cop ELSE 0 END), 0) AS cash_worker_payouts_cop
       FROM worker_payouts
       WHERE shift_id = ?`,
      [targetShift.id]
    );

    methodRows = await db.all<{
      method: PaymentMethod;
      total_cop: number;
      transactions_count: number;
      total_cash_received_cop: number;
      total_change_cop: number;
    }>(
      `SELECT
         p.method,
         COALESCE(SUM(p.amount_cop), 0) AS total_cop,
         COUNT(p.id) AS transactions_count,
         COALESCE(SUM(p.cash_received_cop), 0) AS total_cash_received_cop,
         COALESCE(SUM(p.change_cop), 0) AS total_change_cop
       FROM payments p
       INNER JOIN table_sessions ts ON ts.id = p.session_id
       WHERE ts.status = 'PAID'
         AND ts.shift_id = ?
       GROUP BY p.method`,
      [targetShift.id]
    );
  } else {
    const resolved = resolveBogotaDayBounds(dateQuery);
    targetDate = resolved.targetDate;

    const baseSumRow = await db.get<{
      bills_cop: number;
      coins_cop: number;
      external_cash_replenishment_cop: number;
    }>(
      `SELECT
         COALESCE(SUM(opening_bills_cop), 0) AS bills_cop,
         COALESCE(SUM(opening_coins_cop), 0) AS coins_cop,
         COALESCE(SUM(external_cash_replenishment_cop), 0) AS external_cash_replenishment_cop
       FROM cashier_shifts
       WHERE business_date = ?`,
      [targetDate]
    );
    openingBillsCop = baseSumRow?.bills_cop ?? 0;
    openingCoinsCop = baseSumRow?.coins_cop ?? 0;
    externalCashReplenishmentCop =
      baseSumRow?.external_cash_replenishment_cop ?? 0;

    sessionsRow = await db.get<{ attended_count: number; total_tips_cop: number }>(
      `SELECT
         COUNT(*) AS attended_count,
         COALESCE(SUM(ts.service_tip_cop), 0) AS total_tips_cop
       FROM table_sessions ts
       LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
       WHERE ts.status = 'PAID'
         AND (
           cs.business_date = ?
           OR (ts.shift_id IS NULL AND ts.closed_at >= ? AND ts.closed_at < ?)
         )`,
      [targetDate, resolved.startUtcIso, resolved.endUtcIso]
    );

    expensesRow = await db.get<{ total_expenses_cop: number; cash_expenses_cop: number }>(
      `SELECT
         COALESCE(SUM(ce.amount_cop), 0) AS total_expenses_cop,
         COALESCE(SUM(CASE WHEN ce.source_method = 'EFECTIVO' THEN ce.amount_cop ELSE 0 END), 0) AS cash_expenses_cop
       FROM cash_expenses ce
       LEFT JOIN cashier_shifts cs ON cs.id = ce.shift_id
       WHERE cs.business_date = ?
          OR (ce.shift_id IS NULL AND ce.created_at >= ? AND ce.created_at < ?)`,
      [targetDate, resolved.startUtcIso, resolved.endUtcIso]
    );

    workerPayoutsRow = await db.get<{
      total_worker_payouts_cop: number;
      total_worker_tip_payouts_cop: number;
      cash_worker_payouts_cop: number;
    }>(
      `SELECT
         COALESCE(SUM(wp.amount_cop), 0) AS total_worker_payouts_cop,
         COALESCE(SUM(COALESCE(wp.tip_amount_cop, 0)), 0) AS total_worker_tip_payouts_cop,
         COALESCE(SUM(CASE WHEN wp.source_method = 'EFECTIVO' THEN wp.amount_cop ELSE 0 END), 0) AS cash_worker_payouts_cop
       FROM worker_payouts wp
       LEFT JOIN cashier_shifts cs ON cs.id = wp.shift_id
       WHERE cs.business_date = ?
          OR (wp.shift_id IS NULL AND wp.created_at >= ? AND wp.created_at < ?)`,
      [targetDate, resolved.startUtcIso, resolved.endUtcIso]
    );

    methodRows = await db.all<{
      method: PaymentMethod;
      total_cop: number;
      transactions_count: number;
      total_cash_received_cop: number;
      total_change_cop: number;
    }>(
      `SELECT
         p.method,
         COALESCE(SUM(p.amount_cop), 0) AS total_cop,
         COUNT(p.id) AS transactions_count,
         COALESCE(SUM(p.cash_received_cop), 0) AS total_cash_received_cop,
         COALESCE(SUM(p.change_cop), 0) AS total_change_cop
       FROM payments p
       INNER JOIN table_sessions ts ON ts.id = p.session_id
       LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
       WHERE ts.status = 'PAID'
         AND (
           cs.business_date = ?
           OR (ts.shift_id IS NULL AND ts.closed_at >= ? AND ts.closed_at < ?)
         )
       GROUP BY p.method`,
      [targetDate, resolved.startUtcIso, resolved.endUtcIso]
    );
  }

  const byMethod: Record<PaymentMethod, number> = {
    EFECTIVO: 0,
    PAGO_DIGITAL: 0,
    TARJETA: 0,
    NEQUI: 0,
    DAVIPLATA: 0,
    TRANSFERENCIA: 0,
  };

  const groupedByMethod: Record<UnifiedPaymentGroup, number> = {
    EFECTIVO: 0,
    PAGO_DIGITAL: 0,
    TARJETA: 0,
  };

  const groupedBreakdownMap = new Map<UnifiedPaymentGroup, UnifiedPaymentSummaryDto>();
  for (const grp of UNIFIED_PAYMENT_GROUPS) {
    groupedBreakdownMap.set(grp, {
      group: grp,
      total_cop: 0,
      transactions_count: 0,
      total_cash_received_cop: 0,
      total_change_cop: 0,
    });
  }

  const breakdownMap = new Map<PaymentMethod, PaymentMethodSummaryDto>();
  for (const method of PAYMENT_METHODS) {
    breakdownMap.set(method, {
      method,
      total_cop: 0,
      transactions_count: 0,
      total_cash_received_cop: 0,
      total_change_cop: 0,
    });
  }

  let totalCollectedCop = 0;
  for (const row of methodRows) {
    byMethod[row.method] = row.total_cop;
    totalCollectedCop += row.total_cop;
    breakdownMap.set(row.method, {
      method: row.method,
      total_cop: row.total_cop,
      transactions_count: row.transactions_count,
      total_cash_received_cop: row.total_cash_received_cop,
      total_change_cop: row.total_change_cop,
    });

    const grp = mapMethodToUnifiedGroup(row.method);
    groupedByMethod[grp] += row.total_cop;
    const prevGrp = groupedBreakdownMap.get(grp)!;
    groupedBreakdownMap.set(grp, {
      group: grp,
      total_cop: prevGrp.total_cop + row.total_cop,
      transactions_count: prevGrp.transactions_count + row.transactions_count,
      total_cash_received_cop:
        prevGrp.total_cash_received_cop + row.total_cash_received_cop,
      total_change_cop: prevGrp.total_change_cop + row.total_change_cop,
    });
  }

  const attendedCount = sessionsRow?.attended_count ?? 0;
  const openingBaseCop = openingBillsCop + openingCoinsCop;
  const totalExpensesCop = expensesRow?.total_expenses_cop ?? 0;
  const cashExpensesCop = expensesRow?.cash_expenses_cop ?? 0;
  const totalWorkerPayoutsCop = workerPayoutsRow?.total_worker_payouts_cop ?? 0;
  const totalWorkerTipPayoutsCop = workerPayoutsRow?.total_worker_tip_payouts_cop ?? 0;
  const totalWorkerBasePayoutsCop = Math.max(
    0,
    totalWorkerPayoutsCop - totalWorkerTipPayoutsCop
  );
  const cashWorkerPayoutsCop = workerPayoutsRow?.cash_worker_payouts_cop ?? 0;
  const netCashSalesCop = byMethod.EFECTIVO - cashExpensesCop - cashWorkerPayoutsCop;
  const expectedCashInDrawerCop =
    openingBaseCop +
    byMethod.EFECTIVO -
    cashExpensesCop -
    cashWorkerPayoutsCop +
    externalCashReplenishmentCop;

  const targetShiftDto = targetShift ? mapShiftRowToDto(targetShift) : null;
  const activeShiftDto = activeShift ? mapShiftRowToDto(activeShift) : null;
  const inheritedBase = await getInheritedBaseInfo(db);
  const tipDistribution = targetShift
    ? await getShiftTipDistribution(db, targetShift.id)
    : null;

  return {
    date: targetDate,
    timezone: 'America/Bogota',
    shift: targetShiftDto,
    active_shift: activeShiftDto,
    inherited_base: inheritedBase,
    opening_bills_cop: openingBillsCop,
    opening_coins_cop: openingCoinsCop,
    opening_base_cop: openingBaseCop,
    inherited_opening_base_cop: targetShiftDto?.inherited_opening_base_cop ?? 0,
    opening_base_confirmed: targetShiftDto?.opening_base_confirmed ?? false,
    opening_variance_cop: targetShiftDto?.opening_variance_cop ?? 0,
    opening_variance_note: targetShiftDto?.opening_variance_note ?? null,
    closing_base_bills_cop: targetShiftDto?.closing_base_bills_cop ?? 0,
    closing_base_coins_cop: targetShiftDto?.closing_base_coins_cop ?? 0,
    closing_base_cop: targetShiftDto?.closing_base_cop ?? 0,
    counted_cash_cop: targetShiftDto?.counted_cash_cop ?? null,
    external_cash_replenishment_cop: externalCashReplenishmentCop,
    closing_variance_cop: targetShiftDto?.closing_variance_cop ?? null,
    total_collected_cop: totalCollectedCop,
    total_service_tips_cop: sessionsRow?.total_tips_cop ?? 0,
    total_expenses_cop: totalExpensesCop,
    cash_expenses_cop: cashExpensesCop,
    total_worker_payouts_cop: totalWorkerPayoutsCop,
    total_worker_base_payouts_cop: totalWorkerBasePayoutsCop,
    total_worker_tip_payouts_cop: totalWorkerTipPayoutsCop,
    cash_worker_payouts_cop: cashWorkerPayoutsCop,
    net_cash_sales_cop: netCashSalesCop,
    expected_cash_in_drawer_cop: expectedCashInDrawerCop,
    attended_sessions_count: attendedCount,
    tables_served_count: attendedCount,
    open_sessions_count: openSessionsRow?.open_count ?? 0,
    by_method: byMethod,
    methods_breakdown: Array.from(breakdownMap.values()),
    grouped_by_method: groupedByMethod,
    grouped_methods_breakdown: Array.from(groupedBreakdownMap.values()),
    tip_distribution: tipDistribution,
  };
}

export interface ClosedSessionHistoryDto {
  session_id: number;
  ticket_number: number | null;
  table_number: number;
  table_label: string;
  opened_at: string;
  closed_at: string | null;
  total_cop: number;
  service_tip_cop: number;
  items: OrderItemRow[];
  payments: PaymentRow[];
}

export interface CancellationHistoryEntryDto extends ItemCancellationRow {
  table_number: number;
  table_label: string;
}

export interface CashierShiftHistoryDto {
  date: string;
  timezone: 'America/Bogota';
  closed_sessions: ClosedSessionHistoryDto[];
  cancellations: CancellationHistoryEntryDto[];
}

export async function getDailyCashierHistory(
  db: DbExecutor,
  dateQuery?: string
): Promise<CashierShiftHistoryDto> {
  const { targetDate, startUtcIso, endUtcIso } = resolveBogotaDayBounds(dateQuery);

  const closedSessionRows = await db.all<TableSessionRow>(
    `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, service_tip_cop, ticket_number
     FROM table_sessions
     WHERE status = 'PAID'
       AND closed_at >= ?
       AND closed_at < ?
     ORDER BY closed_at DESC, id DESC`,
    [startUtcIso, endUtcIso]
  );

  const closedSessions: ClosedSessionHistoryDto[] = [];
  for (const s of closedSessionRows) {
    const items = await db.all<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE session_id = ?
       ORDER BY id ASC`,
      [s.id]
    );
    const payments = await db.all<PaymentRow>(
      `SELECT id, session_id, idempotency_key, request_key, method,
              amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
       FROM payments
       WHERE session_id = ?
       ORDER BY id ASC`,
      [s.id]
    );
    closedSessions.push({
      session_id: s.id,
      ticket_number: s.ticket_number ?? null,
      table_number: s.table_number,
      table_label: formatTableLabel(s.table_number),
      opened_at: s.opened_at,
      closed_at: s.closed_at,
      total_cop: s.total_cop,
      service_tip_cop: s.service_tip_cop ?? 0,
      items,
      payments,
    });
  }

  const cancellationRows = await db.all<ItemCancellationRow & { table_number: number }>(
    `SELECT ic.id, ic.session_id, ic.order_item_id, ic.product_name_snapshot,
            ic.quantity, ic.unit_price_cop, ic.subtotal_cop, ic.reason, ic.created_at,
            ts.table_number
     FROM item_cancellations ic
     INNER JOIN table_sessions ts ON ts.id = ic.session_id
     WHERE ic.created_at >= ?
       AND ic.created_at < ?
     ORDER BY ic.created_at DESC, ic.id DESC`,
    [startUtcIso, endUtcIso]
  );

  const cancellations: CancellationHistoryEntryDto[] = cancellationRows.map((c) => ({
    ...c,
    table_label: formatTableLabel(c.table_number),
  }));

  return {
    date: targetDate,
    timezone: 'America/Bogota',
    closed_sessions: closedSessions,
    cancellations,
  };
}
