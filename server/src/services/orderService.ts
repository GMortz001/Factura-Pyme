import {
  detectPizzaSizePricing,
  isBeerProduct,
  isNaturalJuiceProduct,
  isPizzaBaseProduct,
  isPizzaPantalonProduct,
  MICHELADA_SURCHARGE_COP,
  normalizeJuiceFlavor,
  normalizePizzaFlavor,
  type JuiceFlavor,
  type PizzaFlavor,
} from '../catalogRules';
import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  type ItemCancellationRow,
  type OrderBatchRow,
  type OrderItemRow,
  type ProductRow,
  type Station,
  type TableSessionRow,
} from '../types';
import { notifyNewOrderBatch } from './notificationService';
import { getOrOpenActiveShift } from './shiftService';
import { isValidConfiguredTableNumber } from './tableService';

export interface CreateOrderItemInput {
  product_id?: unknown;
  flavors?: unknown;
  juice_flavor?: unknown;
  cheese_border?: unknown;
  additions?: unknown;
  additions_count?: unknown;
  michelada?: unknown;
  quantity?: unknown;
  notes?: unknown;
}

export interface CreateOrderInput {
  table_number?: unknown;
  idempotency_key?: unknown;
  items?: unknown;
}

export interface OrderItemDto {
  id: number;
  batch_id: number;
  session_id: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  unit_price_cop: number;
  subtotal_cop: number;
  notes: string | null;
  station: Station;
  prep_status: OrderItemRow['prep_status'];
  updated_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface OrderBatchResultDto {
  idempotent_replay: boolean;
  session: {
    id: number;
    table_number: number;
    status: TableSessionRow['status'];
    opened_at: string;
    closed_at: string | null;
    total_cop: number;
    has_cross_station: boolean;
  };
  batch: {
    id: number;
    session_id: number;
    batch_number: number;
    shift_order_number: number;
    idempotency_key: string;
    has_cross_station: boolean;
    created_at: string;
    items: OrderItemDto[];
  };
}

export interface CancelOrderItemResultDto {
  cancelled_item: OrderItemDto;
  cancelled_quantity: number;
  remaining_quantity: number;
  audit: ItemCancellationRow;
  session: {
    id: number;
    table_number: number;
    status: TableSessionRow['status'];
    total_cop: number;
    has_cross_station: boolean;
  };
}

export interface CancelTableSessionResultDto {
  session: {
    id: number;
    table_number: number;
    status: TableSessionRow['status'];
    closed_at: string;
    total_cop: number;
    has_cross_station: boolean;
  };
  cancelled_items_count: number;
  reason: string;
}

export async function recalculateSessionState(
  db: DbExecutor,
  sessionId: number
): Promise<{ totalCop: number; hasCrossStation: boolean }> {
  const sumRow = await db.get<{ total_cop: number }>(
    `SELECT COALESCE(SUM(subtotal_cop), 0) AS total_cop
     FROM order_items
     WHERE session_id = ?
       AND prep_status != 'CANCELLED'`,
    [sessionId]
  );

  const totalCop = sumRow?.total_cop ?? 0;

  const activeStationRows = await db.all<{ station: Station }>(
    `SELECT DISTINCT station
     FROM order_items
     WHERE session_id = ?
       AND prep_status IN ('PENDING', 'PREPARING')`,
    [sessionId]
  );

  const stationSet = new Set<Station>(activeStationRows.map((r) => r.station));
  const hasCrossStation = stationSet.has('PIZZERIA') && stationSet.has('COCINA');
  const crossInt = hasCrossStation ? 1 : 0;

  await db.run(
    `UPDATE table_sessions
     SET total_cop = ?,
         has_cross_station = ?
     WHERE id = ?`,
    [totalCop, crossInt, sessionId]
  );

  await db.run(
    `UPDATE order_batches
     SET has_cross_station = ?
     WHERE session_id = ?
       AND EXISTS (
         SELECT 1
         FROM order_items oi
         WHERE oi.batch_id = order_batches.id
           AND oi.prep_status IN ('PENDING', 'PREPARING')
       )`,
    [crossInt, sessionId]
  );

  return { totalCop, hasCrossStation };
}

function mapOrderItemDto(row: OrderItemRow): OrderItemDto {
  return {
    id: row.id,
    batch_id: row.batch_id,
    session_id: row.session_id,
    product_id: row.product_id,
    product_name_snapshot: row.product_name_snapshot,
    quantity: row.quantity,
    unit_price_cop: row.unit_price_cop,
    subtotal_cop: row.subtotal_cop,
    notes: row.notes,
    station: row.station,
    prep_status: row.prep_status,
    updated_at: row.updated_at ?? null,
    cancelled_at: row.cancelled_at,
    cancel_reason: row.cancel_reason,
  };
}

async function buildBatchResult(
  db: DbExecutor,
  batch: OrderBatchRow,
  idempotentReplay: boolean
): Promise<OrderBatchResultDto> {
  const session = await db.get<TableSessionRow>(
    `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
     FROM table_sessions
     WHERE id = ?`,
    [batch.session_id]
  );

  if (!session) {
    throw new AppError(500, 'SESSION_NOT_FOUND', 'No se encontró la sesión asociada a la ronda.');
  }

  const itemRows = await db.all<OrderItemRow>(
    `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
            unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
     FROM order_items
     WHERE batch_id = ?
     ORDER BY id ASC`,
    [batch.id]
  );

  return {
    idempotent_replay: idempotentReplay,
    session: {
      id: session.id,
      table_number: session.table_number,
      status: session.status,
      opened_at: session.opened_at,
      closed_at: session.closed_at,
      total_cop: session.total_cop,
      has_cross_station: session.has_cross_station === 1,
    },
    batch: {
      id: batch.id,
      session_id: batch.session_id,
      batch_number: batch.batch_number,
      shift_order_number: batch.shift_order_number ?? batch.batch_number,
      idempotency_key: batch.idempotency_key,
      has_cross_station: batch.has_cross_station === 1,
      created_at: batch.created_at,
      items: itemRows.map(mapOrderItemDto),
    },
  };
}

export async function createOrderBatch(
  db: PosDatabase,
  input: CreateOrderInput
): Promise<OrderBatchResultDto> {
  if (
    typeof input.table_number !== 'number' ||
    !(await isValidConfiguredTableNumber(db, input.table_number))
  ) {
    throw new AppError(
      400,
      'INVALID_TABLE_NUMBER',
      'El número de mesa no es válido o no está habilitado.'
    );
  }

  if (typeof input.idempotency_key !== 'string' || input.idempotency_key.trim().length === 0) {
    throw new AppError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Se requiere un idempotency_key válido para registrar la orden.'
    );
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new AppError(400, 'EMPTY_ORDER_ITEMS', 'El pedido debe incluir al menos un producto.');
  }

  const tableNumber = input.table_number;
  const idempotencyKey = input.idempotency_key.trim();

  const normalizedItems: Array<{
    productId: number;
    flavors: PizzaFlavor[] | null;
    juiceFlavor: JuiceFlavor | null;
    cheeseBorder: boolean;
    additions: string[];
    additionsCount: number;
    michelada: boolean;
    quantity: number;
    notes: string | null;
  }> = [];

  for (const rawItem of input.items as CreateOrderItemInput[]) {
    if (!rawItem || typeof rawItem !== 'object') {
      throw new AppError(400, 'INVALID_ORDER_ITEM', 'Formato de ítem inválido.');
    }

    if (
      typeof rawItem.product_id !== 'number' ||
      !Number.isInteger(rawItem.product_id) ||
      rawItem.product_id <= 0
    ) {
      throw new AppError(400, 'INVALID_PRODUCT_ID', 'El product_id debe ser un entero positivo.');
    }

    let normalizedFlavors: PizzaFlavor[] | null = null;
    if (rawItem.flavors !== undefined && rawItem.flavors !== null) {
      if (
        !Array.isArray(rawItem.flavors) ||
        rawItem.flavors.length < 1 ||
        rawItem.flavors.length > 4
      ) {
        throw new AppError(
          400,
          'INVALID_PIZZA_FLAVORS',
          'Los sabores de pizza deben ser entre 1 y 4 sabores como máximo.'
        );
      }

      const parsedFlavors: PizzaFlavor[] = [];
      for (const rawFlavor of rawItem.flavors as unknown[]) {
        if (typeof rawFlavor !== 'string') {
          throw new AppError(400, 'INVALID_PIZZA_FLAVOR', 'Cada sabor debe ser texto válido.');
        }
        const canonical = normalizePizzaFlavor(rawFlavor);
        if (!canonical) {
          throw new AppError(
            400,
            'UNKNOWN_PIZZA_FLAVOR',
            `El sabor "${rawFlavor}" no hace parte de la carta de Buona Pizza.`
          );
        }
        parsedFlavors.push(canonical);
      }
      normalizedFlavors = parsedFlavors;
    }

    let normalizedJuiceFlavor: JuiceFlavor | null = null;
    if (rawItem.juice_flavor !== undefined && rawItem.juice_flavor !== null) {
      if (typeof rawItem.juice_flavor !== 'string' || rawItem.juice_flavor.trim().length === 0) {
        throw new AppError(
          400,
          'INVALID_JUICE_FLAVOR',
          'El sabor del jugo natural debe ser un texto válido.'
        );
      }
      const canonicalJuice = normalizeJuiceFlavor(rawItem.juice_flavor);
      if (!canonicalJuice) {
        throw new AppError(
          400,
          'UNKNOWN_JUICE_FLAVOR',
          `El sabor de jugo "${rawItem.juice_flavor}" no hace parte de la carta de Buona Pizza.`
        );
      }
      normalizedJuiceFlavor = canonicalJuice;
    }

    if (rawItem.cheese_border !== undefined && typeof rawItem.cheese_border !== 'boolean') {
      throw new AppError(400, 'INVALID_CHEESE_BORDER', 'cheese_border debe ser booleano.');
    }
    const cheeseBorder = rawItem.cheese_border === true;

    const normalizedAdditions: string[] = [];
    if (rawItem.additions !== undefined && rawItem.additions !== null) {
      if (!Array.isArray(rawItem.additions) || rawItem.additions.length > 10) {
        throw new AppError(
          400,
          'INVALID_ADDITIONS',
          'Las adiciones deben ser una lista de máximo 10 elementos.'
        );
      }
      for (const rawAddition of rawItem.additions as unknown[]) {
        if (typeof rawAddition !== 'string' || rawAddition.trim().length === 0) {
          throw new AppError(
            400,
            'INVALID_ADDITION_NAME',
            'Cada adición debe especificar un ingrediente o texto válido.'
          );
        }
        const trimmed = rawAddition.trim();
        if (trimmed.length > 140) {
          throw new AppError(
            400,
            'ADDITION_NAME_TOO_LONG',
            'Cada adición debe tener máximo 140 caracteres.'
          );
        }
        normalizedAdditions.push(trimmed);
      }
    }

    let additionsCount = normalizedAdditions.length;
    if (
      additionsCount === 0 &&
      rawItem.additions_count !== undefined &&
      rawItem.additions_count !== null
    ) {
      if (
        typeof rawItem.additions_count !== 'number' ||
        !Number.isInteger(rawItem.additions_count) ||
        rawItem.additions_count < 0 ||
        rawItem.additions_count > 10
      ) {
        throw new AppError(
          400,
          'INVALID_ADDITIONS_COUNT',
          'additions_count debe ser un entero entre 0 y 10.'
        );
      }
      additionsCount = rawItem.additions_count;
    }

    if (rawItem.michelada !== undefined && typeof rawItem.michelada !== 'boolean') {
      throw new AppError(400, 'INVALID_MICHELADA', 'michelada debe ser booleano.');
    }
    const michelada = rawItem.michelada === true;

    if (
      typeof rawItem.quantity !== 'number' ||
      !Number.isInteger(rawItem.quantity) ||
      rawItem.quantity < 1
    ) {
      throw new AppError(
        400,
        'INVALID_QUANTITY',
        'La cantidad de cada ítem debe ser un entero mayor o igual a 1.'
      );
    }

    if (rawItem.notes !== undefined && rawItem.notes !== null && typeof rawItem.notes !== 'string') {
      throw new AppError(400, 'INVALID_NOTES', 'Las notas del ítem deben ser texto.');
    }

    const cleanNotes =
      typeof rawItem.notes === 'string' && rawItem.notes.trim().length > 0
        ? rawItem.notes.trim()
        : null;

    normalizedItems.push({
      productId: rawItem.product_id,
      flavors: normalizedFlavors,
      juiceFlavor: normalizedJuiceFlavor,
      cheeseBorder,
      additions: normalizedAdditions,
      additionsCount,
      michelada,
      quantity: rawItem.quantity,
      notes: cleanNotes,
    });
  }

  let notifyContext: {
    tableNumber: number;
    sessionId: number;
    batchId: number;
    batchNumber: number;
    stationsInBatch: Station[];
    hasCrossStation: boolean;
  } | null = null;

  const result = await db.transaction(async (tx): Promise<OrderBatchResultDto> => {
    const existingBatch = await tx.get<OrderBatchRow>(
      `SELECT id, session_id, batch_number, idempotency_key, has_cross_station, shift_id, shift_order_number, created_at
       FROM order_batches
       WHERE idempotency_key = ?`,
      [idempotencyKey]
    );

    if (existingBatch) {
      return buildBatchResult(tx, existingBatch, true);
    }

    const resolvedProducts = new Map<number, ProductRow>();
    const loadProductOrThrow = async (pid: number): Promise<ProductRow> => {
      const cached = resolvedProducts.get(pid);
      if (cached) {
        return cached;
      }
      const product = await tx.get<ProductRow>(
        `SELECT id, category_id, name, price_cop, station, is_available, requires_kds
         FROM products
         WHERE id = ?`,
        [pid]
      );
      if (!product) {
        throw new AppError(
          404,
          'PRODUCT_NOT_FOUND',
          `El producto con ID ${pid} no existe.`
        );
      }
      if (product.is_available !== 1) {
        throw new AppError(
          409,
          'PRODUCT_UNAVAILABLE',
          `El producto "${product.name}" no está disponible actualmente.`
        );
      }
      resolvedProducts.set(pid, product);
      return product;
    };

    for (const item of normalizedItems) {
      await loadProductOrThrow(item.productId);
    }

    const nowIso = new Date().toISOString();

    let session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, shift_id
       FROM table_sessions
       WHERE table_number = ? AND status = 'OPEN'`,
      [tableNumber]
    );

    if (!session) {
      const activeShift = await getOrOpenActiveShift(tx, nowIso);
      session = await tx.get<TableSessionRow>(
        `INSERT INTO table_sessions (table_number, status, has_cross_station, opened_at, total_cop, shift_id)
         VALUES (?, 'OPEN', 0, ?, 0, ?)
         RETURNING id, table_number, status, has_cross_station, opened_at, closed_at, total_cop, shift_id`,
        [tableNumber, nowIso, activeShift.id]
      );
    }

    if (!session) {
      throw new AppError(500, 'SESSION_CREATE_FAILED', 'No fue posible abrir la sesión de mesa.');
    }

    const activeShiftId = session.shift_id ?? (await getOrOpenActiveShift(tx, nowIso)).id;
    if (session.shift_id == null) {
      await tx.run(`UPDATE table_sessions SET shift_id = ? WHERE id = ?`, [
        activeShiftId,
        session.id,
      ]);
    }

    const maxBatchRow = await tx.get<{ max_batch: number }>(
      `SELECT COALESCE(MAX(batch_number), 0) AS max_batch
       FROM order_batches
       WHERE session_id = ?`,
      [session.id]
    );
    const nextBatchNumber = (maxBatchRow?.max_batch ?? 0) + 1;

    const maxShiftOrderRow = await tx.get<{ max_order: number }>(
      `SELECT COALESCE(MAX(shift_order_number), 0) AS max_order
       FROM order_batches
       WHERE shift_id = ?`,
      [activeShiftId]
    );
    const nextShiftOrderNumber = (maxShiftOrderRow?.max_order ?? 0) + 1;

    const insertedBatch = await tx.get<{ id: number }>(
      `INSERT INTO order_batches (
         session_id, batch_number, idempotency_key, has_cross_station, shift_id, shift_order_number, created_at
       )
       VALUES (?, ?, ?, 0, ?, ?, ?)
       RETURNING id`,
      [
        session.id,
        nextBatchNumber,
        idempotencyKey,
        activeShiftId,
        nextShiftOrderNumber,
        nowIso,
      ]
    );

    if (!insertedBatch) {
      throw new AppError(500, 'BATCH_CREATE_FAILED', 'No se pudo crear la ronda.');
    }
    const batchId = insertedBatch.id;

    const stationsInBatch: Station[] = [];

    for (const item of normalizedItems) {
      const product = resolvedProducts.get(item.productId);
      if (!product) {
        throw new AppError(500, 'PRODUCT_LOOKUP_ERROR', 'Error interno resolviendo producto.');
      }

      let snapshotName = product.name;
      let unitPriceCop = product.price_cop;
      const station: Station = product.station;
      const finalNotes = item.notes;

      const isPizza = isPizzaBaseProduct(product.name);
      const isPantalon = isPizzaPantalonProduct(product.name);
      const sizePricing = isPizza ? detectPizzaSizePricing(product.name) : null;

      if (item.flavors !== null || item.cheeseBorder || item.additionsCount > 0) {
        if (!isPizza || !sizePricing) {
          throw new AppError(
            400,
            'PIZZA_OPTIONS_NOT_ALLOWED',
            `El producto "${product.name}" no admite sabores ni extras de pizza.`
          );
        }

        if (isPantalon) {
          if (!sizePricing.allows_pantalon) {
            throw new AppError(
              400,
              'PIZZA_PANTALON_INVALID_SIZE',
              'La Pizza Pantalón solo está disponible en tamaños Personal y Pequeña.'
            );
          }
          if (item.flavors && item.flavors.length > 1) {
            throw new AppError(
              400,
              'PIZZA_PANTALON_SINGLE_FLAVOR',
              'La Pizza Pantalón solo permite 1 único sabor.'
            );
          }
        }

        const extrasLabel: string[] = [];
        if (item.cheeseBorder) {
          unitPriceCop += sizePricing.cheese_border_cop;
          extrasLabel.push('Borde Queso');
        }
        if (item.additionsCount > 0) {
          unitPriceCop += item.additionsCount * sizePricing.addition_cop;
          if (item.additions.length > 0) {
            extrasLabel.push(
              item.additions.length === 1
                ? `Adición: ${item.additions[0]}`
                : `Adiciones: ${item.additions.join(', ')}`
            );
          } else {
            extrasLabel.push(
              item.additionsCount === 1
                ? '1 Adición'
                : `${item.additionsCount} Adiciones`
            );
          }
        }

        const flavorSuffix =
          item.flavors && item.flavors.length > 0
            ? ` (${item.flavors.join(' / ')})`
            : '';
        const extrasSuffix =
          extrasLabel.length > 0 ? ` + ${extrasLabel.join(' + ')}` : '';
        snapshotName = `${product.name}${flavorSuffix}${extrasSuffix}`;
      }

      if (item.juiceFlavor !== null) {
        if (!isNaturalJuiceProduct(product.name)) {
          throw new AppError(
            400,
            'JUICE_FLAVOR_NOT_ALLOWED',
            `El producto "${product.name}" no admite selector de sabor de jugo natural.`
          );
        }
        snapshotName = `${product.name} (${item.juiceFlavor})`;
      }

      if (item.michelada) {
        if (!isBeerProduct(product.name)) {
          throw new AppError(
            400,
            'MICHELADA_ONLY_FOR_BEER',
            `La opción Michelada solo aplica para cervezas ("${product.name}" no es cerveza).`
          );
        }
        unitPriceCop += MICHELADA_SURCHARGE_COP;
        snapshotName = `${product.name} Michelada`;
      }

      const subtotalCop = unitPriceCop * item.quantity;
      if (!Number.isSafeInteger(subtotalCop) || subtotalCop < 0) {
        throw new AppError(400, 'ARITHMETIC_OVERFLOW', 'Subtotal COP fuera de rango entero seguro.');
      }

      const needsKdsPreparation = product.requires_kds !== 0 || item.michelada;
      const initialPrepStatus = needsKdsPreparation ? 'PENDING' : 'READY';

      await tx.run(
        `INSERT INTO order_items (
           batch_id,
           session_id,
           product_id,
           product_name_snapshot,
           quantity,
           unit_price_cop,
           subtotal_cop,
           notes,
           station,
           prep_status,
           updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          batchId,
          session.id,
          product.id,
          snapshotName,
          item.quantity,
          unitPriceCop,
          subtotalCop,
          finalNotes,
          station,
          initialPrepStatus,
          nowIso,
        ]
      );

      if (needsKdsPreparation) {
        stationsInBatch.push(station);
      }
    }

    const { hasCrossStation } = await recalculateSessionState(tx, session.id);

    const updatedBatch = await tx.get<OrderBatchRow>(
      `SELECT id, session_id, batch_number, idempotency_key, has_cross_station, shift_id, shift_order_number, created_at
       FROM order_batches
       WHERE id = ?`,
      [batchId]
    );

    if (!updatedBatch) {
      throw new AppError(500, 'BATCH_READ_ERROR', 'No se pudo leer la ronda creada.');
    }

    notifyContext = {
      tableNumber: session.table_number,
      sessionId: session.id,
      batchId: updatedBatch.id,
      batchNumber: updatedBatch.batch_number,
      stationsInBatch,
      hasCrossStation,
    };

    return buildBatchResult(tx, updatedBatch, false);
  });

  if (notifyContext) {
    try {
      await notifyNewOrderBatch(db, notifyContext);
    } catch (err) {
      console.error('Error enviando notificación push de comanda:', err);
    }
  }

  return result;
}

export async function cancelOrderItem(
  db: PosDatabase,
  sessionId: number,
  itemId: number,
  reasonInput: unknown,
  quantityInput?: unknown
): Promise<CancelOrderItemResultDto> {
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new AppError(400, 'INVALID_SESSION_ID', 'ID de sesión inválido.');
  }
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw new AppError(400, 'INVALID_ITEM_ID', 'ID de ítem inválido.');
  }
  if (typeof reasonInput !== 'string' || reasonInput.trim().length < 3) {
    throw new AppError(
      400,
      'CANCEL_REASON_REQUIRED',
      'Debe especificar un motivo de anulación válido (mínimo 3 caracteres).'
    );
  }

  let requestedQuantity: number | null = null;
  if (quantityInput !== undefined && quantityInput !== null) {
    if (
      typeof quantityInput !== 'number' ||
      !Number.isInteger(quantityInput) ||
      quantityInput < 1
    ) {
      throw new AppError(
        400,
        'INVALID_CANCEL_QUANTITY',
        'La cantidad a anular debe ser un número entero mayor o igual a 1.'
      );
    }
    requestedQuantity = quantityInput;
  }

  const cleanReason = reasonInput.trim();

  return db.transaction(async (tx): Promise<CancelOrderItemResultDto> => {
    const session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
       FROM table_sessions
       WHERE id = ?`,
      [sessionId]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión indicada no existe.');
    }

    if (session.status !== 'OPEN') {
      throw new AppError(
        409,
        'SESSION_NOT_OPEN',
        'No se pueden anular ítems de una cuenta que ya fue pagada o cerrada.'
      );
    }

    const item = await tx.get<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE id = ? AND session_id = ?`,
      [itemId, sessionId]
    );

    if (!item) {
      throw new AppError(
        404,
        'ORDER_ITEM_NOT_FOUND',
        'El ítem especificado no existe en esta sesión.'
      );
    }

    if (item.prep_status === 'CANCELLED') {
      throw new AppError(409, 'ITEM_ALREADY_CANCELLED', 'Este ítem ya fue anulado previamente.');
    }

    const cancelQty = requestedQuantity ?? item.quantity;
    if (cancelQty > item.quantity) {
      throw new AppError(
        400,
        'CANCEL_QUANTITY_EXCEEDS_ITEM',
        `Solo puedes anular hasta ${item.quantity} unidad(es) de este ítem.`
      );
    }

    const cancelledSubtotalCop = item.unit_price_cop * cancelQty;
    const remainingQty = item.quantity - cancelQty;

    const paidRow = await tx.get<{ paid_cop: number }>(
      `SELECT COALESCE(SUM(amount_cop), 0) AS paid_cop FROM payments WHERE session_id = ?`,
      [sessionId]
    );

    const alreadyPaidCop = paidRow?.paid_cop ?? 0;
    const projectedTotalCop = session.total_cop - cancelledSubtotalCop;

    if (projectedTotalCop < alreadyPaidCop) {
      throw new AppError(
        409,
        'CANCELLATION_BELOW_PAID_AMOUNT',
        'No se puede anular este ítem porque la cuenta ya tiene abonos superiores al nuevo saldo.'
      );
    }

    const nowIso = new Date().toISOString();

    if (remainingQty === 0) {
      await tx.run(
        `UPDATE order_items
         SET prep_status = 'CANCELLED',
             updated_at = ?,
             cancelled_at = ?,
             cancel_reason = ?
         WHERE id = ?`,
        [nowIso, nowIso, cleanReason, item.id]
      );
    } else {
      const remainingSubtotalCop = item.unit_price_cop * remainingQty;
      await tx.run(
        `UPDATE order_items
         SET quantity = ?,
             subtotal_cop = ?,
             updated_at = ?
         WHERE id = ?`,
        [remainingQty, remainingSubtotalCop, nowIso, item.id]
      );
    }

    const auditRow = await tx.get<ItemCancellationRow>(
      `INSERT INTO item_cancellations (
         session_id,
         order_item_id,
         product_name_snapshot,
         quantity,
         unit_price_cop,
         subtotal_cop,
         reason,
         created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id, session_id, order_item_id, product_name_snapshot, quantity,
                 unit_price_cop, subtotal_cop, reason, created_at`,
      [
        session.id,
        item.id,
        item.product_name_snapshot,
        cancelQty,
        item.unit_price_cop,
        cancelledSubtotalCop,
        cleanReason,
        nowIso,
      ]
    );

    const { totalCop, hasCrossStation } = await recalculateSessionState(tx, session.id);

    const updatedItem = await tx.get<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE id = ?`,
      [item.id]
    );

    if (!updatedItem || !auditRow) {
      throw new AppError(500, 'CANCELLATION_READ_ERROR', 'Error confirmando la auditoría de anulación.');
    }

    return {
      cancelled_item: mapOrderItemDto(updatedItem),
      cancelled_quantity: cancelQty,
      remaining_quantity: remainingQty,
      audit: auditRow,
      session: {
        id: session.id,
        table_number: session.table_number,
        status: session.status,
        total_cop: totalCop,
        has_cross_station: hasCrossStation,
      },
    };
  });
}

export async function cancelTableSession(
  db: PosDatabase,
  sessionId: number,
  reasonInput: unknown
): Promise<CancelTableSessionResultDto> {
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new AppError(400, 'INVALID_SESSION_ID', 'ID de sesión inválido.');
  }
  if (typeof reasonInput !== 'string' || reasonInput.trim().length < 3) {
    throw new AppError(
      400,
      'CANCEL_REASON_REQUIRED',
      'Debe indicar un motivo para anular la mesa (mínimo 3 caracteres).'
    );
  }

  const cleanReason = reasonInput.trim();

  return db.transaction(async (tx): Promise<CancelTableSessionResultDto> => {
    const session = await tx.get<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at, total_cop
       FROM table_sessions
       WHERE id = ?`,
      [sessionId]
    );

    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'La sesión solicitada no existe.');
    }

    if (session.status !== 'OPEN') {
      throw new AppError(
        409,
        'SESSION_NOT_OPEN',
        'Solo se pueden anular mesas que estén abiertas.'
      );
    }

    const paidRow = await tx.get<{ paid_cop: number }>(
      `SELECT COALESCE(SUM(amount_cop), 0) AS paid_cop FROM payments WHERE session_id = ?`,
      [sessionId]
    );

    if ((paidRow?.paid_cop ?? 0) > 0) {
      throw new AppError(
        409,
        'SESSION_HAS_PAYMENTS',
        'No se puede anular una mesa que ya tiene pagos o abonos registrados.'
      );
    }

    const activeItems = await tx.all<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE session_id = ?
         AND prep_status != 'CANCELLED'`,
      [session.id]
    );

    const nowIso = new Date().toISOString();

    if (activeItems.length > 0) {
      await tx.run(
        `UPDATE order_items
         SET prep_status = 'CANCELLED',
             updated_at = ?,
             cancelled_at = ?,
             cancel_reason = ?
         WHERE session_id = ?
           AND prep_status != 'CANCELLED'`,
        [nowIso, nowIso, cleanReason, session.id]
      );

      for (const item of activeItems) {
        await tx.run(
          `INSERT INTO item_cancellations (
             session_id,
             order_item_id,
             product_name_snapshot,
             quantity,
             unit_price_cop,
             subtotal_cop,
             reason,
             created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            session.id,
            item.id,
            item.product_name_snapshot,
            item.quantity,
            item.unit_price_cop,
            item.subtotal_cop,
            `Mesa anulada: ${cleanReason}`,
            nowIso,
          ]
        );
      }
    }

    await tx.run(
      `UPDATE order_batches
       SET has_cross_station = 0
       WHERE session_id = ?`,
      [session.id]
    );

    await tx.run(
      `UPDATE table_sessions
       SET status = 'CANCELLED',
           closed_at = ?,
           total_cop = 0,
           has_cross_station = 0
       WHERE id = ?`,
      [nowIso, session.id]
    );

    return {
      session: {
        id: session.id,
        table_number: session.table_number,
        status: 'CANCELLED',
        closed_at: nowIso,
        total_cop: 0,
        has_cross_station: false,
      },
      cancelled_items_count: activeItems.length,
      reason: cleanReason,
    };
  });
}
