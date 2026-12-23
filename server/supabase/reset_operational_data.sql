-- =============================================================================
-- FACTURA-PYME · Limpieza operativa idempotente para Supabase (PostgreSQL)
-- Ejecutar en Supabase -> SQL Editor SOLO si ya se cargaron datos de prueba.
-- Equivalente a: npm run reset:ops:supabase
--
-- PURGA: facturas/sesiones, rondas, ítems, cobros, anulaciones, propinas, gastos,
--        pagos a trabajadores, jornadas de caja, mesas extra, session_logs,
--        drive_sync_logs, manager_sessions y auth_rate_limits.
-- CONSERVA: categories, products, ingredients (agotados), product_ingredients,
--           admin_users, section_pins (cifrados) y device_tokens.
-- =============================================================================

BEGIN;

TRUNCATE TABLE
  public.payments,
  public.item_cancellations,
  public.order_items,
  public.order_batches,
  public.table_sessions,
  public.worker_payouts,
  public.shift_tip_distributions,
  public.cash_expenses,
  public.cashier_shifts,
  public.extra_tables,
  public.session_logs,
  public.drive_sync_logs,
  public.manager_sessions,
  public.auth_rate_limits,
  public.pos_events
RESTART IDENTITY;

-- Consecutivo interno de factura: la próxima será 0001
INSERT INTO public.ticket_sequences (name, current_value)
VALUES ('INTERNAL_TICKET', 0)
ON CONFLICT (name) DO UPDATE SET current_value = 0;

COMMIT;

-- Verificación rápida
SELECT 'table_sessions' AS tabla, COUNT(*) AS filas FROM public.table_sessions
UNION ALL SELECT 'payments', COUNT(*) FROM public.payments
UNION ALL SELECT 'cashier_shifts', COUNT(*) FROM public.cashier_shifts
UNION ALL SELECT 'session_logs', COUNT(*) FROM public.session_logs
UNION ALL SELECT 'products', COUNT(*) FROM public.products
UNION ALL SELECT 'ingredients', COUNT(*) FROM public.ingredients
UNION ALL SELECT 'admin_users', COUNT(*) FROM public.admin_users
UNION ALL SELECT 'section_pins', COUNT(*) FROM public.section_pins;
