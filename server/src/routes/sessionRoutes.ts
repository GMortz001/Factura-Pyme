import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import { resolveMissingIngredientsForOrderItem } from '../services/menuService';
import { cancelOrderItem, cancelTableSession } from '../services/orderService';
import { paySession, type PaySessionInput } from '../services/paymentService';
import { transferTableSession } from '../services/tableService';
import {
  AppError,
  type ItemCancellationRow,
  type OrderBatchRow,
  type OrderItemRow,
  type PaymentRow,
  type TableSessionRow,
} from '../types';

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

export function createSessionRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.get('/:id', async (req, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(req.params.id, 'id');

    const session = await db.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, service_tip_cop, ticket_number
       FROM table_sessions
       WHERE id = ?`,
      [sessionId]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión solicitada no existe.');
    }

    const batches = await db.all<OrderBatchRow>(
      `SELECT id, session_id, batch_number, idempotency_key, has_cross_station, shift_id, shift_order_number, created_at
       FROM order_batches
       WHERE session_id = ?
       ORDER BY batch_number ASC`,
      [sessionId]
    );

    const items = await db.all<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE session_id = ?
       ORDER BY id ASC`,
      [sessionId]
    );

    const payments = await db.all<PaymentRow>(
      `SELECT id, session_id, idempotency_key, request_key, method,
              amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
       FROM payments
       WHERE session_id = ?
       ORDER BY id ASC`,
      [sessionId]
    );

    const cancellations = await db.all<ItemCancellationRow>(
      `SELECT id, session_id, order_item_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, reason, created_at
       FROM item_cancellations
       WHERE session_id = ?
       ORDER BY id ASC`,
      [sessionId]
    );

    const paidCop = payments.reduce((acc, p) => acc + p.amount_cop, 0);
    const enrichedItems = await Promise.all(
      items.map(async (it) => ({
        ...it,
        missing_ingredients: await resolveMissingIngredientsForOrderItem(
          db,
          it.product_id,
          it.product_name_snapshot
        ),
      }))
    );

    res.status(200).json({
      session: {
        ...session,
        service_tip_cop: session.service_tip_cop ?? 0,
        ticket_number: session.ticket_number ?? null,
        has_cross_station: session.has_cross_station === 1,
        paid_cop: paidCop,
        remaining_cop: Math.max(0, session.total_cop - paidCop),
      },
      batches: batches.map((b) => ({
        ...b,
        shift_order_number: b.shift_order_number ?? b.batch_number,
        has_cross_station: b.has_cross_station === 1,
      })),
      items: enrichedItems,
      payments,
      cancellations,
    });
  });

  router.delete('/:sessionId/items/:itemId', async (req, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(req.params.sessionId, 'sessionId');
    const itemId = parsePositiveInt(req.params.itemId, 'itemId');
    const body = (req.body ?? {}) as { reason?: unknown; quantity?: unknown };
    const result = await cancelOrderItem(db, sessionId, itemId, body.reason, body.quantity);
    res.status(200).json(result);
  });

  router.post('/:id/pay', async (req, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(req.params.id, 'id');
    const body = (req.body ?? {}) as PaySessionInput;
    const result = await paySession(db, sessionId, body);
    res.status(200).json(result);
  });

  router.post('/:id/transfer', async (req, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(req.params.id, 'id');
    const body = (req.body ?? {}) as { target_table_number?: unknown };
    const result = await transferTableSession(db, sessionId, body.target_table_number);
    res.status(200).json(result);
  });

  router.post('/:id/cancel', async (req, res) => {
    const db = resolvePosDb(customDb);
    const sessionId = parsePositiveInt(req.params.id, 'id');
    const body = (req.body ?? {}) as { reason?: unknown; actor_role?: unknown };

    // Anulación de mesa exclusiva para CAJA (CAJERO) y GERENTE
    const rawHeaderRole = req.header('x-access-role');
    const rawRole =
      typeof rawHeaderRole === 'string' && rawHeaderRole.trim().length > 0
        ? rawHeaderRole.trim().toUpperCase()
        : typeof body.actor_role === 'string' && body.actor_role.trim().length > 0
          ? body.actor_role.trim().toUpperCase()
          : '';

    if (rawRole !== 'CAJERO' && rawRole !== 'GERENTE') {
      throw new AppError(
        403,
        'CANCEL_SESSION_FORBIDDEN',
        'Solo Caja o Gerente pueden anular una mesa completa.'
      );
    }

    const result = await cancelTableSession(db, sessionId, body.reason);
    res.status(200).json(result);
  });

  return router;
}
