import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import { AppError, type CashierShiftRow } from '../types';

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

export function getBogotaDateString(now: Date = new Date()): string {
  const bogotaTime = new Date(now.getTime() + BOGOTA_OFFSET_MS);
  return bogotaTime.toISOString().slice(0, 10);
}

const SHIFT_COLUMNS_SQL = `
  id,
  business_date,
  status,
  opened_at,
  closed_at,
  closing_notes,
  opening_bills_cop,
  opening_coins_cop,
  inherited_opening_base_cop,
  opening_base_confirmed,
  opening_variance_cop,
  opening_variance_note,
  closing_base_bills_cop,
  closing_base_coins_cop,
  closing_base_cop,
  counted_cash_cop,
  external_cash_replenishment_cop,
  closing_variance_cop
`;

export interface InheritedBaseInfoDto {
  has_previous_shift: boolean;
  previous_shift_id: number | null;
  previous_business_date: string | null;
  previous_closed_at: string | null;
  bills_cop: number;
  coins_cop: number;
  total_cop: number;
}

export interface CashierShiftDto {
  id: number;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  closed_at: string | null;
  closing_notes: string | null;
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
}

export interface ShiftSummaryDto extends CashierShiftDto {
  attended_sessions_count: number;
  total_collected_cop: number;
  total_service_tips_cop: number;
  expected_cash_in_drawer_cop: number;
}

export interface OpenShiftInput {
  business_date?: unknown;
  opening_bills_cop?: unknown;
  opening_coins_cop?: unknown;
  opening_base_confirmed?: unknown;
  opening_variance_note?: unknown;
}

export interface UpdateShiftBaseInput {
  opening_bills_cop?: unknown;
  opening_coins_cop?: unknown;
  opening_base_confirmed?: unknown;
  opening_variance_note?: unknown;
}

export interface CloseShiftInput {
  notes?: unknown;
  counted_cash_cop?: unknown;
  closing_base_bills_cop?: unknown;
  closing_base_coins_cop?: unknown;
  external_cash_replenishment_cop?: unknown;
}

export function mapShiftRowToDto(row: CashierShiftRow): CashierShiftDto {
  const openingBills = row.opening_bills_cop ?? 0;
  const openingCoins = row.opening_coins_cop ?? 0;
  const closingBills = row.closing_base_bills_cop ?? 0;
  const closingCoins = row.closing_base_coins_cop ?? 0;
  return {
    id: row.id,
    business_date: row.business_date,
    status: row.status,
    opened_at: row.opened_at,
    closed_at: row.closed_at,
    closing_notes: row.closing_notes,
    opening_bills_cop: openingBills,
    opening_coins_cop: openingCoins,
    opening_base_cop: openingBills + openingCoins,
    inherited_opening_base_cop: row.inherited_opening_base_cop ?? 0,
    opening_base_confirmed: (row.opening_base_confirmed ?? 0) === 1,
    opening_variance_cop: row.opening_variance_cop ?? 0,
    opening_variance_note: row.opening_variance_note ?? null,
    closing_base_bills_cop: closingBills,
    closing_base_coins_cop: closingCoins,
    closing_base_cop: row.closing_base_cop ?? closingBills + closingCoins,
    counted_cash_cop: row.counted_cash_cop ?? null,
    external_cash_replenishment_cop: row.external_cash_replenishment_cop ?? 0,
    closing_variance_cop: row.closing_variance_cop ?? null,
  };
}

export async function getShiftById(
  db: DbExecutor,
  shiftId: number
): Promise<CashierShiftRow | null> {
  const row = await db.get<CashierShiftRow>(
    `SELECT ${SHIFT_COLUMNS_SQL}
     FROM cashier_shifts
     WHERE id = ?`,
    [shiftId]
  );
  return row ?? null;
}

export async function getActiveShift(db: DbExecutor): Promise<CashierShiftRow | null> {
  const row = await db.get<CashierShiftRow>(
    `SELECT ${SHIFT_COLUMNS_SQL}
     FROM cashier_shifts
     WHERE status = 'OPEN'
     LIMIT 1`
  );
  return row ?? null;
}

export async function getLastClosedShift(db: DbExecutor): Promise<CashierShiftRow | null> {
  const row = await db.get<CashierShiftRow>(
    `SELECT ${SHIFT_COLUMNS_SQL}
     FROM cashier_shifts
     WHERE status = 'CLOSED'
     ORDER BY id DESC
     LIMIT 1`
  );
  return row ?? null;
}

export async function getInheritedBaseInfo(db: DbExecutor): Promise<InheritedBaseInfoDto> {
  const lastClosed = await getLastClosedShift(db);
  if (!lastClosed) {
    return {
      has_previous_shift: false,
      previous_shift_id: null,
      previous_business_date: null,
      previous_closed_at: null,
      bills_cop: 0,
      coins_cop: 0,
      total_cop: 0,
    };
  }

  const bills = lastClosed.closing_base_bills_cop ?? 0;
  const coins = lastClosed.closing_base_coins_cop ?? 0;
  const total = lastClosed.closing_base_cop ?? bills + coins;

  return {
    has_previous_shift: true,
    previous_shift_id: lastClosed.id,
    previous_business_date: lastClosed.business_date,
    previous_closed_at: lastClosed.closed_at,
    bills_cop: bills,
    coins_cop: coins,
    total_cop: total,
  };
}

export async function computeShiftExpectedCashInDrawer(
  db: DbExecutor,
  shiftId: number,
  openingBaseCop: number
): Promise<number> {
  const cashSalesRow = await db.get<{ cash_sales_cop: number }>(
    `SELECT COALESCE(SUM(p.amount_cop), 0) AS cash_sales_cop
     FROM payments p
     INNER JOIN table_sessions ts ON ts.id = p.session_id
     WHERE ts.status = 'PAID'
       AND ts.shift_id = ?
       AND p.method = 'EFECTIVO'`,
    [shiftId]
  );

  const cashExpensesRow = await db.get<{ cash_expenses_cop: number }>(
    `SELECT COALESCE(SUM(amount_cop), 0) AS cash_expenses_cop
     FROM cash_expenses
     WHERE shift_id = ?
       AND source_method = 'EFECTIVO'`,
    [shiftId]
  );

  const cashPayoutsRow = await db.get<{ cash_payouts_cop: number }>(
    `SELECT COALESCE(SUM(amount_cop), 0) AS cash_payouts_cop
     FROM worker_payouts
     WHERE shift_id = ?
       AND source_method = 'EFECTIVO'`,
    [shiftId]
  );

  return (
    openingBaseCop +
    (cashSalesRow?.cash_sales_cop ?? 0) -
    (cashExpensesRow?.cash_expenses_cop ?? 0) -
    (cashPayoutsRow?.cash_payouts_cop ?? 0)
  );
}

function parseNonNegativeCopInt(
  value: unknown,
  errorCode: string,
  label: string
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new AppError(
      400,
      errorCode,
      `${label} debe ser un entero mayor o igual a 0 en COP.`
    );
  }
  return value;
}

export async function getOrOpenActiveShift(
  db: DbExecutor,
  nowIso: string = new Date().toISOString()
): Promise<CashierShiftRow> {
  const existing = await getActiveShift(db);
  if (existing) {
    return existing;
  }

  const inherited = await getInheritedBaseInfo(db);
  const businessDate = getBogotaDateString(new Date(nowIso));
  const created = await db.get<CashierShiftRow>(
    `INSERT INTO cashier_shifts (
       business_date,
       status,
       opened_at,
       opening_bills_cop,
       opening_coins_cop,
       inherited_opening_base_cop,
       opening_base_confirmed,
       opening_variance_cop,
       opening_variance_note
     ) VALUES (?, 'OPEN', ?, ?, ?, ?, 0, 0, NULL)
     RETURNING ${SHIFT_COLUMNS_SQL}`,
    [businessDate, nowIso, inherited.bills_cop, inherited.coins_cop, inherited.total_cop]
  );

  if (!created) {
    throw new AppError(500, 'SHIFT_CREATE_FAILED', 'No se pudo abrir la jornada de caja.');
  }
  return created;
}

export async function openNewShift(
  db: PosDatabase,
  options?: OpenShiftInput
): Promise<{ shift: CashierShiftDto; inherited_base: InheritedBaseInfoDto }> {
  let explicitBills: number | null = null;
  let explicitCoins: number | null = null;

  if (options?.opening_bills_cop !== undefined && options.opening_bills_cop !== null) {
    explicitBills = parseNonNegativeCopInt(
      options.opening_bills_cop,
      'INVALID_OPENING_BILLS',
      'La base en billetes'
    );
  }

  if (options?.opening_coins_cop !== undefined && options.opening_coins_cop !== null) {
    explicitCoins = parseNonNegativeCopInt(
      options.opening_coins_cop,
      'INVALID_OPENING_COINS',
      'La base en monedas'
    );
  }

  if (
    options?.opening_base_confirmed !== undefined &&
    typeof options.opening_base_confirmed !== 'boolean'
  ) {
    throw new AppError(
      400,
      'INVALID_OPENING_CONFIRMATION',
      'opening_base_confirmed debe ser booleano.'
    );
  }

  if (
    options?.opening_variance_note !== undefined &&
    options.opening_variance_note !== null &&
    typeof options.opening_variance_note !== 'string'
  ) {
    throw new AppError(
      400,
      'INVALID_VARIANCE_NOTE',
      'La nota de diferencia de apertura debe ser texto.'
    );
  }

  const cleanVarianceNote =
    typeof options?.opening_variance_note === 'string' &&
    options.opening_variance_note.trim().length > 0
      ? options.opening_variance_note.trim().slice(0, 240)
      : null;

  return db.transaction(
    async (tx): Promise<{ shift: CashierShiftDto; inherited_base: InheritedBaseInfoDto }> => {
      const inherited = await getInheritedBaseInfo(tx);
      const existing = await getActiveShift(tx);
      if (existing) {
        return { shift: mapShiftRowToDto(existing), inherited_base: inherited };
      }

      const requiresHandoverConfirmation =
        inherited.has_previous_shift && inherited.total_cop > 0;

      if (requiresHandoverConfirmation && options?.opening_base_confirmed !== true) {
        throw new AppError(
          400,
          'OPENING_BASE_CONFIRMATION_REQUIRED',
          `Debes confirmar la recepción de la base heredada ($${inherited.total_cop.toLocaleString('es-CO')} COP) dejada por el turno anterior.`
        );
      }

      const openingBillsCop =
        explicitBills !== null
          ? explicitBills
          : options?.opening_base_confirmed === true
            ? inherited.bills_cop
            : 0;

      const openingCoinsCop =
        explicitCoins !== null
          ? explicitCoins
          : options?.opening_base_confirmed === true
            ? inherited.coins_cop
            : 0;

      const declaredOpeningBaseCop = openingBillsCop + openingCoinsCop;
      const openingVarianceCop = inherited.has_previous_shift
        ? declaredOpeningBaseCop - inherited.total_cop
        : 0;

      const isConfirmed =
        options?.opening_base_confirmed === true ||
        (!requiresHandoverConfirmation &&
          (explicitBills !== null || explicitCoins !== null));

      if (
        inherited.has_previous_shift &&
        (requiresHandoverConfirmation || options?.opening_base_confirmed === true) &&
        openingVarianceCop !== 0 &&
        (!cleanVarianceNote || cleanVarianceNote.length < 3)
      ) {
        throw new AppError(
          400,
          'OPENING_VARIANCE_NOTE_REQUIRED',
          'Existe una diferencia frente a la base heredada del turno anterior. Registra una nota explicativa (mínimo 3 caracteres).'
        );
      }

      const nowIso = new Date().toISOString();
      let businessDate = getBogotaDateString(new Date(nowIso));
      if (
        typeof options?.business_date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(options.business_date.trim())
      ) {
        businessDate = options.business_date.trim();
      }

      const created = await tx.get<CashierShiftRow>(
        `INSERT INTO cashier_shifts (
           business_date,
           status,
           opened_at,
           opening_bills_cop,
           opening_coins_cop,
           inherited_opening_base_cop,
           opening_base_confirmed,
           opening_variance_cop,
           opening_variance_note
         ) VALUES (?, 'OPEN', ?, ?, ?, ?, ?, ?, ?)
         RETURNING ${SHIFT_COLUMNS_SQL}`,
        [
          businessDate,
          nowIso,
          openingBillsCop,
          openingCoinsCop,
          inherited.total_cop,
          isConfirmed ? 1 : 0,
          openingVarianceCop,
          cleanVarianceNote,
        ]
      );

      if (!created) {
        throw new AppError(500, 'SHIFT_CREATE_FAILED', 'No se pudo abrir el turno.');
      }
      return {
        shift: mapShiftRowToDto(created),
        inherited_base: inherited,
      };
    }
  );
}

export async function updateActiveShiftBase(
  db: PosDatabase,
  input: UpdateShiftBaseInput
): Promise<CashierShiftDto> {
  const billsCop = parseNonNegativeCopInt(
    input.opening_bills_cop,
    'INVALID_OPENING_BILLS',
    'La base en billetes'
  );
  const coinsCop = parseNonNegativeCopInt(
    input.opening_coins_cop,
    'INVALID_OPENING_COINS',
    'La base en monedas'
  );

  if (
    input.opening_base_confirmed !== undefined &&
    typeof input.opening_base_confirmed !== 'boolean'
  ) {
    throw new AppError(
      400,
      'INVALID_OPENING_CONFIRMATION',
      'opening_base_confirmed debe ser booleano.'
    );
  }

  if (
    input.opening_variance_note !== undefined &&
    input.opening_variance_note !== null &&
    typeof input.opening_variance_note !== 'string'
  ) {
    throw new AppError(
      400,
      'INVALID_VARIANCE_NOTE',
      'La nota de diferencia de apertura debe ser texto.'
    );
  }

  const cleanNote =
    typeof input.opening_variance_note === 'string' &&
    input.opening_variance_note.trim().length > 0
      ? input.opening_variance_note.trim().slice(0, 240)
      : null;

  return db.transaction(async (tx): Promise<CashierShiftDto> => {
    const active = await getOrOpenActiveShift(tx);
    const inherited = await getInheritedBaseInfo(tx);
    const expectedInherited = active.inherited_opening_base_cop ?? 0;
    const hasHandoverReference = inherited.has_previous_shift || expectedInherited > 0;
    const declaredTotal = billsCop + coinsCop;
    const varianceCop = hasHandoverReference ? declaredTotal - expectedInherited : 0;

    if (
      hasHandoverReference &&
      expectedInherited > 0 &&
      varianceCop !== 0 &&
      (!cleanNote || cleanNote.length < 3)
    ) {
      throw new AppError(
        400,
        'OPENING_VARIANCE_NOTE_REQUIRED',
        'Existe una diferencia frente a la base heredada. Registra una nota explicativa (mínimo 3 caracteres).'
      );
    }

    const confirmedFlag =
      input.opening_base_confirmed !== undefined
        ? input.opening_base_confirmed
          ? 1
          : 0
        : 1;

    await tx.run(
      `UPDATE cashier_shifts
       SET opening_bills_cop = ?,
           opening_coins_cop = ?,
           opening_base_confirmed = ?,
           opening_variance_cop = ?,
           opening_variance_note = ?
       WHERE id = ?`,
      [
        billsCop,
        coinsCop,
        confirmedFlag,
        varianceCop,
        varianceCop !== 0 ? cleanNote : cleanNote ?? active.opening_variance_note,
        active.id,
      ]
    );

    const updated = await tx.get<CashierShiftRow>(
      `SELECT ${SHIFT_COLUMNS_SQL}
       FROM cashier_shifts
       WHERE id = ?`,
      [active.id]
    );

    if (!updated) {
      throw new AppError(500, 'SHIFT_UPDATE_FAILED', 'No se pudo actualizar la base de caja.');
    }
    return mapShiftRowToDto(updated);
  });
}

export async function closeActiveShift(
  db: PosDatabase,
  input?: CloseShiftInput | string
): Promise<ShiftSummaryDto> {
  const normalized: CloseShiftInput =
    typeof input === 'string' || input === undefined ? { notes: input } : input;

  if (
    normalized.notes !== undefined &&
    normalized.notes !== null &&
    typeof normalized.notes !== 'string'
  ) {
    throw new AppError(400, 'INVALID_CLOSING_NOTES', 'Las notas de cierre deben ser texto.');
  }

  const externalCashReplenishmentCop =
    normalized.external_cash_replenishment_cop === undefined ||
    normalized.external_cash_replenishment_cop === null
      ? 0
      : parseNonNegativeCopInt(
          normalized.external_cash_replenishment_cop,
          'INVALID_EXTERNAL_CASH_REPLENISHMENT',
          'La reposición / menuda externa'
        );

  const cleanNotes =
    typeof normalized.notes === 'string' && normalized.notes.trim().length > 0
      ? normalized.notes.trim()
      : null;
  const externalCashNote =
    externalCashReplenishmentCop > 0
      ? `Reposición / Menuda externa: $${externalCashReplenishmentCop.toLocaleString('es-CO')} COP`
      : null;
  const closingNotes = [externalCashNote, cleanNotes]
    .filter((note): note is string => note !== null)
    .join(' · ')
    .slice(0, 300);

  let closingBaseBillsCop = 0;
  if (
    normalized.closing_base_bills_cop !== undefined &&
    normalized.closing_base_bills_cop !== null
  ) {
    closingBaseBillsCop = parseNonNegativeCopInt(
      normalized.closing_base_bills_cop,
      'INVALID_CLOSING_BASE_BILLS',
      'La base dejada al cierre en billetes'
    );
  }

  let closingBaseCoinsCop = 0;
  if (
    normalized.closing_base_coins_cop !== undefined &&
    normalized.closing_base_coins_cop !== null
  ) {
    closingBaseCoinsCop = parseNonNegativeCopInt(
      normalized.closing_base_coins_cop,
      'INVALID_CLOSING_BASE_COINS',
      'La base dejada al cierre en monedas'
    );
  }

  const closingBaseCop = closingBaseBillsCop + closingBaseCoinsCop;

  let explicitCountedCashCop: number | null = null;
  if (
    normalized.counted_cash_cop !== undefined &&
    normalized.counted_cash_cop !== null
  ) {
    explicitCountedCashCop = parseNonNegativeCopInt(
      normalized.counted_cash_cop,
      'INVALID_COUNTED_CASH',
      'El efectivo físico contado al cierre'
    );

    if (closingBaseCop > explicitCountedCashCop) {
      throw new AppError(
        400,
        'CLOSING_BASE_EXCEEDS_COUNTED_CASH',
        `La base dejada en caja ($${closingBaseCop.toLocaleString('es-CO')} COP) no puede superar el efectivo físico contado ($${explicitCountedCashCop.toLocaleString('es-CO')} COP).`
      );
    }
  }

  return db.transaction(async (tx): Promise<ShiftSummaryDto> => {
    const active = await getActiveShift(tx);
    if (!active) {
      throw new AppError(
        404,
        'NO_OPEN_SHIFT',
        'No hay ninguna jornada de caja abierta en este momento.'
      );
    }

    const openTablesRow = await tx.get<{ open_count: number }>(
      `SELECT COUNT(*) AS open_count FROM table_sessions WHERE status = 'OPEN'`
    );

    const openTablesCount = openTablesRow?.open_count ?? 0;
    if (openTablesCount > 0) {
      throw new AppError(
        409,
        'OPEN_TABLES_EXIST',
        `No puedes cerrar el turno porque aún hay ${openTablesCount} mesa(s) abierta(s) sin cobrar.`
      );
    }

    const openingBaseCop =
      (active.opening_bills_cop ?? 0) + (active.opening_coins_cop ?? 0);
    const expectedCashCop = await computeShiftExpectedCashInDrawer(
      tx,
      active.id,
      openingBaseCop
    );

    const countedCashCop =
      explicitCountedCashCop !== null
        ? explicitCountedCashCop
        : Math.max(0, expectedCashCop + externalCashReplenishmentCop);

    if (explicitCountedCashCop === null && closingBaseCop > countedCashCop) {
      throw new AppError(
        400,
        'CLOSING_BASE_EXCEEDS_EXPECTED_CASH',
        `La base dejada en caja ($${closingBaseCop.toLocaleString('es-CO')} COP) supera el efectivo disponible. Indica el conteo físico en caja.`
      );
    }

    const closingVarianceCop =
      countedCashCop - expectedCashCop - externalCashReplenishmentCop;

    const nowIso = new Date().toISOString();
    await tx.run(
      `UPDATE cashier_shifts
       SET status = 'CLOSED',
           closed_at = ?,
           closing_notes = ?,
           closing_base_bills_cop = ?,
           closing_base_coins_cop = ?,
           closing_base_cop = ?,
           counted_cash_cop = ?,
           external_cash_replenishment_cop = ?,
           closing_variance_cop = ?
       WHERE id = ?`,
      [
        nowIso,
        closingNotes || null,
        closingBaseBillsCop,
        closingBaseCoinsCop,
        closingBaseCop,
        countedCashCop,
        externalCashReplenishmentCop,
        closingVarianceCop,
        active.id,
      ]
    );

    return buildShiftSummary(tx, active.id);
  });
}

export async function buildShiftSummary(
  db: DbExecutor,
  shiftId: number
): Promise<ShiftSummaryDto> {
  const row = await db.get<
    CashierShiftRow & {
      attended_sessions_count: number;
      total_collected_cop: number;
      total_service_tips_cop: number;
    }
  >(
    `SELECT
       cs.id,
       cs.business_date,
       cs.status,
       cs.opened_at,
       cs.closed_at,
       cs.closing_notes,
       cs.opening_bills_cop,
       cs.opening_coins_cop,
       cs.inherited_opening_base_cop,
       cs.opening_base_confirmed,
       cs.opening_variance_cop,
       cs.opening_variance_note,
       cs.closing_base_bills_cop,
       cs.closing_base_coins_cop,
       cs.closing_base_cop,
       cs.counted_cash_cop,
       cs.closing_variance_cop,
       (
         SELECT COUNT(*)
         FROM table_sessions ts
         WHERE ts.shift_id = cs.id AND ts.status = 'PAID'
       ) AS attended_sessions_count,
       (
         SELECT COALESCE(SUM(p.amount_cop), 0)
         FROM payments p
         INNER JOIN table_sessions ts ON ts.id = p.session_id
         WHERE ts.shift_id = cs.id AND ts.status = 'PAID'
       ) AS total_collected_cop,
       (
         SELECT COALESCE(SUM(ts.service_tip_cop), 0)
         FROM table_sessions ts
         WHERE ts.shift_id = cs.id AND ts.status = 'PAID'
       ) AS total_service_tips_cop
     FROM cashier_shifts cs
     WHERE cs.id = ?`,
    [shiftId]
  );

  if (!row) {
    throw new AppError(404, 'SHIFT_NOT_FOUND', 'La jornada de caja solicitada no existe.');
  }

  const baseDto = mapShiftRowToDto(row);
  const expectedCash = await computeShiftExpectedCashInDrawer(
    db,
    row.id,
    baseDto.opening_base_cop
  ) + baseDto.external_cash_replenishment_cop;

  return {
    ...baseDto,
    attended_sessions_count: row.attended_sessions_count,
    total_collected_cop: row.total_collected_cop,
    total_service_tips_cop: row.total_service_tips_cop,
    expected_cash_in_drawer_cop: expectedCash,
  };
}

export async function listRecentShifts(
  db: DbExecutor,
  limit: number = 15
): Promise<ShiftSummaryDto[]> {
  const ids = await db.all<{ id: number }>(
    `SELECT id
     FROM cashier_shifts
     ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END, id DESC
     LIMIT ?`,
    [limit]
  );

  const summaries: ShiftSummaryDto[] = [];
  for (const r of ids) {
    summaries.push(await buildShiftSummary(db, r.id));
  }
  return summaries;
}
