import {
  detectPizzaSizePricing,
  isNaturalJuiceProduct,
  JUICE_FLAVORS,
  MICHELADA_SURCHARGE_COP,
  PIZZA_ADDITION_OPTIONS,
  PIZZA_FLAVORS,
} from '../catalogRules';
import { closeDb, getDb, type SqliteDatabase } from '../db';
import { seedDatabase } from '../seed';
import { runDatabaseBackup } from '../services/backupService';
import { getBogotaDateString } from '../services/shiftService';
import type {
  ExpenseCategory,
  ExpenseSourceMethod,
  PaymentMethod,
  ProductRow,
  Station,
} from '../types';

const OPENING_BILLS_COP = 140_000;
const OPENING_COINS_COP = 20_000;
const STANDARD_BASE_COP = OPENING_BILLS_COP + OPENING_COINS_COP; // $160.000
const FIXED_TABLE_TIP_COP = 5_000;

interface DemoSummary {
  resetOnly: boolean;
  backupFilename: string | null;
  categoriesCount: number;
  productsCount: number;
  startDate: string | null;
  endDate: string | null;
  workedDaysCount: number;
  closedMondaysTuesdaysSkipped: number;
  totalTicketsCount: number;
  firstTicketCode: string | null;
  lastTicketCode: string | null;
  totalGrossCollectedCop: number;
  totalNetConsumptionCop: number;
  totalTipsCop: number;
  byMethod: Record<PaymentMethod, number>;
  totalPayrollCop: number;
  totalExpensesCop: number;
  cancellationsCount: number;
  cancelledAmountCop: number;
}

/**
 * Generador pseudoaleatorio determinístico (Mulberry32) para que la simulación
 * mensual sea 100% reproducible e idempotente entre ejecuciones.
 */
function createDeterministicRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicUuid(rng: () => number, prefix: string): string {
  const bytes = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = Math.floor(rng() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${prefix}-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Convierte una fecha local de Bogotá (YYYY-MM-DD) y minutos desde las 00:00
 * a un timestamp ISO8601 UTC exacto (soportando hasta 24:00 = cierre de medianoche).
 */
function bogotaMinutesToUtcIso(
  dateStr: string,
  minutesFromMidnight: number,
  seconds: number = 0
): string {
  const startOfDayUtcMs = Date.parse(`${dateStr}T00:00:00.000-05:00`);
  const targetMs =
    startOfDayUtcMs + minutesFromMidnight * 60_000 + seconds * 1_000;
  return new Date(targetMs).toISOString();
}

/**
 * Calcula las 4 semanas completas (Lunes a Domingo = 28 días calendario, 20 días trabajados
 * de Miércoles a Domingo) inmediatamente anteriores o cerradas respecto a la fecha actual.
 */
function resolveFourWeeksSchedule(referenceBogotaDate: string): Array<{
  date: string;
  weekday: number; // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
  isWeekend: boolean;
}> {
  const [yStr, mStr, dStr] = referenceBogotaDate.split('-');
  const refUtc = new Date(
    Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr))
  );
  // Tomamos ayer como límite superior para no sembrar ventas en horas futuras de hoy
  const yesterdayUtc = new Date(refUtc.getTime() - 86_400_000);
  const yesterdayDay = yesterdayUtc.getUTCDay(); // 0 = Domingo .. 6 = Sábado
  // Retroceder hasta el último Domingo completado (si ayer fue Domingo, queda ayer mismo)
  const daysSinceSunday = yesterdayDay; // 0 si Domingo, 1 si Lunes, ..., 6 si Sábado
  const lastCompletedSunday = new Date(
    yesterdayUtc.getTime() - daysSinceSunday * 86_400_000
  );
  // Inicio de la ventana de 4 semanas (Lunes 27 días antes de ese Domingo)
  const firstMonday = new Date(
    lastCompletedSunday.getTime() - 27 * 86_400_000
  );

  const workedDays: Array<{
    date: string;
    weekday: number;
    isWeekend: boolean;
  }> = [];

  for (let offset = 0; offset < 28; offset++) {
    const cur = new Date(firstMonday.getTime() + offset * 86_400_000);
    const weekday = cur.getUTCDay();
    // Lunes (1) y Martes (2) cerrado: NO se crea jornada ni ventas
    if (weekday === 1 || weekday === 2) {
      continue;
    }
    workedDays.push({
      date: cur.toISOString().slice(0, 10),
      weekday,
      isWeekend: weekday === 0 || weekday === 6,
    });
  }

  return workedDays;
}

function roundUpCashBill(amountCop: number, rng: () => number): number {
  const roll = rng();
  if (roll < 0.25) {
    return amountCop; // Efectivo exacto
  }
  const step = amountCop >= 100_000 ? 50_000 : 20_000;
  const rounded = Math.ceil(amountCop / step) * step;
  if (rounded === amountCop && roll > 0.6) {
    return amountCop + 10_000;
  }
  return rounded;
}

/**
 * Limpia únicamente las tablas operativas conservando intacto el menú (`categories`, `products`)
 * y los dispositivos registrados (`device_tokens`), reiniciando el consecutivo a 0 para arrancar en 0001.
 */
export function resetOperationalData(db: SqliteDatabase): void {
  db.pragma('foreign_keys = OFF');
  try {
    const resetTx = db.transaction(() => {
      db.exec(`
        DELETE FROM payments;
        DELETE FROM item_cancellations;
        DELETE FROM order_items;
        DELETE FROM order_batches;
        DELETE FROM table_sessions;
        DELETE FROM extra_tables;
        DELETE FROM cash_expenses;
        DELETE FROM worker_payouts;
        DELETE FROM shift_tip_distributions;
        DELETE FROM cashier_shifts;
        DELETE FROM ticket_sequences;
      `);

      const hasSqliteSeq = db
        .prepare<[], { name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`
        )
        .get();

      if (hasSqliteSeq) {
        db.exec(`
          DELETE FROM sqlite_sequence
          WHERE name IN (
            'payments',
            'item_cancellations',
            'order_items',
            'order_batches',
            'table_sessions',
            'cash_expenses',
            'worker_payouts',
            'shift_tip_distributions',
            'cashier_shifts'
          );
        `);
      }

      db.prepare(
        `INSERT INTO ticket_sequences (name, current_value) VALUES ('INTERNAL_TICKET', 0)`
      ).run();
    });

    resetTx.immediate();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

interface BuiltDemoItem {
  product: ProductRow;
  snapshotName: string;
  quantity: number;
  unitPriceCop: number;
  subtotalCop: number;
  notes: string | null;
  station: Station;
}

const EXPENSE_TEMPLATES: ReadonlyArray<{
  description: string;
  category: ExpenseCategory;
  amountCop: number;
  method: ExpenseSourceMethod;
}> = [
  {
    description: 'Bolsas de hielo para bebidas frías',
    category: 'GASTO_HORMIGA',
    amountCop: 12_000,
    method: 'EFECTIVO',
  },
  {
    description: 'Servilletas y toallas de cocina',
    category: 'ASEO_INSUMOS',
    amountCop: 15_000,
    method: 'EFECTIVO',
  },
  {
    description: 'Jabón desengrasante y esponjas horno',
    category: 'ASEO_INSUMOS',
    amountCop: 18_000,
    method: 'EFECTIVO',
  },
  {
    description: 'Domicilio transporte insumos frescos',
    category: 'TRANSPORTE',
    amountCop: 10_000,
    method: 'EFECTIVO',
  },
  {
    description: 'Bolsas kraft y cajas auxiliares para llevar',
    category: 'GASTO_HORMIGA',
    amountCop: 22_000,
    method: 'NEQUI',
  },
  {
    description: 'Compra urgente limones y hierbabuena',
    category: 'GASTO_HORMIGA',
    amountCop: 14_000,
    method: 'EFECTIVO',
  },
  {
    description: 'Recarga transporte cilindro auxiliar',
    category: 'TRANSPORTE',
    amountCop: 16_000,
    method: 'TRANSFERENCIA',
  },
];

const CANCELLATION_REASONS: ReadonlyArray<string> = [
  'Cliente cambió sabor de bebida antes de preparar',
  'Error de digitación de cantidad por mesero',
  'Cliente canceló unidad adicional antes de marchar',
  'Cambio de entrada solicitado en la mesa',
];

const ITEM_NOTES_POOL: ReadonlyArray<string | null> = [
  null,
  null,
  null,
  null,
  'Bien dorada',
  'Sin cebolla',
  'Poca azúcar',
  'Salsa aparte',
  'Cortada en cuadros',
];

export async function runMonthlyDemoSeed(options?: {
  customDb?: SqliteDatabase;
  resetOnly?: boolean;
  skipBackup?: boolean;
  referenceDate?: string;
}): Promise<DemoSummary> {
  const db = options?.customDb ?? getDb();
  const resetOnly = options?.resetOnly === true;

  // 1. Garantizar que el catálogo oficial de Buona Pizza exista y esté íntegro
  const catalogSummary = seedDatabase(db);

  // 2. Respaldo opcional previo si la base en disco ya tenía movimientos operativos
  let backupFilename: string | null = null;
  if (!db.memory && !options?.skipBackup) {
    const existingData = db
      .prepare<[], { c: number }>(
        `SELECT (SELECT COUNT(*) FROM table_sessions) + (SELECT COUNT(*) FROM cashier_shifts) AS c`
      )
      .get();
    if ((existingData?.c ?? 0) > 0) {
      try {
        const bk = await runDatabaseBackup(db);
        backupFilename = bk.filename;
      } catch (err) {
        console.warn('[Demo Seed] No se pudo crear respaldo previo opcional:', err);
      }
    }
  }

  // 3. Limpiar únicamente las tablas operativas
  resetOperationalData(db);

  const emptyByMethod: Record<PaymentMethod, number> = {
    EFECTIVO: 0,
    PAGO_DIGITAL: 0,
    NEQUI: 0,
    DAVIPLATA: 0,
    TARJETA: 0,
    TRANSFERENCIA: 0,
  };

  if (resetOnly) {
    return {
      resetOnly: true,
      backupFilename,
      categoriesCount: catalogSummary.categoriesCount,
      productsCount: catalogSummary.productsCount,
      startDate: null,
      endDate: null,
      workedDaysCount: 0,
      closedMondaysTuesdaysSkipped: 0,
      totalTicketsCount: 0,
      firstTicketCode: null,
      lastTicketCode: null,
      totalGrossCollectedCop: 0,
      totalNetConsumptionCop: 0,
      totalTipsCop: 0,
      byMethod: emptyByMethod,
      totalPayrollCop: 0,
      totalExpensesCop: 0,
      cancellationsCount: 0,
      cancelledAmountCop: 0,
    };
  }

  // Cargar productos reales desde la BD
  const allProducts = db
    .prepare<[], ProductRow>(
      `SELECT id, category_id, name, price_cop, station, is_available, requires_kds
       FROM products
       WHERE is_available = 1
       ORDER BY id ASC`
    )
    .all();

  const pizzas = allProducts.filter(
    (p) => p.name.startsWith('Pizza ') && !p.name.includes('Pantalón')
  );
  const pantalonPizzas = allProducts.filter((p) => p.name.includes('Pantalón'));
  const lasagnas = allProducts.filter((p) => p.name.startsWith('Lasaña'));
  const pastasAndMeats = allProducts.filter(
    (p) =>
      p.name.startsWith('Spaghetti') ||
      p.name.startsWith('Filete') ||
      p.name === 'Picada'
  );
  const fastMains = allProducts.filter(
    (p) =>
      p.name.startsWith('H. ') ||
      p.name === 'Perro' ||
      p.name.startsWith('Salchipapa') ||
      p.name.startsWith('Arepa')
  );
  const starters = allProducts.filter(
    (p) => p.name.startsWith('Pan de ajo') || p.name.startsWith('Papas')
  );
  const coldDrinks = allProducts.filter(
    (p) =>
      p.name.includes('Limonada') ||
      p.name.includes('Jugo') ||
      p.name.startsWith('Soda') ||
      p.name.startsWith('Gaseosa') ||
      p.name.startsWith('Mandarina') ||
      p.name.startsWith('Jarra')
  );
  const beers = allProducts.filter((p) => p.name.startsWith('Cerveza'));
  const hotDrinks = allProducts.filter(
    (p) =>
      p.name.startsWith('Chocolate') ||
      p.name.startsWith('Café') ||
      p.name.startsWith('Agua de panela')
  );

  const pick = <T>(arr: readonly T[], rng: () => number): T => {
    if (arr.length === 0) {
      throw new Error('Catálogo incompleto para generar simulación mensual.');
    }
    return arr[Math.floor(rng() * arr.length)]!;
  };

  function buildPizzaItem(rng: () => number): BuiltDemoItem {
    const usePantalon = rng() < 0.12 && pantalonPizzas.length > 0;
    const baseProd = usePantalon ? pick(pantalonPizzas, rng) : pick(pizzas, rng);
    const pricing = detectPizzaSizePricing(baseProd.name);
    const flavorCount = usePantalon ? 1 : 1 + Math.floor(rng() * 4); // 1 a 4 sabores reales
    const chosenFlavors: string[] = [];
    while (chosenFlavors.length < flavorCount) {
      const candidate = pick(PIZZA_FLAVORS, rng);
      if (!chosenFlavors.includes(candidate)) {
        chosenFlavors.push(candidate);
      }
    }

    let unitPrice = baseProd.price_cop;
    const extras: string[] = [];

    if (!usePantalon && pricing && rng() < 0.28) {
      unitPrice += pricing.cheese_border_cop;
      extras.push('Borde Queso');
    }
    if (pricing && rng() < 0.22) {
      const additionName = pick(PIZZA_ADDITION_OPTIONS, rng);
      unitPrice += pricing.addition_cop;
      extras.push(`Adición: ${additionName}`);
    }

    const flavorSuffix = ` (${chosenFlavors.join(' / ')})`;
    const extrasSuffix = extras.length > 0 ? ` + ${extras.join(' + ')}` : '';
    const qty = rng() < 0.18 ? 2 : 1;

    return {
      product: baseProd,
      snapshotName: `${baseProd.name}${flavorSuffix}${extrasSuffix}`,
      quantity: qty,
      unitPriceCop: unitPrice,
      subtotalCop: unitPrice * qty,
      notes: pick(ITEM_NOTES_POOL, rng),
      station: baseProd.station,
    };
  }

  function buildRegularItem(prod: ProductRow, qty: number, rng: () => number): BuiltDemoItem {
    const isBeer = prod.name.startsWith('Cerveza');
    const withMichelada = isBeer && rng() < 0.45;
    const unitPrice = prod.price_cop + (withMichelada ? MICHELADA_SURCHARGE_COP : 0);
    const snapshotName = withMichelada
      ? `${prod.name} Michelada`
      : isNaturalJuiceProduct(prod.name)
        ? `${prod.name} (${pick(JUICE_FLAVORS, rng)})`
        : prod.name;
    return {
      product: prod,
      snapshotName,
      quantity: qty,
      unitPriceCop: unitPrice,
      subtotalCop: unitPrice * qty,
      notes: pick(ITEM_NOTES_POOL, rng),
      station: prod.station,
    };
  }

  const refDate = options?.referenceDate ?? getBogotaDateString();
  const workedDays = resolveFourWeeksSchedule(refDate);
  const rng = createDeterministicRng(20261221);

  let ticketCounter = 0;
  let totalGrossCollectedCop = 0;
  let totalNetConsumptionCop = 0;
  let totalTipsCop = 0;
  let totalPayrollCop = 0;
  let totalExpensesCop = 0;
  let cancellationsCount = 0;
  let cancelledAmountCop = 0;
  const byMethod: Record<PaymentMethod, number> = { ...emptyByMethod };

  // Preparar sentencias SQL para inserción rápida y atómica
  const insertShiftStmt = db.prepare(`
    INSERT INTO cashier_shifts (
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
      closing_variance_cop
    ) VALUES (?, 'CLOSED', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSessionStmt = db.prepare(`
    INSERT INTO table_sessions (
      table_number,
      status,
      has_cross_station,
      opened_at,
      closed_at,
      total_cop,
      service_tip_cop,
      shift_id,
      ticket_number
    ) VALUES (?, 'PAID', 0, ?, ?, ?, ?, ?, ?)
  `);

  const insertBatchStmt = db.prepare(`
    INSERT INTO order_batches (
      session_id,
      batch_number,
      idempotency_key,
      has_cross_station,
      created_at
    ) VALUES (?, ?, ?, 0, ?)
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO order_items (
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
      updated_at,
      cancelled_at,
      cancel_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCancellationStmt = db.prepare(`
    INSERT INTO item_cancellations (
      session_id,
      order_item_id,
      product_name_snapshot,
      quantity,
      unit_price_cop,
      subtotal_cop,
      reason,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPaymentStmt = db.prepare(`
    INSERT INTO payments (
      session_id,
      idempotency_key,
      request_key,
      method,
      amount_cop,
      cash_received_cop,
      change_cop,
      payer_label,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPayoutStmt = db.prepare(`
    INSERT INTO worker_payouts (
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
    ) VALUES (?, ?, ?, ?, 'EFECTIVO', NULL, ?, ?, ?, ?, ?, ?)
  `);

  const insertExpenseStmt = db.prepare(`
    INSERT INTO cash_expenses (
      shift_id,
      category,
      description,
      amount_cop,
      source_method,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  // Días con auditoría especial de relevo de base de apertura:
  // Día índice 6 (Semana 2) -> -$5.000 en monedas; Día índice 15 (Semana 4) -> +$2.000 en monedas
  const OPENING_VARIANCE_BY_DAY_INDEX = new Map<
    number,
    { coinsCop: number; note: string }
  >([
    [
      6,
      {
        coinsCop: 15_000, // -$5.000 frente a $20.000 esperados
        note: 'Faltaron $5.000 en monedas de $1.000 al contar cajón en apertura',
      },
    ],
    [
      15,
      {
        coinsCop: 22_000, // +$2.000 frente a $20.000 esperados
        note: 'Sobraron $2.000 en monedas de $500 al recibir base del turno anterior',
      },
    ],
  ]);

  // Días donde sembramos anulaciones unitarias auditadas (1 o 2 por semana = 6 en el mes)
  const CANCELLATION_DAY_INDICES = new Set<number>([1, 4, 7, 11, 14, 18]);

  const seedMonthTx = db.transaction(() => {
    let previousClosingBaseCop = 0;

    for (let dayIdx = 0; dayIdx < workedDays.length; dayIdx++) {
      const dayInfo = workedDays[dayIdx]!;
      const openMinute = dayInfo.isWeekend ? 14 * 60 : 16 * 60; // 14:00 Sáb-Dom, 16:00 Mié-Vie
      const closeMinute = 24 * 60; // 00:00 (medianoche exacta al terminar el turno)

      const shiftOpenedIso = bogotaMinutesToUtcIso(dayInfo.date, openMinute, 0);
      const shiftClosedIso = bogotaMinutesToUtcIso(dayInfo.date, closeMinute, 0);

      const inheritedBaseCop = dayIdx === 0 ? 0 : previousClosingBaseCop;
      const specialOpening = OPENING_VARIANCE_BY_DAY_INDEX.get(dayIdx);
      const openingBillsCop = OPENING_BILLS_COP;
      const openingCoinsCop = specialOpening
        ? specialOpening.coinsCop
        : OPENING_COINS_COP;
      const openingBaseCop = openingBillsCop + openingCoinsCop;
      const openingVarianceCop =
        dayIdx === 0 ? 0 : openingBaseCop - inheritedBaseCop;
      const openingVarianceNote =
        dayIdx === 0
          ? 'Apertura inicial del periodo con base completa ($160.000)'
          : (specialOpening?.note ?? null);

      // Insertar jornada con valores de cierre temporales que actualizamos al cuadrar las ventas del día
      const shiftInsert = insertShiftStmt.run(
        dayInfo.date,
        shiftOpenedIso,
        shiftClosedIso,
        null,
        openingBillsCop,
        openingCoinsCop,
        inheritedBaseCop,
        openingVarianceCop,
        openingVarianceNote,
        OPENING_BILLS_COP,
        OPENING_COINS_COP,
        STANDARD_BASE_COP,
        openingBaseCop,
        0
      );
      const shiftId = Number(shiftInsert.lastInsertRowid);

      // 1. Pagos diarios a los 4 trabajadores en EFECTIVO
      const waiterAndCashierPay = dayInfo.isWeekend ? 80_000 : 64_000;
      const hoursWorked = dayInfo.isWeekend ? 10 : 8;
      const payoutTimeIso = bogotaMinutesToUtcIso(dayInfo.date, 23 * 60 + 35, 0);

      const entryHhMm = dayInfo.isWeekend ? '14:00' : '16:00';
      const dailyWorkers: ReadonlyArray<{
        name: string;
        role: string;
        amount: number;
        entryTime: string;
        exitTime: string;
        workedHours: number;
        hourlyRate: number;
        note: string;
      }> = [
        {
          name: 'Carlos Andrés Pérez',
          role: 'Mesero',
          amount: waiterAndCashierPay,
          entryTime: entryHhMm,
          exitTime: '00:00',
          workedHours: hoursWorked,
          hourlyRate: 8_000,
          note: `Pago por horas (${hoursWorked}h × $8.000)`,
        },
        {
          name: 'Valentina Morales',
          role: 'Caja',
          amount: waiterAndCashierPay,
          entryTime: entryHhMm,
          exitTime: '00:00',
          workedHours: hoursWorked,
          hourlyRate: 8_000,
          note: `Pago por horas (${hoursWorked}h × $8.000)`,
        },
        {
          name: 'Marta Lucía Gómez',
          role: 'Cocina',
          amount: 100_000,
          entryTime: entryHhMm,
          exitTime: '00:00',
          workedHours: hoursWorked,
          hourlyRate: Math.round(100_000 / hoursWorked),
          note: `Jornada cocina (${hoursWorked}h)`,
        },
        {
          name: 'Diego Fernando Ríos',
          role: 'Pizzero',
          amount: 100_000,
          entryTime: entryHhMm,
          exitTime: '00:00',
          workedHours: hoursWorked,
          hourlyRate: Math.round(100_000 / hoursWorked),
          note: `Jornada horno pizzería (${hoursWorked}h)`,
        },
      ];

      let dayCashPayrollCop = 0;
      for (const w of dailyWorkers) {
        insertPayoutStmt.run(
          shiftId,
          w.name,
          w.role,
          w.amount,
          w.entryTime,
          w.exitTime,
          w.workedHours,
          w.hourlyRate,
          w.note,
          payoutTimeIso
        );
        dayCashPayrollCop += w.amount;
        totalPayrollCop += w.amount;
      }

      // 2. Entre 0 y 2 gastos hormiga pequeños por día
      const expensesCount = Math.floor(rng() * 3); // 0, 1 o 2
      let dayCashExpensesCop = 0;
      for (let eIdx = 0; eIdx < expensesCount; eIdx++) {
        const tpl =
          EXPENSE_TEMPLATES[(dayIdx * 3 + eIdx) % EXPENSE_TEMPLATES.length]!;
        const expMinute = openMinute + 90 + eIdx * 140;
        const expIso = bogotaMinutesToUtcIso(dayInfo.date, expMinute, 15);
        insertExpenseStmt.run(
          shiftId,
          tpl.category,
          tpl.description,
          tpl.amountCop,
          tpl.method,
          expIso
        );
        totalExpensesCop += tpl.amountCop;
        if (tpl.method === 'EFECTIVO') {
          dayCashExpensesCop += tpl.amountCop;
        }
      }

      // 3. Cuentas/mesas del día:
      // Entre semana: 7 a 10 cuentas | Fin de semana: 14 a 18 cuentas
      const sessionsCount = dayInfo.isWeekend
        ? 14 + Math.floor(rng() * 5) // 14..18
        : 7 + Math.floor(rng() * 4); // 7..10

      const usableSpanMinutes = closeMinute - openMinute - 65; // margen antes de las 23:55
      let dayCashSalesCop = 0;
      const shouldInjectCancellationToday = CANCELLATION_DAY_INDICES.has(dayIdx);

      for (let sIdx = 0; sIdx < sessionsCount; sIdx++) {
        // Mezclar mesas 1..13 y Para Llevar (0) (~16% para llevar)
        const isTakeaway = sIdx > 0 && rng() < 0.16;
        const tableNumber = isTakeaway
          ? 0
          : ((dayIdx * 5 + sIdx * 3) % 13) + 1;

        const arrivalOffset = Math.floor(
          (usableSpanMinutes * sIdx) / sessionsCount + rng() * 14
        );
        const sessionOpenMin = Math.min(
          closeMinute - 50,
          openMinute + 12 + arrivalOffset
        );
        const stayMinutes = isTakeaway
          ? 18 + Math.floor(rng() * 14)
          : 34 + Math.floor(rng() * 38);
        const sessionCloseMin = Math.min(
          23 * 60 + 52,
          sessionOpenMin + stayMinutes
        );

        const sessionOpenedIso = bogotaMinutesToUtcIso(
          dayInfo.date,
          sessionOpenMin,
          10
        );
        const sessionClosedIso = bogotaMinutesToUtcIso(
          dayInfo.date,
          sessionCloseMin,
          40
        );

        // Construir ítems variados de la mesa
        const round1Items: BuiltDemoItem[] = [];
        // Plato fuerte principal: Pizza combinada (alta frecuencia) + pastas/lasañas/hamburguesas
        round1Items.push(buildPizzaItem(rng));

        if (rng() < 0.55) {
          const secondMainPool =
            rng() < 0.45
              ? lasagnas
              : rng() < 0.75
                ? pastasAndMeats
                : fastMains;
          round1Items.push(
            buildRegularItem(pick(secondMainPool, rng), rng() < 0.25 ? 2 : 1, rng)
          );
        } else if (dayInfo.isWeekend && rng() < 0.45) {
          round1Items.push(buildPizzaItem(rng));
        }

        if (rng() < 0.48) {
          round1Items.push(
            buildRegularItem(pick(starters, rng), rng() < 0.3 ? 2 : 1, rng)
          );
        }

        // Bebidas para la mesa (2 a 4 unidades)
        const drinkPool =
          rng() < 0.72 ? coldDrinks : rng() < 0.88 ? beers : hotDrinks;
        const drinkQty = isTakeaway ? 1 + Math.floor(rng() * 2) : 2 + Math.floor(rng() * 3);
        round1Items.push(buildRegularItem(pick(drinkPool, rng), drinkQty, rng));

        // Segunda ronda ocasional (ej. cervezas / post-bebida)
        const round2Items: BuiltDemoItem[] = [];
        if (!isTakeaway && rng() < 0.28) {
          const extraDrink = rng() < 0.5 ? pick(beers, rng) : pick(coldDrinks, rng);
          round2Items.push(buildRegularItem(extraDrink, 2, rng));
        }

        // Evaluar si en esta mesa aplicamos la anulación unitaria de auditoría del día
        const injectCancelHere = shouldInjectCancellationToday && sIdx === 2;
        let cancelledUnitPrice = 0;
        let cancelledProdName = '';
        let cancelReason = '';

        if (injectCancelHere) {
          // Tomamos la bebida (que tiene drinkQty >= 2) y anulamos 1 unidad
          const targetDrink = round1Items[round1Items.length - 1]!;
          if (targetDrink.quantity < 2) {
            targetDrink.quantity = 2;
            targetDrink.subtotalCop = targetDrink.unitPriceCop * 2;
          }
          cancelledUnitPrice = targetDrink.unitPriceCop;
          cancelledProdName = targetDrink.snapshotName;
          cancelReason =
            CANCELLATION_REASONS[dayIdx % CANCELLATION_REASONS.length]!;
          // Reducir 1 unidad activa como hace cancelOrderItem parcial
          targetDrink.quantity -= 1;
          targetDrink.subtotalCop = targetDrink.unitPriceCop * targetDrink.quantity;
        }

        const activeConsumptionCop = [...round1Items, ...round2Items].reduce(
          (sum, it) => sum + it.subtotalCop,
          0
        );
        // Propina fija: $5.000 por mesa atendida (1..13), $0 Para Llevar (0)
        const serviceTipCop = isTakeaway ? 0 : FIXED_TABLE_TIP_COP;
        const sessionTotalCop = activeConsumptionCop + serviceTipCop;

        ticketCounter += 1;

        const sessionInsert = insertSessionStmt.run(
          tableNumber,
          sessionOpenedIso,
          sessionClosedIso,
          sessionTotalCop,
          serviceTipCop,
          shiftId,
          ticketCounter
        );
        const sessionId = Number(sessionInsert.lastInsertRowid);

        // Insertar Ronda 1
        const batch1Insert = insertBatchStmt.run(
          sessionId,
          1,
          deterministicUuid(rng, 'b1'),
          sessionOpenedIso
        );
        const batch1Id = Number(batch1Insert.lastInsertRowid);

        let lastInsertedItemId = 0;
        for (const it of round1Items) {
          const itemDeliveredIso = bogotaMinutesToUtcIso(
            dayInfo.date,
            Math.min(sessionCloseMin - 4, sessionOpenMin + 16),
            20
          );
          const itemInfo = insertItemStmt.run(
            batch1Id,
            sessionId,
            it.product.id,
            it.snapshotName,
            it.quantity,
            it.unitPriceCop,
            it.subtotalCop,
            it.notes,
            it.station,
            'DELIVERED',
            itemDeliveredIso,
            null,
            null
          );
          lastInsertedItemId = Number(itemInfo.lastInsertRowid);
        }

        if (injectCancelHere && lastInsertedItemId > 0) {
          const cancelIso = bogotaMinutesToUtcIso(
            dayInfo.date,
            sessionOpenMin + 6,
            30
          );
          insertCancellationStmt.run(
            sessionId,
            lastInsertedItemId,
            cancelledProdName,
            1,
            cancelledUnitPrice,
            cancelledUnitPrice,
            cancelReason,
            cancelIso
          );
          cancellationsCount += 1;
          cancelledAmountCop += cancelledUnitPrice;
        }

        // Insertar Ronda 2 si existe
        if (round2Items.length > 0) {
          const batch2Iso = bogotaMinutesToUtcIso(
            dayInfo.date,
            Math.min(sessionCloseMin - 10, sessionOpenMin + 22),
            0
          );
          const batch2Insert = insertBatchStmt.run(
            sessionId,
            2,
            deterministicUuid(rng, 'b2'),
            batch2Iso
          );
          const batch2Id = Number(batch2Insert.lastInsertRowid);
          for (const it of round2Items) {
            insertItemStmt.run(
              batch2Id,
              sessionId,
              it.product.id,
              it.snapshotName,
              it.quantity,
              it.unitPriceCop,
              it.subtotalCop,
              it.notes,
              it.station,
              'DELIVERED',
              sessionClosedIso,
              null,
              null
            );
          }
        }

        // 4. Registrar pago(s) de la cuenta:
        // Aseguramos suficiente efectivo diario para cubrir nómina ($328k/$360k) + gastos y dejar base de $160k
        const minCashNeededSoFar =
          dayCashPayrollCop + dayCashExpensesCop + 40_000;
        const forceCash = dayCashSalesCop < minCashNeededSoFar;
        const reqKey = deterministicUuid(rng, 'pay');

        if (!forceCash && rng() < 0.16 && sessionTotalCop >= 70_000) {
          // Pago mixto (ej. Efectivo + Nequi o Tarjeta)
          const cashPart = Math.floor(sessionTotalCop / 20_000) * 10_000;
          const digitalPart = sessionTotalCop - cashPart;
          const secondMethod: PaymentMethod =
            rng() < 0.55 ? 'NEQUI' : rng() < 0.8 ? 'TARJETA' : 'TRANSFERENCIA';
          const cashReceived = roundUpCashBill(cashPart, rng);

          insertPaymentStmt.run(
            sessionId,
            `${reqKey}:0`,
            reqKey,
            'EFECTIVO',
            cashPart,
            cashReceived,
            cashReceived - cashPart,
            null,
            sessionClosedIso
          );
          insertPaymentStmt.run(
            sessionId,
            `${reqKey}:1`,
            reqKey,
            secondMethod,
            digitalPart,
            digitalPart,
            0,
            null,
            sessionClosedIso
          );

          dayCashSalesCop += cashPart;
          byMethod.EFECTIVO += cashPart;
          byMethod[secondMethod] += digitalPart;
        } else {
          let method: PaymentMethod;
          if (forceCash) {
            method = 'EFECTIVO';
          } else {
            const r = rng();
            if (r < 0.46) method = 'EFECTIVO';
            else if (r < 0.74) method = 'NEQUI';
            else if (r < 0.9) method = 'TARJETA';
            else method = 'TRANSFERENCIA';
          }

          const cashReceived =
            method === 'EFECTIVO'
              ? roundUpCashBill(sessionTotalCop, rng)
              : sessionTotalCop;
          const changeCop =
            method === 'EFECTIVO' ? cashReceived - sessionTotalCop : 0;

          insertPaymentStmt.run(
            sessionId,
            reqKey,
            reqKey,
            method,
            sessionTotalCop,
            cashReceived,
            changeCop,
            null,
            sessionClosedIso
          );

          if (method === 'EFECTIVO') {
            dayCashSalesCop += sessionTotalCop;
          }
          byMethod[method] += sessionTotalCop;
        }

        totalNetConsumptionCop += activeConsumptionCop;
        totalTipsCop += serviceTipCop;
        totalGrossCollectedCop += sessionTotalCop;
      }

      // 5. Calcular cuadre final exacto del turno y dejar $160.000 ($140k billetes + $20k monedas)
      const expectedCashInDrawer =
        openingBaseCop +
        dayCashSalesCop -
        dayCashExpensesCop -
        dayCashPayrollCop;

      // En el día 10 dejamos un sobrante menor realista de +$1.000 en monedas; el resto cuadra exacto ($0)
      const closingVarianceCop = dayIdx === 10 ? 1_000 : 0;
      const countedCashCop = expectedCashInDrawer + closingVarianceCop;
      const cashWithdrawnCop = Math.max(0, countedCashCop - STANDARD_BASE_COP);
      const closingNote =
        closingVarianceCop === 0
          ? `Caja cuadrada. Retiro a gerencia: $${cashWithdrawnCop.toLocaleString('es-CO')} · Base dejada: $160.000`
          : `Sobrante menor +$1.000 en monedas. Retiro: $${cashWithdrawnCop.toLocaleString('es-CO')} · Base dejada: $160.000`;

      db.prepare(
        `UPDATE cashier_shifts
         SET counted_cash_cop = ?,
             closing_variance_cop = ?,
             closing_notes = ?
         WHERE id = ?`
      ).run(countedCashCop, closingVarianceCop, closingNote, shiftId);

      previousClosingBaseCop = STANDARD_BASE_COP;
    }

    // Sincronizar la secuencia atómica de tickets con el último ticket sembrado
    db.prepare(
      `UPDATE ticket_sequences
       SET current_value = ?
       WHERE name = 'INTERNAL_TICKET'`
    ).run(ticketCounter);
  });

  seedMonthTx.immediate();

  return {
    resetOnly: false,
    backupFilename,
    categoriesCount: catalogSummary.categoriesCount,
    productsCount: catalogSummary.productsCount,
    startDate: workedDays[0]?.date ?? null,
    endDate: workedDays[workedDays.length - 1]?.date ?? null,
    workedDaysCount: workedDays.length,
    closedMondaysTuesdaysSkipped: 8,
    totalTicketsCount: ticketCounter,
    firstTicketCode: ticketCounter > 0 ? '0001' : null,
    lastTicketCode:
      ticketCounter > 0 ? String(ticketCounter).padStart(4, '0') : null,
    totalGrossCollectedCop,
    totalNetConsumptionCop,
    totalTipsCop,
    byMethod,
    totalPayrollCop,
    totalExpensesCop,
    cancellationsCount,
    cancelledAmountCop,
  };
}

function formatCopConsole(value: number): string {
  return `$ ${value.toLocaleString('es-CO')} COP`;
}

if (require.main === module) {
  const resetOnly = process.argv.includes('--reset-only');
  const skipBackup = process.argv.includes('--no-backup');

  runMonthlyDemoSeed({ resetOnly, skipBackup })
    .then((summary) => {
      if (summary.backupFilename) {
        console.log(`Respaldo previo creado: ${summary.backupFilename}`);
      }
      if (summary.resetOnly) {
        console.log(
          `[RESET OPERATIVO COMPLETO] Base operativa en cero (consecutivo listo en 0001). Menú intacto: ${summary.categoriesCount} categorías y ${summary.productsCount} productos.`
        );
        return;
      }

      console.log('==============================================================');
      console.log(' BUONA PIZZA · SIEMBRA DEMO MENSUAL COMPLETADA (4 SEMANAS)');
      console.log('==============================================================');
      console.log(
        `Rango simulado         : ${summary.startDate} a ${summary.endDate}`
      );
      console.log(
        `Días trabajados (Mi-Do): ${summary.workedDaysCount} días (${summary.closedMondaysTuesdaysSkipped} Lunes/Martes cerrados)`
      );
      console.log(
        `Menú oficial intacto   : ${summary.categoriesCount} categorías · ${summary.productsCount} productos`
      );
      console.log(
        `Tickets consecutivos   : ${summary.totalTicketsCount} tickets (${summary.firstTicketCode} al ${summary.lastTicketCode})`
      );
      console.log('--------------------------------------------------------------');
      console.log(
        `Consumo neto ventas    : ${formatCopConsole(summary.totalNetConsumptionCop)}`
      );
      console.log(
        `Propinas ($5.000/mesa) : ${formatCopConsole(summary.totalTipsCop)}`
      );
      console.log(
        `TOTAL RECAUDADO        : ${formatCopConsole(summary.totalGrossCollectedCop)}`
      );
      console.log(
        `  - Efectivo           : ${formatCopConsole(summary.byMethod.EFECTIVO)}`
      );
      console.log(
        `  - Nequi              : ${formatCopConsole(summary.byMethod.NEQUI)}`
      );
      console.log(
        `  - Tarjeta            : ${formatCopConsole(summary.byMethod.TARJETA)}`
      );
      console.log(
        `  - Transferencia      : ${formatCopConsole(summary.byMethod.TRANSFERENCIA)}`
      );
      console.log('--------------------------------------------------------------');
      console.log(
        `Nómina (4 trabajadores): ${formatCopConsole(summary.totalPayrollCop)}`
      );
      console.log(
        `Gastos hormiga         : ${formatCopConsole(summary.totalExpensesCop)}`
      );
      console.log(
        `Anulaciones auditadas  : ${summary.cancellationsCount} unidades (${formatCopConsole(summary.cancelledAmountCop)})`
      );
      console.log('==============================================================');
    })
    .catch((err: unknown) => {
      console.error('Error ejecutando seedMonthlyDemo:', err);
      process.exitCode = 1;
    })
    .finally(() => {
      closeDb();
    });
}
