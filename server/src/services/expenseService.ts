import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  EXPENSE_CATEGORIES,
  EXPENSE_SOURCE_METHODS,
  type CashExpenseRow,
  type CashierShiftRow,
  type ExpenseCategory,
  type ExpenseSourceMethod,
} from '../types';
import { resolveBogotaDayBounds } from './paymentService';
import { getActiveShift, getOrOpenActiveShift, getShiftById } from './shiftService';

export interface CreateCashExpenseInput {
  description?: unknown;
  amount_cop?: unknown;
  category?: unknown;
  source_method?: unknown;
  payment_channel?: unknown;
}

export interface CashExpensesListDto {
  shift: CashierShiftRow | null;
  total_expenses_cop: number;
  cash_expenses_cop: number;
  expenses: CashExpenseRow[];
}

export async function createCashExpense(
  db: PosDatabase,
  input: CreateCashExpenseInput
): Promise<CashExpenseRow> {
  if (typeof input.description !== 'string' || input.description.trim().length < 2) {
    throw new AppError(
      400,
      'INVALID_EXPENSE_DESCRIPTION',
      'Describe brevemente el gasto (mínimo 2 caracteres).'
    );
  }

  const cleanDescription = input.description.trim();
  if (cleanDescription.length > 160) {
    throw new AppError(
      400,
      'EXPENSE_DESCRIPTION_TOO_LONG',
      'La descripción del gasto no puede superar los 160 caracteres.'
    );
  }

  if (
    typeof input.amount_cop !== 'number' ||
    !Number.isInteger(input.amount_cop) ||
    input.amount_cop <= 0
  ) {
    throw new AppError(
      400,
      'INVALID_EXPENSE_AMOUNT',
      'El valor del gasto debe ser un entero positivo en pesos colombianos (COP).'
    );
  }

  let category: ExpenseCategory = 'GASTO_HORMIGA';
  if (input.category !== undefined && input.category !== null) {
    if (
      typeof input.category !== 'string' ||
      !(EXPENSE_CATEGORIES as readonly string[]).includes(input.category)
    ) {
      throw new AppError(
        400,
        'INVALID_EXPENSE_CATEGORY',
        `Categoría inválida. Permitidas: ${EXPENSE_CATEGORIES.join(', ')}.`
      );
    }
    category = input.category as ExpenseCategory;
  }

  let sourceMethod: ExpenseSourceMethod = 'EFECTIVO';
  if (input.source_method !== undefined && input.source_method !== null) {
    if (
      typeof input.source_method !== 'string' ||
      !(EXPENSE_SOURCE_METHODS as readonly string[]).includes(input.source_method)
    ) {
      throw new AppError(
        400,
        'INVALID_EXPENSE_SOURCE',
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
    const trimmed = input.payment_channel.trim();
    if (trimmed.length > 60) {
      throw new AppError(
        400,
        'PAYMENT_CHANNEL_TOO_LONG',
        'El canal o referencia de pago no puede superar los 60 caracteres.'
      );
    }
    paymentChannel = trimmed.length > 0 ? trimmed : null;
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

  const amountCop = input.amount_cop;

  return db.transaction(async (tx): Promise<CashExpenseRow> => {
    const nowIso = new Date().toISOString();
    const activeShift = await getOrOpenActiveShift(tx, nowIso);

    const created = await tx.get<CashExpenseRow>(
      `INSERT INTO cash_expenses (shift_id, category, description, amount_cop, source_method, payment_channel, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       RETURNING id, shift_id, category, description, amount_cop, source_method, payment_channel, created_at`,
      [
        activeShift.id,
        category,
        cleanDescription,
        amountCop,
        sourceMethod,
        sourceMethod === 'EFECTIVO' ? null : paymentChannel,
        nowIso,
      ]
    );

    if (!created) {
      throw new AppError(500, 'EXPENSE_CREATE_FAILED', 'No se pudo registrar el gasto.');
    }

    return created;
  });
}

export async function listCashExpenses(
  db: DbExecutor,
  options?: { shiftId?: number; date?: string }
): Promise<CashExpensesListDto> {
  let targetShift: CashierShiftRow | null = null;
  if (options?.shiftId !== undefined) {
    targetShift = await getShiftById(db, options.shiftId);
    if (!targetShift) {
      throw new AppError(404, 'SHIFT_NOT_FOUND', 'La jornada solicitada no existe.');
    }
  } else if (!options?.date || options.date.trim().length === 0) {
    targetShift = await getActiveShift(db);
  }

  let expenses: CashExpenseRow[];
  if (targetShift) {
    expenses = await db.all<CashExpenseRow>(
      `SELECT id, shift_id, category, description, amount_cop, source_method, payment_channel, created_at
       FROM cash_expenses
       WHERE shift_id = ?
       ORDER BY created_at DESC, id DESC`,
      [targetShift.id]
    );
  } else {
    const { targetDate, startUtcIso, endUtcIso } = resolveBogotaDayBounds(options?.date);
    expenses = await db.all<CashExpenseRow>(
      `SELECT ce.id, ce.shift_id, ce.category, ce.description, ce.amount_cop, ce.source_method, ce.payment_channel, ce.created_at
       FROM cash_expenses ce
       LEFT JOIN cashier_shifts cs ON cs.id = ce.shift_id
       WHERE cs.business_date = ?
          OR (ce.shift_id IS NULL AND ce.created_at >= ? AND ce.created_at < ?)
       ORDER BY ce.created_at DESC, ce.id DESC`,
      [targetDate, startUtcIso, endUtcIso]
    );
  }

  const totalExpensesCop = expenses.reduce((sum, e) => sum + e.amount_cop, 0);
  const cashExpensesCop = expenses
    .filter((e) => e.source_method === 'EFECTIVO')
    .reduce((sum, e) => sum + e.amount_cop, 0);

  return {
    shift: targetShift,
    total_expenses_cop: totalExpensesCop,
    cash_expenses_cop: cashExpensesCop,
    expenses,
  };
}

export async function deleteCashExpense(
  db: PosDatabase,
  expenseId: number
): Promise<{ deleted_id: number }> {
  if (!Number.isInteger(expenseId) || expenseId <= 0) {
    throw new AppError(400, 'INVALID_EXPENSE_ID', 'ID de gasto inválido.');
  }

  return db.transaction(async (tx): Promise<{ deleted_id: number }> => {
    const expense = await tx.get<CashExpenseRow>(
      `SELECT id, shift_id, category, description, amount_cop, source_method, created_at
       FROM cash_expenses
       WHERE id = ?`,
      [expenseId]
    );

    if (!expense) {
      throw new AppError(404, 'EXPENSE_NOT_FOUND', 'El gasto indicado no existe.');
    }

    if (expense.shift_id !== null) {
      const shift = await tx.get<{ status: 'OPEN' | 'CLOSED' }>(
        `SELECT status FROM cashier_shifts WHERE id = ?`,
        [expense.shift_id]
      );

      if (shift && shift.status === 'CLOSED') {
        throw new AppError(
          409,
          'SHIFT_ALREADY_CLOSED',
          'No se puede eliminar un gasto de una jornada de caja que ya fue cerrada.'
        );
      }
    }

    await tx.run(`DELETE FROM cash_expenses WHERE id = ?`, [expenseId]);
    return { deleted_id: expenseId };
  });
}
