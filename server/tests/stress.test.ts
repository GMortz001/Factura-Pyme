import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  buildPgPoolConfig,
  translateSqlPlaceholdersToPg,
  type PosDatabase,
} from '../src/databaseAdapter';
import { createDatabase, wrapSqliteAsPosDb, type SqliteDatabase } from '../src/db';
import { resetOperationalDataPos } from '../src/services/operationalResetService';
import { getPostgresSchemaSql, POSTGRES_TABLES_IN_ORDER } from '../src/postgresSchema';
import { migrateSqliteToPostgres } from '../src/scripts/migrateSqliteToPostgres';
import { seedDatabase } from '../src/seed';
import { listDatabaseBackups, runDatabaseBackup } from '../src/services/backupService';
import {
  clearRecentNotifications,
  getRecentNotifications,
} from '../src/services/notificationService';

interface MenuProduct {
  id: number;
  category_id: number;
  name: string;
  price_cop: number;
  station: 'PIZZERIA' | 'COCINA';
  is_available: boolean;
}

describe('FACTURA-PYME Fase 1: Backend Blindado y Suite de Estrés', () => {
  let db: SqliteDatabase;
  let dbFilePath: string;
  let app: Express;
  let products: MenuProduct[];

  beforeEach(async () => {
    clearRecentNotifications();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factura-pyme-test-'));
    dbFilePath = path.join(tmpDir, 'pos-stress.db');
    db = createDatabase(dbFilePath);
    seedDatabase(db);
    app = createApp(db);

    const menuRes = await request(app).get('/api/menu').expect(200);
    products = menuRes.body.products as MenuProduct[];
  });

  afterEach(() => {
    if (db && db.open) {
      db.close();
    }
    const dir = path.dirname(dbFilePath);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function findProduct(substring: string): MenuProduct {
    const found = products.find((p) =>
      p.name.toLowerCase().includes(substring.toLowerCase())
    );
    if (!found) {
      throw new Error(`Producto no encontrado en catálogo de prueba: ${substring}`);
    }
    return found;
  }

  it('configura PRAGMAs críticos en SQLite (WAL, foreign_keys, busy_timeout) y siembra catálogo idempotente', async () => {
    const journalMode = db.pragma('journal_mode', { simple: true });
    const foreignKeys = db.pragma('foreign_keys', { simple: true });
    const busyTimeout = db.pragma('busy_timeout', { simple: true });

    expect(String(journalMode).toLowerCase()).toBe('wal');
    expect(foreignKeys).toBe(1);
    expect(busyTimeout).toBe(5000);

    const firstCount = products.length;
    expect(firstCount).toBeGreaterThanOrEqual(40);

    // Re-ejecutar seed 3 veces no debe duplicar ni alterar IDs ni precios enteros
    seedDatabase(db);
    seedDatabase(db);
    seedDatabase(db);

    const menuRes = await request(app).get('/api/menu').expect(200);
    expect(menuRes.body.categories).toHaveLength(16);
    expect(menuRes.body.products).toHaveLength(firstCount);
    expect(menuRes.body.pizza_config.flavors).toHaveLength(24);
    expect(menuRes.body.pizza_config.sizes).toHaveLength(5);
    expect(menuRes.body.michelada_surcharge_cop).toBe(3000);

    for (const prod of menuRes.body.products as MenuProduct[]) {
      expect(Number.isInteger(prod.price_cop)).toBe(true);
      expect(prod.price_cop).toBeGreaterThan(0);
    }

    const tablesRes = await request(app).get('/api/tables').expect(200);
    expect(tablesRes.body.tables).toHaveLength(14); // Mesas 1..13 + 0 (Para Llevar)
  });

  it('1. garantiza precisión aritmética exacta en COP tras múltiples rondas, adiciones, cambios de precio y anulaciones auditadas', async () => {
    const pizza = findProduct('Pizza Mediana'); // 60000
    const burger = findProduct('H. Doble carne'); // 25000
    const limonada = findProduct('Limonada de coco'); // 13000
    const gaseosa = findProduct('Gaseosa 400ml Coca-Cola'); // 7000

    // Rechaza decimales / punto flotante en cantidades
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 5,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: pizza.id, quantity: 1.5 }],
      })
      .expect(400);

    // Ronda 1: 2 Pizzas (90,000) + 3 Limonadas (39,000) = 129,000 COP
    const round1Res = await request(app)
      .post('/api/orders')
      .send({
        table_number: 5,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizza.id, quantity: 2, notes: 'Borde bien dorado' },
          { product_id: limonada.id, quantity: 3 },
        ],
      })
      .expect(201);

    const sessionId = round1Res.body.session.id as number;
    expect(round1Res.body.batch.batch_number).toBe(1);
    expect(round1Res.body.session.total_cop).toBe(2 * pizza.price_cop + 3 * limonada.price_cop);

    // Ronda 2 (adición sobre la misma mesa): 1 Hamburguesa (30,000) + 2 Gaseosas (11,000) = +41,000 -> 170,000 COP
    const round2Res = await request(app)
      .post('/api/orders')
      .send({
        table_number: 5,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: burger.id, quantity: 1, notes: 'Sin cebolla' },
          { product_id: gaseosa.id, quantity: 2 },
        ],
      })
      .expect(201);

    expect(round2Res.body.session.id).toBe(sessionId);
    expect(round2Res.body.batch.batch_number).toBe(2);
    const expectedBeforeCancel =
      2 * pizza.price_cop + 3 * limonada.price_cop + 1 * burger.price_cop + 2 * gaseosa.price_cop;
    expect(round2Res.body.session.total_cop).toBe(expectedBeforeCancel);

    // Verificar inmutabilidad de snapshot: si sube el precio de la pizza en el menú, la cuenta abierta NO cambia
    db.prepare(`UPDATE products SET price_cop = ?, name = ? WHERE id = ?`).run(
      99000,
      'Pizza Pepperoni Edición Inflación',
      pizza.id
    );

    const sessionCheck = await request(app).get(`/api/sessions/${sessionId}`).expect(200);
    expect(sessionCheck.body.session.total_cop).toBe(expectedBeforeCancel);
    const snapshotPizzaItem = (
      sessionCheck.body.items as Array<{ product_id: number; unit_price_cop: number; product_name_snapshot: string }>
    ).find((i) => i.product_id === pizza.id);
    expect(snapshotPizzaItem?.unit_price_cop).toBe(pizza.price_cop);
    expect(snapshotPizzaItem?.product_name_snapshot).toBe(pizza.name);

    // Anulación sin motivo debe fallar con 400
    const burgerItem = (
      round2Res.body.batch.items as Array<{ id: number; product_id: number }>
    ).find((i) => i.product_id === burger.id)!;

    await request(app)
      .delete(`/api/sessions/${sessionId}/items/${burgerItem.id}`)
      .send({})
      .expect(400);

    // Anulación controlada con motivo válido resta exactamente 30,000 COP y deja registro de auditoría
    const cancelRes = await request(app)
      .delete(`/api/sessions/${sessionId}/items/${burgerItem.id}`)
      .send({ reason: 'Cliente cambió de opinión antes de marchar' })
      .expect(200);

    const expectedAfterCancel = expectedBeforeCancel - burger.price_cop;
    expect(cancelRes.body.session.total_cop).toBe(expectedAfterCancel);
    expect(cancelRes.body.audit.subtotal_cop).toBe(burger.price_cop);
    expect(cancelRes.body.audit.reason).toBe('Cliente cambió de opinión antes de marchar');

    // Doble anulación del mismo ítem debe rechazarse con 409
    await request(app)
      .delete(`/api/sessions/${sessionId}/items/${burgerItem.id}`)
      .send({ reason: 'Intento duplicado' })
      .expect(409);

    // Verificar estado en vivo en GET /api/tables
    const tablesRes = await request(app).get('/api/tables').expect(200);
    const table5 = (
      tablesRes.body.tables as Array<{
        table_number: number;
        session_id: number;
        total_cop: number;
        pending_items_count: number;
      }>
    ).find((t) => t.table_number === 5)!;

    expect(table5.session_id).toBe(sessionId);
    expect(table5.total_cop).toBe(expectedAfterCancel);
    // Solo pizzas (2) y limonadas (3) van a KDS; las 2 gaseosas salen de nevera directo por el mesero
    expect(table5.pending_items_count).toBe(2 + 3);
  });

  it('2. garantiza idempotencia real al disparar 5 veces seguidas el mismo POST /api/orders y POST /api/sessions/:id/pay', async () => {
    const lasana = findProduct('Lasaña Mixta'); // 31000 (PIZZERIA)
    const soda = findProduct('Soda de Frutos Rojos'); // 15000 (COCINA)
    const expectedTotal = 2 * lasana.price_cop + 1 * soda.price_cop; // 74000

    const orderKey = crypto.randomUUID();
    const orderPayload = {
      table_number: 9,
      idempotency_key: orderKey,
      items: [
        { product_id: lasana.id, quantity: 2 },
        { product_id: soda.id, quantity: 1 },
      ],
    };

    // Primer envío crea (201), los 4 reintentos siguientes devuelven 200 con la misma transacción
    const firstOrder = await request(app).post('/api/orders').send(orderPayload).expect(201);
    const sessionId = firstOrder.body.session.id as number;
    const batchId = firstOrder.body.batch.id as number;

    for (let attempt = 2; attempt <= 5; attempt++) {
      const replay = await request(app).post('/api/orders').send(orderPayload).expect(200);
      expect(replay.body.idempotent_replay).toBe(true);
      expect(replay.body.batch.id).toBe(batchId);
      expect(replay.body.session.total_cop).toBe(expectedTotal);
    }

    const batchesInDb = db
      .prepare<[number], { count: number }>(
        `SELECT COUNT(*) AS count FROM order_batches WHERE session_id = ?`
      )
      .get(sessionId);
    expect(batchesInDb?.count).toBe(1);

    // Ahora probamos 5 envíos seguidos de POST /api/sessions/:id/pay con el mismo UUID
    const paymentKey = crypto.randomUUID();
    const payPayload = {
      idempotency_key: paymentKey,
      method: 'NEQUI',
      amount_cop: expectedTotal,
    };

    for (let attempt = 1; attempt <= 5; attempt++) {
      const payRes = await request(app)
        .post(`/api/sessions/${sessionId}/pay`)
        .send(payPayload)
        .expect(200);

      expect(payRes.body.session.status).toBe('PAID');
      expect(payRes.body.total_paid_cop).toBe(expectedTotal);
      if (attempt > 1) {
        expect(payRes.body.idempotent_replay).toBe(true);
      }
    }

    const paymentsSum = db
      .prepare<[number], { total: number; rows: number }>(
        `SELECT COALESCE(SUM(amount_cop), 0) AS total, COUNT(*) AS rows
         FROM payments
         WHERE session_id = ?`
      )
      .get(sessionId);

    expect(paymentsSum?.rows).toBe(1);
    expect(paymentsSum?.total).toBe(expectedTotal);

    const dailyRes = await request(app).get('/api/reports/daily').expect(200);
    expect(dailyRes.body.total_collected_cop).toBe(expectedTotal);
    expect(dailyRes.body.by_method.NEQUI).toBe(expectedTotal);

    // Prueba adicional de ráfaga simultánea (Promise.all) con la MISMA llave de idempotencia (doble/quíntuple clic móvil)
    const burstOrderKey = crypto.randomUUID();
    const burstOrderResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/orders')
          .send({
            table_number: 12,
            idempotency_key: burstOrderKey,
            items: [{ product_id: lasana.id, quantity: 1 }],
          })
      )
    );

    for (const r of burstOrderResponses) {
      expect([200, 201]).toContain(r.status);
    }
    const table12SessionId = burstOrderResponses[0]!.body.session.id as number;

    const burstPayKey = crypto.randomUUID();
    const burstPayResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/sessions/${table12SessionId}/pay`)
          .send({
            idempotency_key: burstPayKey,
            method: 'DAVIPLATA',
            amount_cop: lasana.price_cop,
          })
      )
    );

    for (const r of burstPayResponses) {
      expect(r.status).toBe(200);
    }

    const table12Payments = db
      .prepare<[number], { count: number; sum: number }>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cop), 0) AS sum
         FROM payments WHERE session_id = ?`
      )
      .get(table12SessionId);

    expect(table12Payments?.count).toBe(1);
    expect(table12Payments?.sum).toBe(lasana.price_cop);
  });

  it('3. detecta has_cross_station en misma ronda y en rondas separadas (Pizza + Limonada / Hamburguesa) y la recalcula en KDS', async () => {
    const pizza = findProduct('Pizza Mediana'); // PIZZERIA
    const limonada = findProduct('Limonada natural'); // COCINA
    const burger = findProduct('H. Sencilla'); // COCINA

    // Registrar tokens push por estación para validar notificaciones segmentadas
    await request(app)
      .post('/api/devices/register')
      .send({ token: 'fcm-token-pizzeria-tablet-01', role: 'PIZZERIA' })
      .expect(200);
    await request(app)
      .post('/api/devices/register')
      .send({ token: 'fcm-token-cocina-tablet-01', role: 'COCINA' })
      .expect(200);
    await request(app)
      .post('/api/devices/register')
      .send({ token: 'fcm-token-mesero-phone-01', role: 'MESERO' })
      .expect(200);

    // Caso A: Mesa 2 pide Pizza + Limonada en la misma ronda
    const table2Res = await request(app)
      .post('/api/orders')
      .send({
        table_number: 2,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizza.id, quantity: 1 },
          { product_id: limonada.id, quantity: 2 },
        ],
      })
      .expect(201);

    expect(table2Res.body.session.has_cross_station).toBe(true);
    expect(table2Res.body.batch.has_cross_station).toBe(true);

    // Caso B: Mesa 7 pide primero solo Pizza (Ronda 1 -> false) y luego Hamburguesa (Ronda 2 -> true en ambas estaciones)
    const table7Round1 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 7,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: pizza.id, quantity: 1 }],
      })
      .expect(201);

    expect(table7Round1.body.session.has_cross_station).toBe(false);
    expect(table7Round1.body.batch.has_cross_station).toBe(false);
    const table7PizzaItemId = table7Round1.body.batch.items[0].id as number;

    const table7Round2 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 7,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: burger.id, quantity: 1 }],
      })
      .expect(201);

    expect(table7Round2.body.session.has_cross_station).toBe(true);
    expect(table7Round2.body.batch.has_cross_station).toBe(true);

    // Consultar KDS de PIZZERIA: debe mostrar Mesa 2 primero (más antigua) y luego Mesa 7, ambas con alerta cruzada
    const kdsPizzeria = await request(app).get('/api/kds/PIZZERIA').expect(200);
    expect(kdsPizzeria.body.batches).toHaveLength(2);
    expect(kdsPizzeria.body.batches[0].table_number).toBe(2);
    expect(kdsPizzeria.body.batches[0].has_cross_station).toBe(true);
    expect(kdsPizzeria.body.batches[0].cross_station_alert).toBe('⚠️ VA ACOMPAÑADO DE COCINA');

    expect(kdsPizzeria.body.batches[1].table_number).toBe(7);
    expect(kdsPizzeria.body.batches[1].has_cross_station).toBe(true);
    expect(kdsPizzeria.body.batches[1].cross_station_alert).toBe('⚠️ VA ACOMPAÑADO DE COCINA');

    // Consultar KDS de COCINA: ambas mesas deben mostrar alerta de acompañamiento de Pizzería
    const kdsCocina = await request(app).get('/api/kds/COCINA').expect(200);
    expect(kdsCocina.body.batches).toHaveLength(2);
    expect(kdsCocina.body.batches[0].cross_station_alert).toBe('⚠️ VA ACOMPAÑADO DE PIZZERÍA');
    expect(kdsCocina.body.batches[1].cross_station_alert).toBe('⚠️ VA ACOMPAÑADO DE PIZZERÍA');

    // Al pasar la pizza de Mesa 7 a PREPARING, sigue pendiente en KDS -> has_cross_station continúa en true
    const prepRes = await request(app)
      .patch(`/api/kds/items/${table7PizzaItemId}/status`)
      .send({ status: 'PREPARING' })
      .expect(200);
    expect(prepRes.body.session.has_cross_station).toBe(true);

    // Al marcar la pizza de Mesa 7 como READY, ya no quedan ítems pendientes en PIZZERIA para Mesa 7 -> recalcula a false
    const readyRes = await request(app)
      .patch(`/api/kds/items/${table7PizzaItemId}/status`)
      .send({ status: 'READY' })
      .expect(200);
    expect(readyRes.body.session.has_cross_station).toBe(false);

    // Y se emite notificación push incluyendo aviso a MESERO cuando el plato está READY
    const notifications = getRecentNotifications();
    expect(notifications.some((n) => n.targetRole === 'MESERO')).toBe(true);
    expect(notifications.some((n) => n.targetRole === 'PIZZERIA')).toBe(true);
    expect(notifications.some((n) => n.targetRole === 'COCINA')).toBe(true);
  });

  it('4. procesa pagos mixtos (Nequi + Efectivo con devuelta exacta) y bloquea cierres incompletos, sobrepagos o doble cobro', async () => {
    const picada = findProduct('Picada'); // 48000
    const jugo = findProduct('Jugo natural en leche'); // 11000
    const totalBill = picada.price_cop + 2 * jugo.price_cop; // 78000 COP

    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 11,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: picada.id, quantity: 1 },
          { product_id: jugo.id, quantity: 2 },
        ],
      })
      .expect(201);

    const sessionId = orderRes.body.session.id as number;
    const firstItemId = orderRes.body.batch.items[0].id as number;

    // A. Bloquear cierre si falta dinero (ej. intentan cerrar cuenta de 78,000 pagando solo 50,000)
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          { method: 'NEQUI', amount_cop: 30000 },
          { method: 'EFECTIVO', amount_cop: 20000, cash_received_cop: 20000 },
        ],
      })
      .expect(400);

    // Verificar que el rollback atómico no dejó pagos huérfanos y la mesa sigue OPEN
    const checkAfterIncomplete = await request(app).get(`/api/sessions/${sessionId}`).expect(200);
    expect(checkAfterIncomplete.body.session.status).toBe('OPEN');
    expect(checkAfterIncomplete.body.payments).toHaveLength(0);

    // B. Bloquear efectivo recibido inferior al monto en efectivo a cubrir
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          { method: 'NEQUI', amount_cop: 38000 },
          { method: 'EFECTIVO', amount_cop: 40000, cash_received_cop: 35000 },
        ],
      })
      .expect(400);

    // C. Bloquear sobrepago (ej. intentar pagar 80,000 sobre cuenta de 78,000)
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          { method: 'NEQUI', amount_cop: 40000 },
          { method: 'TARJETA', amount_cop: 40000 },
        ],
      })
      .expect(400);

    // D. Pago mixto exacto: Nequi 30,000 + Efectivo (saldo restante) recibiendo +7,000 -> devuelta exacta 7,000 COP
    const nequiPart = 30000;
    const cashPart = totalBill - nequiPart;
    const validPayRes = await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          { method: 'NEQUI', amount_cop: nequiPart },
          { method: 'EFECTIVO', amount_cop: cashPart, cash_received_cop: cashPart + 7000 },
        ],
      })
      .expect(200);

    expect(validPayRes.body.session.status).toBe('PAID');
    expect(validPayRes.body.session.closed_at).toBeTruthy();
    expect(validPayRes.body.total_paid_cop).toBe(totalBill);
    expect(validPayRes.body.remaining_cop).toBe(0);
    expect(validPayRes.body.total_change_cop).toBe(7000);

    // E. Bloquear nuevo pago con otro UUID sobre una mesa ya pagada (409 Conflict)
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'DAVIPLATA',
        amount_cop: totalBill,
      })
      .expect(409);

    // F. Bloquear anulación de ítems después de que la mesa ya fue pagada (409 Conflict)
    await request(app)
      .delete(`/api/sessions/${sessionId}/items/${firstItemId}`)
      .send({ reason: 'Intento tardío post-cierre' })
      .expect(409);
  });

  it('5. PRUEBA DE ESTRÉS Y CONCURRENCIA: soporta 50 peticiones simultáneas (Promise.all) con cuadre contable al 100%', async () => {
    const catalogSample = [
      findProduct('Pizza Grande'), // 75000 PIZZERIA
      findProduct('Lasaña Pollo'), // 33000 PIZZERIA
      findProduct('Filete de Res'), // 34000 COCINA
      findProduct('Spaghetti Carbonara'), // 30000 COCINA
      findProduct('Salchipapa Especial'), // 25000 COCINA
      findProduct('Limonada de cerezada'), // 14000 COCINA
      findProduct('Gaseosa 400ml'), // 6000 COCINA
      findProduct('Café en leche'), // 7000 COCINA
    ];

    // Pre-abrir 5 cuentas (mesas 1..5) para que durante la ráfaga concurrente de 50 peticiones
    // ocurran cierres de caja AL MISMO TIEMPO que aperturas y adiciones en otras mesas.
    const preOpenedSessions: Array<{ sessionId: number; totalCop: number; tableNumber: number }> = [];
    for (let tableNum = 1; tableNum <= 5; tableNum++) {
      const prod = catalogSample[tableNum % catalogSample.length]!;
      const qty = (tableNum % 3) + 1;
      const res = await request(app)
        .post('/api/orders')
        .send({
          table_number: tableNum,
          idempotency_key: crypto.randomUUID(),
          items: [{ product_id: prod.id, quantity: qty }],
        })
        .expect(201);

      preOpenedSessions.push({
        sessionId: res.body.session.id as number,
        totalCop: res.body.session.total_cop as number,
        tableNumber: tableNum,
      });
    }

    // Construimos exactamente 50 peticiones concurrentes mezclando:
    // - 5 cierres de cuenta simultáneos sobre las mesas 1..5 (con distintos métodos y pagos mixtos)
    // - 45 creaciones de pedidos y adiciones de rondas simultáneas repartidas en las mesas 6..13 + 0 (Para Llevar)
    const methods = ['EFECTIVO', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'TRANSFERENCIA'] as const;
    const concurrentRequests: Array<Promise<request.Response>> = [];

    for (const [idx, openSession] of preOpenedSessions.entries()) {
      const methodA = methods[idx % methods.length]!;
      const half = Math.floor(openSession.totalCop / 2);
      const remainder = openSession.totalCop - half;

      concurrentRequests.push(
        request(app)
          .post(`/api/sessions/${openSession.sessionId}/pay`)
          .send({
            idempotency_key: crypto.randomUUID(),
            payments: [
              { method: methodA, amount_cop: half },
              {
                method: 'EFECTIVO',
                amount_cop: remainder,
                cash_received_cop: remainder + 5000,
              },
            ],
          })
      );
    }

    const activeTablesForOrders = [0, 6, 7, 8, 9, 10, 11, 12, 13];
    for (let i = 0; i < 45; i++) {
      const tableNumber = activeTablesForOrders[i % activeTablesForOrders.length]!;
      const prodA = catalogSample[i % catalogSample.length]!;
      const prodB = catalogSample[(i + 3) % catalogSample.length]!;
      const qtyA = (i % 2) + 1;
      const qtyB = ((i + 1) % 3) + 1;

      concurrentRequests.push(
        request(app)
          .post('/api/orders')
          .send({
            table_number: tableNumber,
            idempotency_key: crypto.randomUUID(),
            items: [
              { product_id: prodA.id, quantity: qtyA, notes: `Ráfaga #${i}` },
              { product_id: prodB.id, quantity: qtyB },
            ],
          })
      );
    }

    expect(concurrentRequests).toHaveLength(50);

    // ¡Fuego! 50 operaciones transaccionales concurrentes
    const responses = await Promise.all(concurrentRequests);

    for (const res of responses) {
      expect([200, 201]).toContain(res.status);
    }

    // Cerrar también en paralelo todas las cuentas que quedaron abiertas tras la ráfaga
    const tablesStatusRes = await request(app).get('/api/tables').expect(200);
    const remainingOpen = (
      tablesStatusRes.body.tables as Array<{
        table_number: number;
        status: 'FREE' | 'OCCUPIED';
        session_id: number | null;
        total_cop: number;
      }>
    ).filter((t) => t.status === 'OCCUPIED' && t.session_id !== null);

    expect(remainingOpen.length).toBe(activeTablesForOrders.length);

    const closingWave = remainingOpen.map((table, idx) => {
      const method = methods[idx % methods.length]!;
      return request(app)
        .post(`/api/sessions/${table.session_id!}/pay`)
        .send({
          idempotency_key: crypto.randomUUID(),
          method,
          amount_cop: table.total_cop,
          ...(method === 'EFECTIVO' ? { cash_received_cop: table.total_cop + 10000 } : {}),
        });
    });

    const closingResponses = await Promise.all(closingWave);
    for (const res of closingResponses) {
      expect(res.status).toBe(200);
      expect(res.body.session.status).toBe('PAID');
    }

    // Verificación matemática y contable final al 100% directamente contra SQLite y contra el arqueo diario
    const dbActiveItemsSum = db
      .prepare<[], { total_items_cop: number; items_count: number }>(
        `SELECT
           COALESCE(SUM(subtotal_cop), 0) AS total_items_cop,
           COUNT(*) AS items_count
         FROM order_items
         WHERE prep_status != 'CANCELLED'`
      )
      .get()!;

    const dbClosedPaymentsSum = db
      .prepare<[], { total_payments_cop: number; payments_count: number }>(
        `SELECT
           COALESCE(SUM(p.amount_cop), 0) AS total_payments_cop,
           COUNT(p.id) AS payments_count
         FROM payments p
         INNER JOIN table_sessions ts ON ts.id = p.session_id
         WHERE ts.status = 'PAID'`
      )
      .get()!;

    const dbPaidSessionsSum = db
      .prepare<[], { total_sessions_cop: number; sessions_count: number }>(
        `SELECT
           COALESCE(SUM(total_cop), 0) AS total_sessions_cop,
           COUNT(*) AS sessions_count
         FROM table_sessions
         WHERE status = 'PAID'`
      )
      .get()!;

    expect(dbActiveItemsSum.items_count).toBe(5 + 45 * 2); // 95 líneas de pedido procesadas sin perder ni una
    expect(dbActiveItemsSum.total_items_cop).toBeGreaterThan(0);

    // Cuadre contable exacto al peso: Pagos cerrados === Order Items activos === Total sesiones PAID
    expect(dbClosedPaymentsSum.total_payments_cop).toBe(dbActiveItemsSum.total_items_cop);
    expect(dbPaidSessionsSum.total_sessions_cop).toBe(dbActiveItemsSum.total_items_cop);
    expect(dbPaidSessionsSum.sessions_count).toBe(5 + activeTablesForOrders.length); // 14 cuentas cerradas

    // Cuadre exacto contra GET /api/reports/daily y desglose por método de pago
    const reportRes = await request(app).get('/api/reports/daily').expect(200);
    expect(reportRes.body.total_collected_cop).toBe(dbActiveItemsSum.total_items_cop);
    expect(reportRes.body.attended_sessions_count).toBe(14);
    expect(reportRes.body.open_sessions_count).toBe(0);

    const sumByMethods =
      (reportRes.body.by_method.EFECTIVO as number) +
      (reportRes.body.by_method.NEQUI as number) +
      (reportRes.body.by_method.DAVIPLATA as number) +
      (reportRes.body.by_method.TARJETA as number) +
      (reportRes.body.by_method.TRANSFERENCIA as number);

    expect(sumByMethods).toBe(dbActiveItemsSum.total_items_cop);
  });

  it('6. valida catálogo Buona Pizza (1-4 sabores sin recargo, Borde Queso, Adición, Pizza Pantalón 1 sabor, Lasañas/Pan de Ajo en PIZZERIA y Michelada +$3.000) e historial operativo', async () => {
    const pizzaMediana = findProduct('Pizza Mediana'); // 60000 (Borde 11000, Adición 9000)
    const pizzaExtra = findProduct('Pizza Extra Grande'); // 86000 (Borde 15000, Adición 11000)
    const pantalonPersonal = findProduct('Pizza Pantalón Personal'); // 44000
    const panDeAjoSimple = findProduct('Pan de ajo (3 unidades)'); // 6000 PIZZERIA
    const panDeAjo = findProduct('Pan de ajo relleno (3 unidades / pollo-champiñón)'); // 12000 PIZZERIA
    const lasanaPollo = findProduct('Lasaña Pollo'); // 33000 PIZZERIA
    const papas = findProduct('Papas a la francesa'); // 8000 COCINA
    const poker = findProduct('Cerveza Póker'); // 7000 -> Michelada 10000
    const clubColombia = findProduct('Cerveza Club Colombia'); // 8000 -> Michelada 11000

    expect(panDeAjoSimple.station).toBe('PIZZERIA');
    expect(panDeAjoSimple.price_cop).toBe(6000);
    expect(panDeAjo.station).toBe('PIZZERIA');
    expect(panDeAjo.price_cop).toBe(12000);
    expect(lasanaPollo.station).toBe('PIZZERIA');
    expect(papas.station).toBe('COCINA');

    // A. Rechazar 5 sabores en pizza (máximo 4)
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: pizzaMediana.id,
            flavors: ['Hawaiana', 'Pocha', 'Peperoni', 'Carnes', 'Mexicana'],
            quantity: 1,
          },
        ],
      })
      .expect(400);

    // B. Rechazar más de 1 sabor en Pizza Pantalón
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: pantalonPersonal.id,
            flavors: ['Hawaiana', 'Peperoni'],
            quantity: 1,
          },
        ],
      })
      .expect(400);

    // C. Rechazar Michelada en un producto que no sea cerveza
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: papas.id,
            michelada: true,
            quantity: 1,
          },
        ],
      })
      .expect(400);

    // D. Pedido real Buona Pizza:
    // - Pizza Mediana 4 sabores sin recargo + Borde Queso (+11,000) + 2 Adiciones nombradas (+18,000) = 89,000
    // - Pizza Extra Grande 2 sabores sin recargo = 86,000
    // - Pizza Pantalón Personal 1 sabor = 44,000
    // - Cerveza Póker Michelada = 10,000
    // - Cerveza Club Colombia Michelada = 11,000
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: pizzaMediana.id,
            flavors: ['Hawaiana', 'Buona Pizza', 'Endiablada', 'Tres Quesos'],
            cheese_border: true,
            additions: ['Maduro (solo en Hawaiana)', 'Extra Queso (Toda la pizza)'],
            quantity: 1,
            notes: 'Masa más crocante',
          },
          {
            product_id: pizzaExtra.id,
            flavors: ['Pizza Costilla BBQ', 'Marranita'],
            quantity: 1,
          },
          {
            product_id: pantalonPersonal.id,
            flavors: ['Peperoni'],
            quantity: 1,
          },
          {
            product_id: poker.id,
            michelada: true,
            quantity: 1,
          },
          {
            product_id: clubColombia.id,
            michelada: true,
            quantity: 1,
          },
        ],
      })
      .expect(201);

    const items = orderRes.body.batch.items as Array<{
      id: number;
      product_name_snapshot: string;
      unit_price_cop: number;
      station: string;
    }>;

    expect(items[0]?.unit_price_cop).toBe(60000 + 11000 + 9000 * 2);
    expect(items[0]?.product_name_snapshot).toContain('Borde Queso');
    expect(items[0]?.product_name_snapshot).toContain(
      'Adiciones: Maduro (solo en Hawaiana), Extra Queso (Toda la pizza)'
    );
    expect(items[1]?.unit_price_cop).toBe(86000);
    expect(items[2]?.unit_price_cop).toBe(44000);
    expect(items[2]?.product_name_snapshot).toBe('Pizza Pantalón Personal (Peperoni)');
    expect(items[3]?.unit_price_cop).toBe(10000);
    expect(items[3]?.product_name_snapshot).toBe('Cerveza Póker Michelada');
    expect(items[4]?.unit_price_cop).toBe(11000);
    expect(items[4]?.product_name_snapshot).toBe('Cerveza Club Colombia Michelada');

    const expectedTotal = 89000 + 86000 + 44000 + 10000 + 11000;
    expect(orderRes.body.session.total_cop).toBe(expectedTotal);
    expect(orderRes.body.session.has_cross_station).toBe(true);

    // Despachar ítems en KDS y verificar historiales de Pizzería, Cocina, Mesero y Caja
    for (const it of items) {
      await request(app)
        .patch(`/api/kds/items/${it.id}/status`)
        .send({ status: 'READY' })
        .expect(200);
    }

    const pizzeriaHistory = await request(app).get('/api/kds/PIZZERIA/history').expect(200);
    expect(pizzeriaHistory.body.dispatched_units_count).toBe(3);

    const cocinaHistory = await request(app).get('/api/kds/COCINA/history').expect(200);
    expect(cocinaHistory.body.dispatched_units_count).toBe(2);

    const sessionId = orderRes.body.session.id as number;
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'TRANSFERENCIA',
        amount_cop: expectedTotal,
      })
      .expect(200);

    const waiterHistory = await request(app).get('/api/tables/history').expect(200);
    expect(waiterHistory.body.total_sessions_count).toBe(1);
    expect(waiterHistory.body.sessions[0].total_cop).toBe(expectedTotal);

    const cashierHistory = await request(app).get('/api/reports/history').expect(200);
    expect(cashierHistory.body.closed_sessions).toHaveLength(1);
    expect(cashierHistory.body.closed_sessions[0].total_cop).toBe(expectedTotal);

    // E. Verificar que Gaseosas, Aguas y Cervezas normales (nevera) NO entran a KDS de Cocina
    //    ni disparan alerta cruzada, mientras que Cerveza Michelada SÍ entra a Cocina
    const gaseosa15 = findProduct('Gaseosa 1.5L Coca-Cola'); // 12000
    const agua = findProduct('Botella de agua'); // 5000
    const fridgeOrderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 8,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizzaMediana.id, flavors: ['Hawaiana'], quantity: 1 },
          { product_id: gaseosa15.id, quantity: 1 },
          { product_id: agua.id, quantity: 1 },
          { product_id: poker.id, quantity: 1 },
        ],
      })
      .expect(201);

    expect(fridgeOrderRes.body.session.total_cop).toBe(60000 + 12000 + 5000 + 7000);
    expect(fridgeOrderRes.body.session.has_cross_station).toBe(false);

    const fridgeItems = fridgeOrderRes.body.batch.items as Array<{
      id: number;
      product_name_snapshot: string;
      prep_status: string;
    }>;
    // La pizza queda PENDING en Pizzería; las bebidas de nevera quedan READY para que el mesero confirme entrega
    expect(fridgeItems[0]?.prep_status).toBe('PENDING');
    expect(fridgeItems[1]?.prep_status).toBe('READY');
    expect(fridgeItems[2]?.prep_status).toBe('READY');
    expect(fridgeItems[3]?.prep_status).toBe('READY');

    // El mesero marca manualmente la gaseosa como entregada
    const deliveredRes = await request(app)
      .patch(`/api/kds/items/${fridgeItems[1]!.id}/status`)
      .send({ status: 'DELIVERED' })
      .expect(200);
    expect(deliveredRes.body.item.prep_status).toBe('DELIVERED');

    const cocinaAfterFridge = await request(app).get('/api/kds/COCINA').expect(200);
    expect(cocinaAfterFridge.body.items).toHaveLength(0);
  });

  it('7. valida PIN de Caja, traslado de cuenta entre mesas, gestión de agotados y respaldo en caliente SQLite', async () => {
    // A. PIN de Caja y acceso por roles (Mesero 1111, Caja 1234, Gerente 9999)
    await request(app)
      .post('/api/auth/cashier-pin')
      .send({ pin: '0000' })
      .expect(401);

    const validPinRes = await request(app)
      .post('/api/auth/cashier-pin')
      .send({ pin: '1234' })
      .expect(200);
    expect(validPinRes.body.valid).toBe(true);

    const waiterLogin = await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: '1111' })
      .expect(200);
    expect(waiterLogin.body.allowed_views).toEqual(['MESERO']);
    expect(typeof waiterLogin.body.session_token).toBe('string');

    // Gerente ya no usa PIN operativo: debe ingresar con correo y contraseña en /api/management/login
    await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'GERENTE', pin: '9999' })
      .expect(400);

    // B. Traslado de cuenta entre mesas (Mesa 2 -> Mesa 7 libre; rechazar hacia Mesa 9 ocupada)
    const picada = findProduct('Picada'); // 48000
    const limonada = findProduct('Limonada de coco'); // 13000

    const mesa2Res = await request(app)
      .post('/api/orders')
      .send({
        table_number: 2,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: picada.id, quantity: 1 }],
      })
      .expect(201);

    await request(app)
      .post('/api/orders')
      .send({
        table_number: 9,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: limonada.id, quantity: 1 }],
      })
      .expect(201);

    const sessionIdMesa2 = mesa2Res.body.session.id as number;

    // Bloquear traslado hacia Mesa 9 que ya está ocupada
    await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/transfer`)
      .send({ target_table_number: 9 })
      .expect(409);

    // Trasladar hacia Mesa 7 (libre)
    const transferRes = await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/transfer`)
      .send({ target_table_number: 7 })
      .expect(200);
    expect(transferRes.body.from_table_number).toBe(2);
    expect(transferRes.body.to_table_number).toBe(7);
    expect(transferRes.body.session.total_cop).toBe(48000);

    const tablesAfterTransfer = await request(app).get('/api/tables').expect(200);
    const liveTables = tablesAfterTransfer.body.tables as Array<{
      table_number: number;
      status: string;
      session_id: number | null;
      total_cop: number;
    }>;
    expect(liveTables.find((t) => t.table_number === 2)?.status).toBe('FREE');
    expect(liveTables.find((t) => t.table_number === 7)?.session_id).toBe(sessionIdMesa2);
    expect(liveTables.find((t) => t.table_number === 7)?.total_cop).toBe(48000);

    // C. Gestión de agotados (desactivar producto, verificar ocultamiento y bloqueo de pedido, luego reactivar)
    await request(app)
      .patch(`/api/menu/products/${picada.id}/availability`)
      .send({ is_available: false })
      .expect(200);

    const publicMenuAfterDisable = await request(app).get('/api/menu').expect(200);
    const publicIds = (publicMenuAfterDisable.body.products as Array<{ id: number }>).map(
      (p) => p.id
    );
    expect(publicIds).not.toContain(picada.id);

    const manageMenu = await request(app).get('/api/menu/manage').expect(200);
    const managedPicada = (
      manageMenu.body.products as Array<{ id: number; is_available: boolean }>
    ).find((p) => p.id === picada.id);
    expect(managedPicada?.is_available).toBe(false);

    // Intentar pedir un producto agotado devuelve 409 Conflict
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 4,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: picada.id, quantity: 1 }],
      })
      .expect(409);

    // Reactivar producto
    await request(app)
      .patch(`/api/menu/products/${picada.id}/availability`)
      .send({ is_available: true })
      .expect(200);

    // D. Respaldo en caliente de SQLite en directorio aislado
    const tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factura-pyme-bk-'));
    try {
      const backupRes = await runDatabaseBackup(db, tempBackupDir);
      expect(backupRes.filename).toMatch(/^factura-pyme-.*\.db$/);
      expect(backupRes.size_bytes).toBeGreaterThan(0);
      expect(backupRes.retained_count).toBe(1);
      expect(listDatabaseBackups(tempBackupDir)).toHaveLength(1);
    } finally {
      fs.rmSync(tempBackupDir, { recursive: true, force: true });
    }

    // E. Anulación completa de mesa abierta (clientes se retiraron)
    // Rechazar rol Mesero o sin rol autorizado (exclusivo CAJERO / GERENTE)
    await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/cancel`)
      .set('x-access-role', 'MESERO')
      .send({ reason: 'Intento desde mesero' })
      .expect(403);

    await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/cancel`)
      .send({ reason: 'Sin rol' })
      .expect(403);

    // Rechazar si no trae motivo válido
    await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/cancel`)
      .set('x-access-role', 'CAJERO')
      .send({ reason: '' })
      .expect(400);

    const cancelMesa7Res = await request(app)
      .post(`/api/sessions/${sessionIdMesa2}/cancel`)
      .set('x-access-role', 'CAJERO')
      .send({ reason: 'Clientes se retiraron antes de consumir' })
      .expect(200);
    expect(cancelMesa7Res.body.session.status).toBe('CANCELLED');
    expect(cancelMesa7Res.body.session.total_cop).toBe(0);
    expect(cancelMesa7Res.body.cancelled_items_count).toBe(1);

    // La mesa 7 queda libre al instante y sus ítems desaparecen del KDS de Cocina
    const tablesAfterCancel = await request(app).get('/api/tables').expect(200);
    const liveAfterCancel = tablesAfterCancel.body.tables as Array<{
      table_number: number;
      status: string;
    }>;
    expect(liveAfterCancel.find((t) => t.table_number === 7)?.status).toBe('FREE');

    const cocinaAfterCancel = await request(app).get('/api/kds/COCINA').expect(200);
    const remainingIds = (cocinaAfterCancel.body.items as Array<{ session_id: number }>).map(
      (i) => i.session_id
    );
    expect(remainingIds).not.toContain(sessionIdMesa2);

    // F. Cobro con servicio voluntario opcional (10% legal en Colombia)
    const mesa9SessionId = liveAfterCancel.find((t) => t.table_number === 9)
      ? (
          await request(app).get('/api/tables').expect(200)
        ).body.tables.find((t: { table_number: number }) => t.table_number === 9).session_id
      : null;
    expect(mesa9SessionId).not.toBeNull();
    // Mesa 9 tiene 1 Limonada de coco ($13.000) + 10% servicio voluntario ($1.300) = $14.300
    const payWithTipRes = await request(app)
      .post(`/api/sessions/${mesa9SessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'NEQUI',
        amount_cop: 14300,
        service_tip_cop: 1300,
      })
      .expect(200);
    expect(payWithTipRes.body.session.status).toBe('PAID');
    expect(payWithTipRes.body.session.total_cop).toBe(14300);
    expect(payWithTipRes.body.session.service_tip_cop).toBe(1300);

    const dailyReportWithTip = await request(app).get('/api/reports/daily').expect(200);
    expect(dailyReportWithTip.body.total_collected_cop).toBe(14300);
    expect(dailyReportWithTip.body.total_service_tips_cop).toBe(1300);
  });

  it('8. controla jornadas operativas de caja que cruzan medianoche hasta cierre manual', async () => {
    const perro = findProduct('Perro'); // 12000

    // Abrir jornada explícitamente con fecha operativa 2026-12-19 (simula inicio del 19)
    const openShiftRes = await request(app)
      .post('/api/reports/shifts/open')
      .send({ business_date: '2026-12-19' })
      .expect(201);
    const shift19Id = openShiftRes.body.shift.id as number;
    expect(openShiftRes.body.shift.business_date).toBe('2026-12-19');

    // Simular venta aunque el reloj ya esté en otro día calendario: sigue bajo la jornada 2026-12-19
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 5,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: perro.id, quantity: 2 }],
      })
      .expect(201);
    const sessionId = orderRes.body.session.id as number;

    // Bloquear cierre de turno mientras exista una mesa abierta sin cobrar (409)
    await request(app)
      .post('/api/reports/shifts/close')
      .send({ notes: 'Intento con mesa abierta' })
      .expect(409);

    // Cobrar la mesa 5 ($24.000)
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: 24000,
        cash_received_cop: 30000,
      })
      .expect(200);

    // El arqueo en vivo reporta exactamente la jornada 2026-12-19 abierta
    const liveReport = await request(app).get('/api/reports/daily').expect(200);
    expect(liveReport.body.date).toBe('2026-12-19');
    expect(liveReport.body.shift?.id).toBe(shift19Id);
    expect(liveReport.body.total_collected_cop).toBe(24000);

    // Cerrar manualmente la jornada del 19 (ej. a las 3:00 a.m.)
    const closeShiftRes = await request(app)
      .post('/api/reports/shifts/close')
      .send({ notes: 'Cierre a las 3:00 a.m. sin novedades' })
      .expect(200);
    expect(closeShiftRes.body.shift.status).toBe('CLOSED');
    expect(closeShiftRes.body.shift.total_collected_cop).toBe(24000);

    // Una nueva venta posterior abre automáticamente una nueva jornada limpia ($12.000)
    const nextDayOrder = await request(app)
      .post('/api/orders')
      .send({
        table_number: 1,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: perro.id, quantity: 1 }],
      })
      .expect(201);

    await request(app)
      .post(`/api/sessions/${nextDayOrder.body.session.id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'NEQUI',
        amount_cop: 12000,
      })
      .expect(200);

    const nextLiveReport = await request(app).get('/api/reports/daily').expect(200);
    expect(nextLiveReport.body.shift?.id).not.toBe(shift19Id);
    expect(nextLiveReport.body.total_collected_cop).toBe(12000);

    // Consultar la jornada cerrada del 19 por shiftId sigue intacta con sus $24.000
    const closed19Report = await request(app)
      .get(`/api/reports/daily?shiftId=${shift19Id}`)
      .expect(200);
    expect(closed19Report.body.total_collected_cop).toBe(24000);
  });

  it('9. gestiona base inicial (billetes + monedas) y gastos hormiga con cuadre exacto de efectivo en cajón', async () => {
    const picada = findProduct('Picada'); // 48000

    // Abrir jornada con base de $200.000 ($180.000 billetes + $20.000 monedas)
    await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-20',
        opening_bills_cop: 180000,
        opening_coins_cop: 20000,
      })
      .expect(201);

    // Ajustar la base mientras el turno está abierto ($150.000 billetes + $20.000 monedas = $170.000)
    const baseUpdateRes = await request(app)
      .patch('/api/reports/shifts/base')
      .send({ opening_bills_cop: 150000, opening_coins_cop: 20000 })
      .expect(200);
    expect(baseUpdateRes.body.shift.opening_bills_cop).toBe(150000);
    expect(baseUpdateRes.body.shift.opening_coins_cop).toBe(20000);

    // Registrar venta en efectivo de $48.000
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 4,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: picada.id, quantity: 1 }],
      })
      .expect(201);

    await request(app)
      .post(`/api/sessions/${orderRes.body.session.id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: 48000,
        cash_received_cop: 50000,
      })
      .expect(200);

    // Registrar 2 gastos hormiga: $12.000 en efectivo (jabones) y $8.000 por Nequi (bolsas)
    const exp1Res = await request(app)
      .post('/api/reports/expenses')
      .send({
        category: 'GASTO_HORMIGA',
        description: 'Jabones a vendedor ambulante',
        amount_cop: 12000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    const exp2Res = await request(app)
      .post('/api/reports/expenses')
      .send({
        category: 'ASEO_INSUMOS',
        description: 'Bolsas y servilletas',
        amount_cop: 8000,
        source_method: 'NEQUI',
      })
      .expect(201);

    // Verificar arqueo diario exacto:
    // - Base: $170.000 ($150k billetes + $20k monedas)
    // - Ventas efectivo: $48.000
    // - Gastos totales: $20.000 (de los cuales $12.000 salieron en efectivo de caja)
    // - Efectivo neto de ventas: $48.000 - $12.000 = $36.000
    // - Efectivo esperado en cajón: $170.000 + $48.000 - $12.000 = $206.000
    const reportRes = await request(app).get('/api/reports/daily').expect(200);
    expect(reportRes.body.opening_bills_cop).toBe(150000);
    expect(reportRes.body.opening_coins_cop).toBe(20000);
    expect(reportRes.body.opening_base_cop).toBe(170000);
    expect(reportRes.body.total_expenses_cop).toBe(20000);
    expect(reportRes.body.cash_expenses_cop).toBe(12000);
    expect(reportRes.body.net_cash_sales_cop).toBe(36000);
    expect(reportRes.body.expected_cash_in_drawer_cop).toBe(206000);

    // Eliminar gasto #2 mientras la jornada está abierta
    await request(app)
      .delete(`/api/reports/expenses/${exp2Res.body.expense.id}`)
      .expect(200);

    const listAfterDelete = await request(app).get('/api/reports/expenses').expect(200);
    expect(listAfterDelete.body.expenses).toHaveLength(1);
    expect(listAfterDelete.body.total_expenses_cop).toBe(12000);

    // Cerrar jornada y verificar que ya no se puede borrar un gasto de turno cerrado (409)
    await request(app).post('/api/reports/shifts/close').send({}).expect(200);

    await request(app)
      .delete(`/api/reports/expenses/${exp1Res.body.expense.id}`)
      .expect(409);
  });

  it('10. permite crear mesas extra dinámicas (ej. Parqueadero / Mesa 14+), tomar pedidos y eliminarlas al quedar libres', async () => {
    const perro = findProduct('Perro'); // 12000

    // Antes de crear Mesa 14, pedir en Mesa 14 debe fallar (400)
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 14,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: perro.id, quantity: 1 }],
      })
      .expect(400);

    // Crear Mesa extra 14 consecutiva sin referencia -> "Mesa 14+"
    const extraRes = await request(app)
      .post('/api/tables/extra')
      .send({})
      .expect(201);
    expect(extraRes.body.table.table_number).toBe(14);
    expect(extraRes.body.table.label).toBe('Mesa 14+');

    // Crear siguiente Mesa extra 15 con referencia opcional -> "Mesa 15+ · Ventana"
    const extra15Res = await request(app)
      .post('/api/tables/extra')
      .send({ label: 'Ventana' })
      .expect(201);
    expect(extra15Res.body.table.table_number).toBe(15);
    expect(extra15Res.body.table.label).toBe('Mesa 15+ · Ventana');
    await request(app).delete('/api/tables/extra/15').expect(200);

    // Tomar pedido en Mesa 14
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 14,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: perro.id, quantity: 2 }],
      })
      .expect(201);
    expect(orderRes.body.session.total_cop).toBe(24000);

    // No se puede eliminar Mesa 14 mientras esté ocupada (409)
    await request(app).delete('/api/tables/extra/14').expect(409);

    // Cobrar Mesa 14 y luego eliminarla limpiamente
    await request(app)
      .post(`/api/sessions/${orderRes.body.session.id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: 24000,
      })
      .expect(200);

    await request(app).delete('/api/tables/extra/14').expect(200);

    const tablesRes = await request(app).get('/api/tables').expect(200);
    const numbers = (tablesRes.body.tables as Array<{ table_number: number }>).map(
      (t) => t.table_number
    );
    expect(numbers).not.toContain(14);
  });

  it('14. consecutivo atómico de ticket, READY en mapa de mesas, sincronía viva KDS, anulación unidad por unidad, pagos a trabajadores y exportación Excel', async () => {
    const pizza = findProduct('Pizza Mediana');
    const burger = findProduct('H. Doble carne');
    const limonada = findProduct('Limonada de coco');

    // 1. Crear orden con ítems en ambas estaciones (PIZZERIA + COCINA) y cantidad múltiple (3 limonadas)
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizza.id, quantity: 1 },
          { product_id: burger.id, quantity: 1 },
          { product_id: limonada.id, quantity: 3 },
        ],
      })
      .expect(201);

    const sessionId = orderRes.body.session.id as number;
    const createdItems = orderRes.body.batch.items as Array<{
      id: number;
      product_id: number;
      quantity: number;
      station: string;
    }>;
    const pizzaItem = createdItems.find((i) => i.product_id === pizza.id)!;
    const burgerItem = createdItems.find((i) => i.product_id === burger.id)!;
    const limonadaItem = createdItems.find((i) => i.product_id === limonada.id)!;

    // 2. Sincronía viva KDS: Cocina pasa hamburguesa a PREPARING y Pizzería ve counterpart_status
    await request(app)
      .patch(`/api/kds/items/${burgerItem.id}/status`)
      .send({ status: 'PREPARING' })
      .expect(200);

    const pizzeriaKds = await request(app).get('/api/kds/PIZZERIA').expect(200);
    const batchCard = (
      pizzeriaKds.body.batches as Array<{
        session_id: number;
        has_cross_station: boolean;
        counterpart_status: {
          station: string;
          status: string;
          preparing_count: number;
          pending_count: number;
          summary_label: string;
        } | null;
      }>
    ).find((b) => b.session_id === sessionId);

    expect(batchCard?.has_cross_station).toBe(true);
    expect(batchCard?.counterpart_status).not.toBeNull();
    expect(batchCard?.counterpart_status?.station).toBe('COCINA');
    expect(batchCard?.counterpart_status?.status).toBe('PREPARING');
    expect(batchCard?.counterpart_status?.preparing_count).toBe(1);
    expect(batchCard?.counterpart_status?.pending_count).toBe(3);

    // 3. Marcar pizza como READY y verificar ready_items_count en GET /api/tables
    await request(app)
      .patch(`/api/kds/items/${pizzaItem.id}/status`)
      .send({ status: 'READY' })
      .expect(200);

    const tablesRes = await request(app).get('/api/tables').expect(200);
    const table3 = (
      tablesRes.body.tables as Array<{ table_number: number; ready_items_count: number }>
    ).find((t) => t.table_number === 3);
    expect(table3?.ready_items_count).toBe(1);

    // 4. Anulación unidad por unidad (1 de 3 limonadas) con auditoría en item_cancellations
    const partialCancel = await request(app)
      .delete(`/api/sessions/${sessionId}/items/${limonadaItem.id}`)
      .send({ reason: 'Cliente pidió solo 2 limonadas', quantity: 1 })
      .expect(200);

    expect(partialCancel.body.cancelled_quantity).toBe(1);
    expect(partialCancel.body.remaining_quantity).toBe(2);
    expect(partialCancel.body.cancelled_item.quantity).toBe(2);
    expect(partialCancel.body.cancelled_item.prep_status).not.toBe('CANCELLED');
    expect(partialCancel.body.audit.quantity).toBe(1);
    expect(partialCancel.body.audit.subtotal_cop).toBe(limonada.price_cop);

    const expectedTotalAfterPartial =
      pizza.price_cop + burger.price_cop + 2 * limonada.price_cop;
    expect(partialCancel.body.session.total_cop).toBe(expectedTotalAfterPartial);

    // 5. Cobrar sesión y verificar consecutivo atómico 0001
    const pay1 = await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: expectedTotalAfterPartial,
      })
      .expect(200);
    expect(pay1.body.session.ticket_number).toBe(1);

    // Una mesa anulada no debe consumir consecutivo de ticket
    const orderCancelled = await request(app)
      .post('/api/orders')
      .send({
        table_number: 4,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: burger.id, quantity: 1 }],
      })
      .expect(201);
    await request(app)
      .post(`/api/sessions/${orderCancelled.body.session.id}/cancel`)
      .set('x-access-role', 'GERENTE')
      .send({ reason: 'Mesa abierta por error' })
      .expect(200);

    // Segunda cuenta pagada recibe consecutivo 2 (sin saltos)
    const order2 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 4,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: burger.id, quantity: 1 }],
      })
      .expect(201);
    const pay2 = await request(app)
      .post(`/api/sessions/${order2.body.session.id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'NEQUI',
        amount_cop: burger.price_cop,
      })
      .expect(200);
    expect(pay2.body.session.ticket_number).toBe(2);

    // 6. Pagos diarios a trabajadores en arqueo y exportación Excel (DAY, WEEK, MONTH)
    const payoutRes = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Carlos Pérez',
        role_label: 'Mesero',
        amount_cop: 45000,
        source_method: 'EFECTIVO',
        notes: 'Turno noche',
      })
      .expect(201);
    expect(payoutRes.body.payout.amount_cop).toBe(45000);

    const dailyRes = await request(app).get('/api/reports/daily').expect(200);
    expect(dailyRes.body.total_worker_payouts_cop).toBe(45000);
    expect(dailyRes.body.cash_worker_payouts_cop).toBe(45000);
    expect(dailyRes.body.expected_cash_in_drawer_cop).toBe(
      expectedTotalAfterPartial - 45000
    );

    const dayExcel = await request(app).get('/api/reports/export?period=DAY').expect(200);
    expect(dayExcel.headers['content-type']).toContain('application/vnd.ms-excel');
    expect(dayExcel.text).toContain('BUONA PIZZA');
    expect(dayExcel.text).toContain('66852083-7');
    expect(dayExcel.text).toContain('0001');
    expect(dayExcel.text).toContain('Carlos P');

    const weekExcel = await request(app).get('/api/reports/export?period=WEEK').expect(200);
    expect(weekExcel.text).toContain('Resumen por Dia');
    expect(weekExcel.text).toContain('Pagos Trabajadores');

    const monthExcel = await request(app).get('/api/reports/export?period=MONTH').expect(200);
    expect(monthExcel.text).toContain('Resumen Mensual');
    expect(monthExcel.text).toContain('Carlos P');
  });

  it('15. relevo y confirmación de base entre turnos, cuadre de cierre con diferencia y fórmulas reales en exportación Excel', async () => {
    const pizza = findProduct('Pizza Mediana'); // 60000
    const limonada = findProduct('Limonada de coco'); // 13000

    // 1. Abrir Turno 1 inicial ($150.000 billetes + $30.000 monedas = $180.000)
    const open1 = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-21',
        opening_bills_cop: 150000,
        opening_coins_cop: 30000,
        opening_base_confirmed: true,
      })
      .expect(201);
    const shift1Id = open1.body.shift.id as number;
    expect(open1.body.shift.opening_base_cop).toBe(180000);
    expect(open1.body.shift.inherited_opening_base_cop).toBe(0);

    // 2. Pedido con anulación parcial + cobro en efectivo + propina + pago a trabajador + gasto
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 2,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizza.id, quantity: 1 },
          { product_id: limonada.id, quantity: 2 },
        ],
      })
      .expect(201);
    const sessionId = orderRes.body.session.id as number;
    const limonadaItem = (
      orderRes.body.batch.items as Array<{ id: number; product_id: number }>
    ).find((i) => i.product_id === limonada.id)!;

    // Anular 1 limonada (queda 1 pizza + 1 limonada)
    await request(app)
      .delete(`/api/sessions/${sessionId}/items/${limonadaItem.id}`)
      .send({ reason: 'Cliente canceló una bebida', quantity: 1 })
      .expect(200);

    const netConsumo = pizza.price_cop + limonada.price_cop;
    const tipCop = 5000;
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: netConsumo + tipCop,
        service_tip_cop: tipCop,
      })
      .expect(200);

    await request(app)
      .post('/api/reports/expenses')
      .send({
        description: 'Bolsas para llevar',
        amount_cop: 8000,
        category: 'GASTO_HORMIGA',
        source_method: 'EFECTIVO',
      })
      .expect(201);

    await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Laura Gómez',
        role_label: 'Pizzero',
        amount_cop: 40000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    const expectedDrawer1 = 180000 + (netConsumo + tipCop) - 8000 - 40000;

    // Rechazar si la base dejada al cierre supera el efectivo físico contado
    await request(app)
      .post('/api/reports/shifts/close')
      .send({
        counted_cash_cop: 150000,
        closing_base_bills_cop: 160000,
        closing_base_coins_cop: 40000,
      })
      .expect(400);

    // Cerrar Turno 1 con sobrante de +$2.000 respecto al esperado y dejando $200.000 de base ($160k + $40k)
    const counted1 = expectedDrawer1 + 2000;
    const close1 = await request(app)
      .post('/api/reports/shifts/close')
      .send({
        counted_cash_cop: counted1,
        closing_base_bills_cop: 160000,
        closing_base_coins_cop: 40000,
        notes: 'Cierre turno 1 con sobrante de monedas',
      })
      .expect(200);

    expect(close1.body.shift.status).toBe('CLOSED');
    expect(close1.body.shift.closing_base_cop).toBe(200000);
    expect(close1.body.shift.counted_cash_cop).toBe(counted1);
    expect(close1.body.shift.closing_variance_cop).toBe(2000);

    // 3. Verificar que GET /api/reports/shifts expone inherited_base = $200.000 ($160k + $40k)
    const shiftsInfo = await request(app).get('/api/reports/shifts').expect(200);
    expect(shiftsInfo.body.inherited_base).toMatchObject({
      has_previous_shift: true,
      previous_shift_id: shift1Id,
      bills_cop: 160000,
      coins_cop: 40000,
      total_cop: 200000,
    });

    // 4. Al abrir Turno 2, exigir confirmación explícita de base heredada
    await request(app)
      .post('/api/reports/shifts/open')
      .send({ business_date: '2026-12-22' })
      .expect(400);

    // Si se declara diferencia (-$10.000) sin nota obligatoria -> 400
    await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-22',
        opening_bills_cop: 150000,
        opening_coins_cop: 40000,
        opening_base_confirmed: true,
      })
      .expect(400);

    // Si se declara diferencia con nota explicativa -> 201 y registra opening_variance_cop = -10000
    const open2 = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-22',
        opening_bills_cop: 150000,
        opening_coins_cop: 40000,
        opening_base_confirmed: true,
        opening_variance_note: 'Faltó un billete de $10.000 al recibir cajón',
      })
      .expect(201);

    const shift2Id = open2.body.shift.id as number;
    expect(open2.body.shift.inherited_opening_base_cop).toBe(200000);
    expect(open2.body.shift.opening_base_cop).toBe(190000);
    expect(open2.body.shift.opening_base_confirmed).toBe(true);
    expect(open2.body.shift.opening_variance_cop).toBe(-10000);
    expect(open2.body.shift.opening_variance_note).toContain('billete de $10.000');

    // Cerrar Turno 2 dejando $190.000 exactos y abrir Turno 3 confirmando recepción completa sin diferencia
    await request(app)
      .post('/api/reports/shifts/close')
      .send({
        counted_cash_cop: 190000,
        closing_base_bills_cop: 150000,
        closing_base_coins_cop: 40000,
      })
      .expect(200);

    const open3 = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-23',
        opening_base_confirmed: true,
      })
      .expect(201);
    expect(open3.body.shift.inherited_opening_base_cop).toBe(190000);
    expect(open3.body.shift.opening_base_cop).toBe(190000);
    expect(open3.body.shift.opening_variance_cop).toBe(0);

    // 5. Verificar Excel mejorado del Turno 1 y Turno 2 (fórmulas reales, relevo, anulaciones, personal)
    const excelShift1 = await request(app)
      .get(`/api/reports/export?period=DAY&shiftId=${shift1Id}`)
      .expect(200);

    expect(excelShift1.text).toContain('ss:Formula="=SUM(');
    expect(excelShift1.text).toContain('=IF(ISNUMBER(');
    expect(excelShift1.text).toContain('Worksheet ss:Name="Resumen Turno"');
    expect(excelShift1.text).toContain('Worksheet ss:Name="Detalle Ventas"');
    expect(excelShift1.text).toContain('Worksheet ss:Name="Anulaciones"');
    expect(excelShift1.text).toContain('Worksheet ss:Name="Gastos y Personal"');
    expect(excelShift1.text).toContain('Base dejada al cierre');
    expect(excelShift1.text).toContain('Diferencia de cierre');
    expect(excelShift1.text).toContain('Cliente canceló una bebida');
    expect(excelShift1.text).toContain('Laura G');
    expect(excelShift1.text).toContain('Pizzero');
    expect(excelShift1.text).toContain('PAGADA');

    const excelShift2 = await request(app)
      .get(`/api/reports/export?period=DAY&shiftId=${shift2Id}`)
      .expect(200);
    expect(excelShift2.text).toContain('Confirmada con diferencia registrada');
    expect(excelShift2.text).toContain('billete de $10.000');
  });

  it('16. calcula pagos por hora exactos (cruce medianoche), unifica PAGO_DIGITAL y exporta Semana/Mes con fórmulas y cierre de auditoría', async () => {
    const lasana = findProduct('Lasaña');
    const gaseosa = findProduct('Coca');

    // Abrir jornada en 2026-12-18 con base de $160.000 ($140.000 billetes + $20.000 monedas)
    const openRes = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-18',
        opening_bills_cop: 140000,
        opening_coins_cop: 20000,
      })
      .expect(201);
    const shiftId = openRes.body.shift.id as number;

    // Venta 1 con PAGO_DIGITAL (canal Nequi) + anulación parcial para probar # Ticket / Sesión en Anulaciones
    const order1 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: lasana.id, quantity: 1 },
          { product_id: gaseosa.id, quantity: 2 },
        ],
      })
      .expect(201);
    const session1Id = order1.body.session.id as number;
    const gaseosaItemId = (
      order1.body.batch.items as Array<{ id: number; product_id: number }>
    ).find((it) => it.product_id === gaseosa.id)!.id;

    await request(app)
      .delete(`/api/sessions/${session1Id}/items/${gaseosaItemId}`)
      .send({ reason: 'Cliente pidió solo una gaseosa', quantity: 1 })
      .expect(200);

    const netOrder1 = lasana.price_cop + gaseosa.price_cop;
    await request(app)
      .post(`/api/sessions/${session1Id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          {
            method: 'PAGO_DIGITAL',
            payment_channel: 'Nequi',
            amount_cop: netOrder1,
          },
        ],
      })
      .expect(200);

    // Venta 2 con método histórico TRANSFERENCIA para verificar agrupación en PAGO_DIGITAL
    const order2 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 4,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: lasana.id, quantity: 1 }],
      })
      .expect(201);
    const session2Id = order2.body.session.id as number;

    await request(app)
      .post(`/api/sessions/${session2Id}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        payments: [
          {
            method: 'TRANSFERENCIA',
            amount_cop: lasana.price_cop,
          },
        ],
      })
      .expect(200);

    // Pago trabajador 1: cálculo exacto por hora cruzando medianoche (17:15 -> 00:00 = 6.75h × $8.000 = $54.000)
    const payout1 = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Carlos Andrés Peña',
        role_label: 'Mesero',
        entry_time: '17:15',
        exit_time: '00:00',
        hourly_rate_cop: 8000,
        amount_cop: 54000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    expect(payout1.body.payout.entry_time).toBe('17:15');
    expect(payout1.body.payout.exit_time).toBe('00:00');
    expect(payout1.body.payout.worked_hours).toBe(6.75);
    expect(payout1.body.payout.hourly_rate_cop).toBe(8000);
    expect(payout1.body.payout.amount_cop).toBe(54000);

    // Pago trabajador 2: monto sobreescrito manualmente + PAGO_DIGITAL por canal Llave
    const payout2 = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Diego Fernando Ríos',
        role_label: 'Pizzero',
        entry_time: '16:10',
        exit_time: '00:00',
        hourly_rate_cop: 12000,
        amount_cop: 98000,
        source_method: 'PAGO_DIGITAL',
        payment_channel: 'Llave',
      })
      .expect(201);

    expect(payout2.body.payout.worked_hours).toBe(7.83);
    expect(payout2.body.payout.amount_cop).toBe(98000);
    expect(payout2.body.payout.source_method).toBe('PAGO_DIGITAL');
    expect(payout2.body.payout.payment_channel).toBe('Llave');

    // Gasto hormiga digital por Transferencia
    await request(app)
      .post('/api/reports/expenses')
      .send({
        description: 'Domicilio cilindro gas',
        amount_cop: 12000,
        category: 'TRANSPORTE',
        source_method: 'PAGO_DIGITAL',
        payment_channel: 'Transferencia',
      })
      .expect(201);

    // Verificar agrupación PAGO_DIGITAL en arqueo diario
    const dailyRes = await request(app)
      .get(`/api/reports/daily?shiftId=${shiftId}`)
      .expect(200);
    expect(dailyRes.body.grouped_by_method.PAGO_DIGITAL).toBe(
      netOrder1 + lasana.price_cop
    );
    expect(dailyRes.body.grouped_by_method.EFECTIVO).toBe(0);
    expect(dailyRes.body.cash_worker_payouts_cop).toBe(54000);
    expect(dailyRes.body.total_worker_payouts_cop).toBe(152000);

    // Cerrar jornada con conteo exacto ($160.000 base - $54.000 personal efectivo = $106.000)
    await request(app)
      .post('/api/reports/shifts/close')
      .send({
        counted_cash_cop: 106000,
        closing_base_bills_cop: 90000,
        closing_base_coins_cop: 16000,
      })
      .expect(200);

    // Verificar endpoint de periodos disponibles (Mes YYYY-MM y Semana/Rango)
    const periodsRes = await request(app).get('/api/reports/periods').expect(200);
    const months = periodsRes.body.months as Array<{ month: string }>;
    const weeks = periodsRes.body.weeks as Array<{
      start_date: string;
      end_date: string;
    }>;
    expect(months.some((m) => m.month === '2026-12')).toBe(true);
    const matchingWeek = weeks.find(
      (w) => '2026-12-18' >= w.start_date && '2026-12-18' <= w.end_date
    );
    expect(matchingWeek).toBeDefined();

    // Exportar Excel Mensual seleccionando explícitamente month=2026-12
    const monthExcel = await request(app)
      .get('/api/reports/export?period=MONTH&month=2026-12')
      .expect(200);
    expect(monthExcel.headers['content-disposition']).toContain(
      'buona-pizza-arqueo-mes-2026-12.xls'
    );
    expect(monthExcel.text).toContain('Base Heredada');
    expect(monthExcel.text).toContain('Dif. Apertura');
    expect(monthExcel.text).toContain('Pago Digital');
    expect(monthExcel.text).toContain('Efectivo Esperado');
    expect(monthExcel.text).toContain('Efectivo Contado');
    expect(monthExcel.text).toContain('Dif. Cierre');
    expect(monthExcel.text).toContain('Hora Ingreso');
    expect(monthExcel.text).toContain('Hora Salida');
    expect(monthExcel.text).toContain('5:15 p. m.');
    expect(monthExcel.text).toContain('12:00 a. m.');
    expect(monthExcel.text).toContain('6.75');
    expect(monthExcel.text).toContain('Tarifa/Hora');
    expect(monthExcel.text).toContain('Pago Digital (Llave)');
    expect(monthExcel.text).toContain('# Ticket / Sesión');
    expect(monthExcel.text).toContain('Ticket 0001');
    expect(monthExcel.text).toContain('ss:Formula="=SUM(');
    expect(monthExcel.text).toContain('CIERRE Y VALIDACIÓN DE AUDITORÍA');
    expect(monthExcel.text).toContain('Responsable / Firma Caja');
    expect(monthExcel.text).toContain('Revisión / Firma Gerencia');
    expect(monthExcel.text).toContain('Observaciones de auditoría');

    // Exportar Excel Semanal seleccionando explícitamente startDate y endDate
    const weekExcel = await request(app)
      .get(
        `/api/reports/export?period=WEEK&startDate=${matchingWeek!.start_date}&endDate=${matchingWeek!.end_date}`
      )
      .expect(200);
    expect(weekExcel.headers['content-disposition']).toContain(
      `buona-pizza-arqueo-semana-${matchingWeek!.start_date}_a_${matchingWeek!.end_date}.xls`
    );
    expect(weekExcel.text).toContain('CIERRE Y VALIDACIÓN DE AUDITORÍA');
  });

  it('17. orden FIFO (#1, #2...) en KDS, detalle de contraparte, sabores de jugo, ingredientes agotados sin bloquear producto y reparto equitativo de propinas', async () => {
    const pizzaMediana = findProduct('Pizza Mediana');
    const spaghetti = findProduct('Spaghetti Carbonara');
    const filete = findProduct('Filete de Res');

    // A. Verificar los 4 jugos naturales base (sin duplicados sueltos por sabor) + 6 sabores oficiales en selector
    const menuRes = await request(app).get('/api/menu').expect(200);
    expect(menuRes.body.categories).toHaveLength(16);
    expect(menuRes.body.fixed_service_tip_cop).toBe(5000);
    expect(menuRes.body.juice_flavors).toEqual([
      'Mango',
      'Mora',
      'Fresa',
      'Lulo',
      'Guanábana',
      'Maracuyá',
    ]);
    const productNames = (menuRes.body.products as Array<{ name: string }>).map(
      (p) => p.name
    );
    expect(productNames).toContain('Jugo natural en agua');
    expect(productNames).toContain('Jugo natural en leche');
    expect(productNames).toContain('Jarra de jugo natural en agua');
    expect(productNames).toContain('Jarra de jugo natural en leche');
    expect(productNames).toContain('Limonada de coco');
    expect(productNames).toContain('Limonada de cerezada');
    expect(productNames).toContain('Limonada natural');
    expect(productNames).toContain('Jarra de limonada natural');
    expect(productNames).toContain('Mandarina cerezada');
    for (const flavor of ['Mango', 'Mora', 'Fresa', 'Lulo', 'Guanábana', 'Maracuyá']) {
      expect(productNames).not.toContain(`Jugo de ${flavor} en agua`);
      expect(productNames).not.toContain(`Jugo de ${flavor} en leche`);
    }

    // Verificar recetas completas de las 24 pizzas (incluyendo Muy Nuestra con sus 5 ingredientes)
    expect(Object.keys(menuRes.body.pizza_config.flavor_recipes)).toHaveLength(24);
    expect(menuRes.body.pizza_config.flavor_recipes['Muy Nuestra']).toEqual([
      'Queso',
      'Maduro',
      'Carne desmechada',
      'Chicharrón',
      'Guacamole',
    ]);

    // B. Agotar ingrediente Guacamole: NO bloquea Pizza Mediana ni Muy Nuestra, pero agrega advertencia 'Sin guacamole'
    const ingredientsRes = await request(app).get('/api/menu/ingredients').expect(200);
    const guacamole = (
      ingredientsRes.body.ingredients as Array<{
        id: number;
        name: string;
        affected_products: string[];
      }>
    ).find((i) => i.name === 'Guacamole');
    expect(guacamole).toBeDefined();
    expect(guacamole?.affected_products).toContain('Pizza Muy Nuestra');

    await request(app)
      .patch(`/api/menu/ingredients/${guacamole!.id}/availability`)
      .send({ is_available: false })
      .expect(200);

    const menuWithNoGuac = await request(app).get('/api/menu').expect(200);
    const pizzaStillAvailable = (
      menuWithNoGuac.body.products as Array<{ id: number; is_available: boolean }>
    ).find((p) => p.id === pizzaMediana.id);
    expect(pizzaStillAvailable?.is_available).toBe(true);
    expect(menuWithNoGuac.body.pizza_config.flavor_warnings['Muy Nuestra']).toContain(
      'Sin guacamole'
    );

    // C. Abrir turno explícito y crear órdenes en orden FIFO: Mesa 5 pide primero (#1), Mesa 1 pide después (#2)
    const openShiftRes = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-24',
        opening_bills_cop: 100000,
        opening_coins_cop: 20000,
        opening_base_confirmed: true,
      })
      .expect(201);
    const shiftId = openShiftRes.body.shift.id as number;

    const mesa5Order = await request(app)
      .post('/api/orders')
      .send({
        table_number: 5,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: pizzaMediana.id,
            flavors: ['Muy Nuestra'],
            quantity: 1,
          },
          {
            product_id: spaghetti.id,
            quantity: 1,
          },
          {
            product_id: filete.id,
            quantity: 2,
          },
        ],
      })
      .expect(201);
    expect(mesa5Order.body.batch.shift_order_number).toBe(1);

    const mesa1Order = await request(app)
      .post('/api/orders')
      .send({
        table_number: 1,
        idempotency_key: crypto.randomUUID(),
        items: [
          {
            product_id: pizzaMediana.id,
            flavors: ['Hawaiana'],
            quantity: 1,
          },
        ],
      })
      .expect(201);
    expect(mesa1Order.body.batch.shift_order_number).toBe(2);

    // Verificar KDS Pizzería: Mesa 5 (#1) va primero que Mesa 1 (#2), contraparte trae Spaghetti + Filete y advertencia 'Sin guacamole' solo en Muy Nuestra
    const pizzeriaKds = await request(app).get('/api/kds/PIZZERIA').expect(200);
    const pizzeriaBatches = pizzeriaKds.body.batches as Array<{
      table_number: number;
      shift_order_number: number;
      has_cross_station: boolean;
      counterpart_status: {
        items_summary: string;
        items: Array<{ product_name_snapshot: string; quantity: number }>;
      } | null;
      items: Array<{ product_name_snapshot: string; missing_ingredients: string[] }>;
    }>;
    expect(pizzeriaBatches).toHaveLength(2);
    expect(pizzeriaBatches[0]!.table_number).toBe(5);
    expect(pizzeriaBatches[0]!.shift_order_number).toBe(1);
    expect(pizzeriaBatches[0]!.has_cross_station).toBe(true);
    expect(pizzeriaBatches[0]!.counterpart_status?.items_summary).toContain(
      'Spaghetti Carbonara'
    );
    expect(pizzeriaBatches[0]!.counterpart_status?.items_summary).toContain(
      'Filete de Res'
    );
    expect(pizzeriaBatches[0]!.items[0]!.missing_ingredients).toContain('Sin guacamole');

    expect(pizzeriaBatches[1]!.table_number).toBe(1);
    expect(pizzeriaBatches[1]!.shift_order_number).toBe(2);
    expect(pizzeriaBatches[1]!.items[0]!.missing_ingredients).toEqual([]);

    // Verificar KDS Cocina: ve detalle de contraparte de Pizzería (Pizza Muy Nuestra)
    const cocinaKds = await request(app).get('/api/kds/COCINA').expect(200);
    expect(cocinaKds.body.batches[0].counterpart_status.items_summary).toContain(
      'Muy Nuestra'
    );

    // D. Cobrar 3 mesas con propina fija $5.000 c/u ($15.000 total) y repartir entre 3 trabajadores
    const mesa3Order = await request(app)
      .post('/api/orders')
      .send({
        table_number: 3,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: spaghetti.id, quantity: 1 }],
      })
      .expect(201);

    const sessionsToPay = [
      { id: mesa5Order.body.session.id as number, total: mesa5Order.body.session.total_cop as number },
      { id: mesa1Order.body.session.id as number, total: mesa1Order.body.session.total_cop as number },
      { id: mesa3Order.body.session.id as number, total: mesa3Order.body.session.total_cop as number },
    ];

    for (const s of sessionsToPay) {
      await request(app)
        .post(`/api/sessions/${s.id}/pay`)
        .send({
          idempotency_key: crypto.randomUUID(),
          method: 'EFECTIVO',
          amount_cop: s.total + 5000,
          service_tip_cop: 5000,
        })
        .expect(200);
    }

    // Registrar 1 pago previo para verificar que la propina se SUMA al pago existente
    const prePayout = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Carlos Mesero',
        role_label: 'Mesero',
        amount_cop: 64000,
        source_method: 'EFECTIVO',
      })
      .expect(201);
    const lauraPayout = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Laura Caja',
        role_label: 'Caja',
        amount_cop: 30000,
        source_method: 'EFECTIVO',
      })
      .expect(201);
    const diegoPayout = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Diego Pizzero',
        role_label: 'Pizzero',
        amount_cop: 40000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    const distRes = await request(app)
      .post('/api/reports/tips/distribute')
      .send({
        shift_id: shiftId,
        source_method: 'EFECTIVO',
        workers: [
          {
            payout_id: prePayout.body.payout.id,
            worker_name: 'Carlos Mesero',
            role_label: 'Mesero',
          },
          {
            payout_id: lauraPayout.body.payout.id,
            worker_name: 'Laura Caja',
            role_label: 'Caja',
          },
          {
            payout_id: diegoPayout.body.payout.id,
            worker_name: 'Diego Pizzero',
            role_label: 'Pizzero',
          },
        ],
      })
      .expect(201);

    expect(distRes.body.distribution.total_tips_cop).toBe(15000);
    expect(distRes.body.distribution.share_per_worker_cop).toBe(5000);
    expect(distRes.body.distribution.distributed_total_cop).toBe(15000);
    expect(distRes.body.distribution.remainder_cop).toBe(0);

    const carlosUpdated = (
      distRes.body.updated_payouts as Array<{
        id: number;
        amount_cop: number;
        tip_amount_cop: number;
      }>
    ).find((p) => p.id === prePayout.body.payout.id);
    expect(carlosUpdated?.amount_cop).toBe(69000);
    expect(carlosUpdated?.tip_amount_cop).toBe(5000);

    // Sin nuevas ventas, el segundo intento no encuentra excedente pendiente.
    await request(app)
      .post('/api/reports/tips/distribute')
      .send({
        shift_id: shiftId,
        source_method: 'EFECTIVO',
        workers: [
          {
            payout_id: prePayout.body.payout.id,
            worker_name: 'Carlos Mesero',
            role_label: 'Mesero',
          },
          {
            payout_id: lauraPayout.body.payout.id,
            worker_name: 'Laura Caja',
            role_label: 'Caja',
          },
          {
            payout_id: diegoPayout.body.payout.id,
            worker_name: 'Diego Pizzero',
            role_label: 'Pizzero',
          },
        ],
      })
      .expect(409);

    // Verificar estado en arqueo diario y exportación Excel
    const dailyRes = await request(app)
      .get(`/api/reports/daily?shiftId=${shiftId}`)
      .expect(200);
    expect(dailyRes.body.total_service_tips_cop).toBe(15000);
    expect(dailyRes.body.tip_distribution).not.toBeNull();
    expect(dailyRes.body.total_worker_payouts_cop).toBe(64000 + 30000 + 40000 + 15000);

    const dayExcel = await request(app)
      .get(`/api/reports/export?period=DAY&shiftId=${shiftId}`)
      .expect(200);
    expect(dayExcel.text).toContain('Estado reparto de propinas');
    expect(dayExcel.text).toContain('Repartidas:');
    expect(dayExcel.text).toContain('ss:Formula="=SUM(');
  });

  it('18. selector de sabores en jugos naturales (vaso y jarra), visibilidad en POS/KDS y advertencia por fruta agotada sin bloquear producto', async () => {
    const jugoAgua = findProduct('Jugo natural en agua'); // 9000
    const jarraLeche = findProduct('Jarra de jugo natural en leche'); // 28000
    const spaghetti = findProduct('Spaghetti Carbonara');

    // Rechazar sabor inexistente o juice_flavor en un producto que no es jugo natural
    await request(app)
      .post('/api/orders')
      .send({
        table_number: 6,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: jugoAgua.id, juice_flavor: 'Papaya', quantity: 1 }],
      })
      .expect(400);

    await request(app)
      .post('/api/orders')
      .send({
        table_number: 6,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: spaghetti.id, juice_flavor: 'Mango', quantity: 1 }],
      })
      .expect(400);

    // Agotar fruta Mango NO bloquea Jugo natural en agua; solo agrega advertencia 'Sin mango' en ese sabor
    const allIngredientsRes = await request(app).get('/api/menu/ingredients').expect(200);
    const mangoIng = (
      allIngredientsRes.body.ingredients as Array<{
        id: number;
        name: string;
        affected_products: string[];
      }>
    ).find((i) => i.name === 'Mango');
    expect(mangoIng).toBeDefined();
    expect(mangoIng?.affected_products).toContain('Jugo / Jarra (Mango)');

    await request(app)
      .patch(`/api/menu/ingredients/${mangoIng!.id}/availability`)
      .send({ is_available: false })
      .expect(200);

    const menuWithNoMango = await request(app).get('/api/menu').expect(200);
    const jugoAguaDto = (
      menuWithNoMango.body.products as Array<{
        id: number;
        is_available: boolean;
        flavor_warnings?: Record<string, string[]>;
      }>
    ).find((p) => p.id === jugoAgua.id);
    expect(jugoAguaDto?.is_available).toBe(true);
    expect(jugoAguaDto?.flavor_warnings?.['Mango']).toContain('Sin mango');
    expect(menuWithNoMango.body.pizza_config.flavor_warnings['Mango']).toBeUndefined();

    // Crear pedido con sabores en vaso y jarra
    const juiceOrderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 6,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: jugoAgua.id, juice_flavor: 'Mango', quantity: 1 },
          { product_id: jarraLeche.id, juice_flavor: 'Maracuyá', quantity: 1 },
        ],
      })
      .expect(201);

    const juiceItems = juiceOrderRes.body.batch.items as Array<{
      product_name_snapshot: string;
      unit_price_cop: number;
    }>;
    expect(juiceItems[0]?.product_name_snapshot).toBe('Jugo natural en agua (Mango)');
    expect(juiceItems[0]?.unit_price_cop).toBe(9000);
    expect(juiceItems[1]?.product_name_snapshot).toBe('Jarra de jugo natural en leche (Maracuyá)');
    expect(juiceItems[1]?.unit_price_cop).toBe(28000);

    // Visibilidad en detalle de sesión (POS y ticket 80 mm)
    const juiceSessionDetail = await request(app)
      .get(`/api/sessions/${juiceOrderRes.body.session.id}`)
      .expect(200);
    const detailItems = juiceSessionDetail.body.items as Array<{
      product_name_snapshot: string;
      missing_ingredients: string[];
    }>;
    expect(detailItems[0]?.product_name_snapshot).toBe('Jugo natural en agua (Mango)');
    expect(detailItems[0]?.missing_ingredients).toContain('Sin mango');
    expect(detailItems[1]?.product_name_snapshot).toBe('Jarra de jugo natural en leche (Maracuyá)');
    expect(detailItems[1]?.missing_ingredients).toEqual([]);

    // Visibilidad en KDS de Cocina
    const cocinaKds = await request(app).get('/api/kds/COCINA').expect(200);
    const kdsSnapshots = (
      cocinaKds.body.items as Array<{ product_name_snapshot: string; missing_ingredients: string[] }>
    ).map((it) => it.product_name_snapshot);
    expect(kdsSnapshots).toContain('Jugo natural en agua (Mango)');
    expect(kdsSnapshots).toContain('Jarra de jugo natural en leche (Maracuyá)');
  });

  it('19. módulo de Gerencia/Admin (correo + scrypt, PIN único cifrado AES-256-GCM, cierre remoto de sesiones y subida Excel a Google Drive)', async () => {
    // 1. Bootstrap del Admin inicial y control de roles Admin vs Manager
    const statusBefore = await request(app)
      .get('/api/management/bootstrap-status')
      .expect(200);
    expect(statusBefore.body.requires_bootstrap).toBe(true);

    const bootstrapRes = await request(app)
      .post('/api/management/bootstrap')
      .send({
        full_name: 'Desarrollador Admin',
        email: 'dev.admin@gmail.com',
        password: 'AdminPassword2026!',
      })
      .expect(201);

    const adminToken = bootstrapRes.body.token as string;
    expect(bootstrapRes.body.user.role).toBe('admin');

    // Un segundo bootstrap debe rechazarse con 409
    await request(app)
      .post('/api/management/bootstrap')
      .send({
        full_name: 'Intruso',
        email: 'intruso@hotmail.com',
        password: 'OtraClave2026!',
      })
      .expect(409);

    // Admin crea cuenta de Gerente principal (manager)
    const createManagerRes = await request(app)
      .post('/api/management/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        full_name: 'Gerente Principal',
        email: 'gerente.buona@hotmail.com',
        password: 'GerentePassword2026!',
        role: 'manager',
      })
      .expect(201);
    const managerId = createManagerRes.body.user.id as number;
    expect(createManagerRes.body.user.role).toBe('manager');

    // Login del gerente con correo y contraseña
    const managerLoginRes = await request(app)
      .post('/api/management/login')
      .send({
        email: 'GERENTE.BUONA@hotmail.com',
        password: 'GerentePassword2026!',
      })
      .expect(200);
    const managerToken = managerLoginRes.body.token as string;
    expect(managerLoginRes.body.user.role).toBe('manager');

    // Un manager NO puede listar ni crear cuentas (403 ADMIN_ONLY)
    await request(app)
      .get('/api/management/users')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // 2. PIN único exclusivo por sección, cifrado AES-256-GCM en SQLite, revelado y rotación
    // El PIN de Caja (1234) NO debe abrir Mesero
    await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: '1234' })
      .expect(401);

    // El PIN de Mesero (1111) sí abre Mesero y registra sesión en session_logs
    const meseroLogin1 = await request(app)
      .post('/api/auth/login-pin')
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0')
      .send({ role: 'MESERO', pin: '1111' })
      .expect(200);
    const meseroToken1 = meseroLogin1.body.session_token as string;
    const meseroSessionId1 = meseroLogin1.body.session_id as number;
    expect(meseroLogin1.body.device_info).toContain('Android');

    // Verificar que en SQLite section_pins NO almacena el PIN en texto plano
    const rawPinRow = db
      .prepare<[string], { pin_hash: string; pin_ciphertext: string }>(
        `SELECT pin_hash, pin_ciphertext FROM section_pins WHERE section_role = ?`
      )
      .get('MESERO');
    expect(rawPinRow).toBeDefined();
    expect(rawPinRow!.pin_hash).toContain('scrypt$');
    expect(rawPinRow!.pin_hash).not.toContain('1111');
    expect(rawPinRow!.pin_ciphertext).not.toContain('1111');

    // Revelado protegido: sin token falla con 401; con token de manager revela '1111'
    await request(app).get('/api/management/pins/MESERO/reveal').expect(401);
    const revealRes = await request(app)
      .get('/api/management/pins/MESERO/reveal')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(revealRes.body.pin).toBe('1111');

    // Rotar PIN de Mesero -> invalida 1111 y activa el nuevo PIN de 4 dígitos
    const rotateRes = await request(app)
      .post('/api/management/pins/MESERO/rotate')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(200);
    const newMeseroPin = rotateRes.body.pin as string;
    expect(newMeseroPin).toMatch(/^\d{4}$/);
    expect(newMeseroPin).not.toBe('1111');

    await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: '1111' })
      .expect(401);

    const meseroLogin2 = await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: newMeseroPin })
      .expect(200);
    const meseroToken2 = meseroLogin2.body.session_token as string;

    // 3. Control de sesiones activas y cierre remoto inmediato
    await request(app)
      .get('/api/auth/session-check')
      .set('X-Section-Token', meseroToken1)
      .expect(200);

    const sessionsListRes = await request(app)
      .get('/api/management/sessions')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(sessionsListRes.body.active_counts_by_role.MESERO).toBe(2);

    // Cerrar remotamente la primera sesión de Mesero
    await request(app)
      .post(`/api/management/sessions/${meseroSessionId1}/close`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    // En la siguiente petición (session-check o cualquier ruta operativa), el token revocado falla con 401 SESSION_REVOKED
    const revokedCheck = await request(app)
      .get('/api/auth/session-check')
      .set('X-Section-Token', meseroToken1)
      .expect(401);
    expect(revokedCheck.body.error.code).toBe('SESSION_REVOKED');

    const revokedTables = await request(app)
      .get('/api/tables')
      .set('X-Section-Token', meseroToken1)
      .expect(401);
    expect(revokedTables.body.error.code).toBe('SESSION_REVOKED');

    // La segunda sesión de Mesero sigue activa hasta usar cierre masivo por rol
    await request(app)
      .get('/api/auth/session-check')
      .set('X-Section-Token', meseroToken2)
      .expect(200);

    const closeRoleRes = await request(app)
      .post('/api/management/sessions/close-role')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ section_role: 'MESERO' })
      .expect(200);
    expect(closeRoleRes.body.closed_count).toBe(1);

    await request(app)
      .get('/api/auth/session-check')
      .set('X-Section-Token', meseroToken2)
      .expect(401);

    // Admin revoca al manager -> su token Bearer deja de funcionar inmediatamente
    await request(app)
      .patch(`/api/management/users/${managerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false })
      .expect(200);

    await request(app)
      .get('/api/management/me')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(401);

    // 4. Google Drive retirado de server/; descarga local de Excel intacta
    await request(app).get('/api/reports/drive/status').expect(404);
    await request(app)
      .post('/api/reports/drive/upload')
      .send({ period: 'DAY' })
      .expect(404);

    const localExport = await request(app)
      .get('/api/reports/export?period=DAY')
      .expect(200);
    expect(localExport.headers['content-disposition']).toContain('buona-pizza-arqueo-dia');
    expect(localExport.text).toContain('Worksheet ss:Name="Resumen Turno"');
  });

  it('20. prepara PostgreSQL/Supabase, CORS HTTPS (Render + Capacitor), /api/health real, modo sin disco efímero y script de migración', async () => {
    // 1. Traducción de placeholders ? -> $1, $2 respetando literales entre comillas simples
    const pgSql = translateSqlPlaceholdersToPg(
      `SELECT * FROM products WHERE name = ? AND notes <> '¿qué?' AND price_cop >= ?`
    );
    expect(pgSql).toBe(
      `SELECT * FROM products WHERE name = $1 AND notes <> '¿qué?' AND price_cop >= $2`
    );

    // 2. Configuración Pool SSL para Supabase Supavisor (:6543) sin conflicto de sslmode
    const supaPoolCfg = buildPgPoolConfig(
      'postgresql://postgres.demo:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require'
    );
    expect(supaPoolCfg.connectionString).not.toContain('sslmode=');
    expect(supaPoolCfg.ssl).toEqual({ rejectUnauthorized: false });

    const localPoolCfg = buildPgPoolConfig('postgresql://postgres:postgres@127.0.0.1:5432/pos');
    expect(localPoolCfg.ssl).toBeUndefined();

    // 3. Integridad del esquema PostgreSQL (22 tablas + RLS habilitado en todas)
    const schemaSql = getPostgresSchemaSql();
    for (const tableName of POSTGRES_TABLES_IN_ORDER) {
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS public.${tableName}`);
      expect(schemaSql).toContain(`ALTER TABLE public.${tableName} ENABLE ROW LEVEL SECURITY`);
    }

    // 4. GET /api/health verifica conexión real a BD (200 OK y 503 si falla ping)
    const healthOk = await request(app).get('/api/health').expect(200);
    expect(healthOk.body.status).toBe('ok');
    expect(healthOk.body.database).toMatchObject({
      dialect: 'sqlite',
      connected: true,
    });

    // 5. CORS HTTPS para Render y Capacitor + exposición de Content-Disposition
    const corsRender = await request(app)
      .get('/api/health')
      .set('Origin', 'https://factura-pyme-web.onrender.com')
      .expect(200);
    expect(corsRender.headers['access-control-allow-origin']).toBe(
      'https://factura-pyme-web.onrender.com'
    );
    expect(String(corsRender.headers['access-control-expose-headers'] ?? '')).toContain(
      'Content-Disposition'
    );

    const corsCapacitor = await request(app)
      .get('/api/health')
      .set('Origin', 'capacitor://localhost')
      .expect(200);
    expect(corsCapacitor.headers['access-control-allow-origin']).toBe('capacitor://localhost');

    // 6. Modo nube (PostgreSQL): /api/health 503 en caída, /backups sin disco efímero y migración SQLite -> Postgres
    const executedQueries: string[] = [];
    let shouldFailPing = true;
    const mockPgDb: PosDatabase = {
      dialect: 'postgres',
      isEphemeralOrCloud: true,
      get: async <T>(sql: string) => {
        executedQueries.push(sql);
        if (sql.includes('SELECT COUNT(*) AS total')) {
          return { total: 1 } as unknown as T;
        }
        return undefined;
      },
      all: async <T>(sql: string) => {
        executedQueries.push(sql);
        return [] as T[];
      },
      run: async (sql: string) => {
        executedQueries.push(sql);
        return { changes: 1, lastInsertRowid: 1 };
      },
      exec: async (sql: string) => {
        executedQueries.push(sql);
      },
      transaction: async <T>(fn: (tx: PosDatabase) => Promise<T>) => fn(mockPgDb),
      ping: async () => {
        if (shouldFailPing) {
          throw new Error('Supabase unreachable');
        }
        return { ok: true, dialect: 'postgres', latencyMs: 1 };
      },
      close: async () => undefined,
      getRawSqlite: () => null,
    };

    const cloudApp = createApp(mockPgDb);
    const healthDegraded = await request(cloudApp).get('/api/health').expect(503);
    expect(healthDegraded.body.status).toBe('degraded');
    expect(healthDegraded.body.database.connected).toBe(false);

    shouldFailPing = false;
    const backupsCloud = await request(cloudApp).get('/api/reports/backups').expect(200);
    expect(backupsCloud.body).toEqual({
      backups: [],
      cloud_managed: true,
      provider: 'supabase-postgres',
    });

    const migrationResult = await migrateSqliteToPostgres(db, mockPgDb);
    expect(migrationResult.totalMigratedRows).toBeGreaterThan(0);
    expect(
      executedQueries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS public.categories'))
    ).toBe(true);
    expect(
      executedQueries.some((q) => q.includes("pg_get_serial_sequence('public.products', 'id')"))
    ).toBe(true);
    expect(
      executedQueries.some((q) => q.includes('INSERT INTO products'))
    ).toBe(true);
  });

  it('21. limpieza operativa idempotente: purga ventas/turnos/sesiones, reinicia consecutivo y conserva catálogo, agotados, cuentas y PINs', async () => {
    const pizza = findProduct('Pizza Personal');

    // Datos de prueba: admin, sesión de sección, ingrediente agotado, turno, venta cobrada
    await request(app)
      .post('/api/management/bootstrap')
      .send({
        full_name: 'Admin Producción',
        email: 'admin.prod@gmail.com',
        password: 'AdminPassword2026!',
      })
      .expect(201);

    await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: '1111' })
      .expect(200);

    const ingredient = db
      .prepare<[], { id: number }>(`SELECT id FROM ingredients ORDER BY id LIMIT 1`)
      .get()!;
    db.prepare(`UPDATE ingredients SET is_available = 0 WHERE id = ?`).run(ingredient.id);

    await request(app)
      .post('/api/reports/shifts/open')
      .send({ business_date: '2026-12-22', opening_bills_cop: 100000, opening_coins_cop: 0 })
      .expect(201);

    const order = await request(app)
      .post('/api/orders')
      .send({
        table_number: 2,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: pizza.id, quantity: 1 }],
      })
      .expect(201);
    const paid = await request(app)
      .post(`/api/sessions/${order.body.session.id as number}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: order.body.session.total_cop as number,
      })
      .expect(200);
    expect(paid.body.session.ticket_number).toBe(1);

    const pinsBefore = db
      .prepare<[], { section_role: string; pin_hash: string; pin_ciphertext: string }>(
        `SELECT section_role, pin_hash, pin_ciphertext FROM section_pins ORDER BY section_role`
      )
      .all();
    expect(pinsBefore).toHaveLength(4);

    const posDb = wrapSqliteAsPosDb(db);
    const first = await resetOperationalDataPos(posDb);
    const second = await resetOperationalDataPos(posDb);

    expect(first.purgedBefore.table_sessions).toBeGreaterThan(0);
    expect(first.purgedBefore.payments).toBeGreaterThan(0);
    expect(first.purgedBefore.session_logs).toBeGreaterThan(0);
    for (const count of Object.values(second.purgedAfter)) {
      expect(count).toBe(0);
    }
    expect(second.preservedAfter).toEqual(first.preservedBefore);
    expect(second.preservedAfter.admin_users).toBe(1);
    expect(second.ticketSequenceValue).toBe(0);

    // Agotados y PINs cifrados intactos (mismo hash y mismo ciphertext)
    expect(
      db.prepare<[number], { is_available: number }>(`SELECT is_available FROM ingredients WHERE id = ?`).get(ingredient.id)
        ?.is_available
    ).toBe(0);
    expect(
      db
        .prepare<[], { section_role: string; pin_hash: string; pin_ciphertext: string }>(
          `SELECT section_role, pin_hash, pin_ciphertext FROM section_pins ORDER BY section_role`
        )
        .all()
    ).toEqual(pinsBefore);

    // El sistema arranca limpio: nuevo turno id 1 y próxima factura 0001
    const reopened = await request(app)
      .post('/api/reports/shifts/open')
      .send({ business_date: '2026-12-23', opening_bills_cop: 100000, opening_coins_cop: 0 })
      .expect(201);
    expect(reopened.body.shift.id).toBe(1);

    const order2 = await request(app)
      .post('/api/orders')
      .send({
        table_number: 2,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: pizza.id, quantity: 1 }],
      })
      .expect(201);
    expect(order2.body.session.id).toBe(1);
    const paid2 = await request(app)
      .post(`/api/sessions/${order2.body.session.id as number}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: order2.body.session.total_cop as number,
      })
      .expect(200);
    expect(paid2.body.session.ticket_number).toBe(1);

    // El PIN de Mesero sigue funcionando tras la limpieza
    await request(app)
      .post('/api/auth/login-pin')
      .send({ role: 'MESERO', pin: '1111' })
      .expect(200);
  });

  it('22. reparte residuo COP de propinas sin perder pesos (pago_base + propina_asignada), exporta Excel desglosado y emite eventos (pedido, LISTO y timbre manual)', async () => {
    const pizza = findProduct('Pizza Personal');
    const burger = findProduct('H. Sencilla');

    const openShift = await request(app)
      .post('/api/reports/shifts/open')
      .send({
        business_date: '2026-12-23',
        opening_bills_cop: 100000,
        opening_coins_cop: 20000,
      })
      .expect(201);
    const shiftId = openShift.body.shift.id as number;

    // Inicializar cursores de eventos para PIZZERIA y MESERO
    const initPizzeriaFeed = await request(app)
      .get('/api/devices/events?role=PIZZERIA')
      .expect(200);
    const initMeseroFeed = await request(app)
      .get('/api/devices/events?role=MESERO')
      .expect(200);
    expect(initPizzeriaFeed.body.events).toEqual([]);
    expect(initMeseroFeed.body.events).toEqual([]);

    // 1. Crear pedido cruzado (Pizza + Hamburguesa) -> dispara NEW_ORDER_BATCH
    const orderRes = await request(app)
      .post('/api/orders')
      .send({
        table_number: 6,
        idempotency_key: crypto.randomUUID(),
        items: [
          { product_id: pizza.id, quantity: 1 },
          { product_id: burger.id, quantity: 1 },
        ],
      })
      .expect(201);

    const pizzeriaEvents = await request(app)
      .get(`/api/devices/events?role=PIZZERIA&after_id=${initPizzeriaFeed.body.latest_event_id as number}`)
      .expect(200);
    expect(pizzeriaEvents.body.events).toHaveLength(1);
    expect(pizzeriaEvents.body.events[0].event_type).toBe('NEW_ORDER_BATCH');
    expect(pizzeriaEvents.body.events[0].table_number).toBe(6);

    // 2. Marcar ítem LISTO en KDS -> dispara ORDER_ITEM_READY hacia MESERO
    const pizzaItemId = (
      orderRes.body.batch.items as Array<{ id: number; station: string }>
    ).find((it) => it.station === 'PIZZERIA')!.id;

    await request(app)
      .patch(`/api/kds/items/${pizzaItemId}/status`)
      .send({ status: 'READY' })
      .expect(200);

    // 3. Timbre manual desde Pizzería y Cocina -> dispara STATION_BELL hacia MESERO
    const bellPizzeria = await request(app)
      .post('/api/kds/PIZZERIA/bell')
      .send({ table_number: 6, shift_order_number: 1 })
      .expect(201);
    expect(bellPizzeria.body.event.event_type).toBe('STATION_BELL');
    expect(bellPizzeria.body.event.target_role).toBe('MESERO');

    const bellCocina = await request(app)
      .post('/api/kds/COCINA/bell')
      .send({ message: 'Recoger pedido urgente en ventanilla' })
      .expect(201);
    expect(bellCocina.body.event.event_type).toBe('STATION_BELL');

    const meseroEvents = await request(app)
      .get(`/api/devices/events?role=MESERO&after_id=${initMeseroFeed.body.latest_event_id as number}`)
      .expect(200);
    const meseroTypes = (meseroEvents.body.events as Array<{ event_type: string }>).map(
      (e) => e.event_type
    );
    expect(meseroTypes).toEqual(['ORDER_ITEM_READY', 'STATION_BELL', 'STATION_BELL']);

    // 4. Cobrar cuenta con propina $10.000 COP (no divisible exactamente entre 3 -> 3334 + 3333 + 3333 = 10000)
    const sessionId = orderRes.body.session.id as number;
    const orderSubtotal = orderRes.body.session.total_cop as number;
    await request(app)
      .post(`/api/sessions/${sessionId}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: orderSubtotal + 10000,
        service_tip_cop: 10000,
      })
      .expect(200);

    // Los cargos sin pagos base no se aceptan como trabajadores del reparto.
    await request(app)
      .post('/api/reports/tips/distribute')
      .send({
        shift_id: shiftId,
        source_method: 'EFECTIVO',
        workers: [{ payout_id: 999, worker_name: 'Cocina', role_label: 'Cocina' }],
      })
      .expect(400);

    // Solo Ana tiene un pago base registrado en el primer corte ($50.000).
    const baseBefore = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Ana Mesera',
        role_label: 'Mesero',
        amount_cop: 50000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    const dist = await request(app)
      .post('/api/reports/tips/distribute')
      .send({
        shift_id: shiftId,
        source_method: 'EFECTIVO',
        workers: [
          {
            payout_id: baseBefore.body.payout.id,
            worker_name: 'Ana Mesera',
            role_label: 'Mesero',
          },
        ],
      })
      .expect(201);

    expect(dist.body.distribution.total_tips_cop).toBe(10000);
    expect(dist.body.distribution.share_per_worker_cop).toBe(10000);
    expect(dist.body.distribution.remainder_cop).toBe(0);
    expect(dist.body.distribution.distributed_total_cop).toBe(10000);

    // Nuevos trabajadores registrados después del primer corte participan del excedente nuevo.
    const brunoPayout = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Bruno Pizzero',
        role_label: 'Pizzero',
        amount_cop: 60000,
        source_method: 'EFECTIVO',
      })
      .expect(201);
    const claraPayout = await request(app)
      .post('/api/reports/worker-payouts')
      .send({
        worker_name: 'Clara Cocina',
        role_label: 'Cocina',
        amount_cop: 40000,
        source_method: 'EFECTIVO',
      })
      .expect(201);

    const secondOrder = await request(app)
      .post('/api/orders')
      .send({
        table_number: 7,
        idempotency_key: crypto.randomUUID(),
        items: [{ product_id: burger.id, quantity: 1 }],
      })
      .expect(201);
    await request(app)
      .post(`/api/sessions/${secondOrder.body.session.id as number}/pay`)
      .send({
        idempotency_key: crypto.randomUUID(),
        method: 'EFECTIVO',
        amount_cop: (secondOrder.body.session.total_cop as number) + 1000,
        service_tip_cop: 1000,
      })
      .expect(200);

    const pendingRes = await request(app)
      .get(`/api/reports/daily?shiftId=${shiftId}`)
      .expect(200);
    expect(pendingRes.body.tip_distribution.pending_tips_cop).toBe(1000);

    const reapplied = await request(app)
      .post('/api/reports/tips/distribute')
      .send({
        shift_id: shiftId,
        source_method: 'EFECTIVO',
        workers: [
          {
            payout_id: baseBefore.body.payout.id,
            worker_name: 'Ana Mesera',
            role_label: 'Mesero',
          },
          {
            payout_id: brunoPayout.body.payout.id,
            worker_name: 'Bruno Pizzero',
            role_label: 'Pizzero',
          },
          {
            payout_id: claraPayout.body.payout.id,
            worker_name: 'Clara Cocina',
            role_label: 'Cocina',
          },
        ],
      })
      .expect(201);
    expect(reapplied.body.distribution.share_per_worker_cop).toBe(333);
    expect(reapplied.body.distribution.remainder_cop).toBe(1);
    expect(reapplied.body.distribution.distributed_total_cop).toBe(11000);

    const payoutsList = await request(app)
      .get(`/api/reports/worker-payouts?shiftId=${shiftId}`)
      .expect(200);
    expect(payoutsList.body.total_base_payouts_cop).toBe(150000);
    expect(payoutsList.body.total_tip_payouts_cop).toBe(11000);
    expect(payoutsList.body.total_payouts_cop).toBe(161000);
    expect(payoutsList.body.payouts).toHaveLength(3);
    expect(
      (payoutsList.body.payouts as Array<{ worker_name: string }>).map(
        (payout) => payout.worker_name
      )
    ).toEqual(expect.arrayContaining(['Ana Mesera', 'Bruno Pizzero', 'Clara Cocina']));
    const finalReport = await request(app)
      .get(`/api/reports/daily?shiftId=${shiftId}`)
      .expect(200);
    expect(finalReport.body.tip_distribution.pending_tips_cop).toBe(0);
    expect(finalReport.body.tip_distribution.distributed_total_cop).toBe(11000);

    // 5. Verificar exportadores Excel (Día y Mes) con columnas Pago Base, Propina Asignada y Total Pagado
    const dayExcel = await request(app)
      .get(`/api/reports/export?period=DAY&shiftId=${shiftId}`)
      .expect(200);
    expect(dayExcel.text).toContain('Pago Base (COP)');
    expect(dayExcel.text).toContain('Propina Asignada (COP)');
    expect(dayExcel.text).toContain('Total Pagado (COP)');
    expect(dayExcel.text).toContain('Pagos a trabajadores (pago base)');
    expect(dayExcel.text).toContain('Pagos a trabajadores (propinas asignadas)');
    expect(dayExcel.text).toContain('ss:Formula="=RC[-2]+RC[-1]"');
    expect(dayExcel.text).not.toContain('Google Drive');

    const monthExcel = await request(app)
      .get('/api/reports/export?period=MONTH&month=2026-12')
      .expect(200);
    expect(monthExcel.text).toContain('Worksheet ss:Name="Pagos Trabajadores"');
    expect(monthExcel.text).toContain('Pago Base (COP)');
    expect(monthExcel.text).toContain('Propina Asignada (COP)');
    expect(monthExcel.text).toContain('Total Pagado (COP)');
    expect(monthExcel.text).not.toContain('Google Drive');
  });
});
