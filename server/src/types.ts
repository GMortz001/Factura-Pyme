export const STATIONS = ['PIZZERIA', 'COCINA'] as const;
export type Station = (typeof STATIONS)[number];

export const SESSION_STATUSES = ['OPEN', 'PAID', 'CANCELLED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const PREP_STATUSES = ['PENDING', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED'] as const;
export type PrepStatus = (typeof PREP_STATUSES)[number];

export const UPDATABLE_KDS_STATUSES = ['PREPARING', 'READY', 'DELIVERED'] as const;
export type UpdatableKdsStatus = (typeof UPDATABLE_KDS_STATUSES)[number];

export const PAYMENT_METHODS = [
  'EFECTIVO',
  'PAGO_DIGITAL',
  'TARJETA',
  'NEQUI',
  'DAVIPLATA',
  'TRANSFERENCIA',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const UNIFIED_PAYMENT_GROUPS = [
  'EFECTIVO',
  'PAGO_DIGITAL',
  'TARJETA',
] as const;
export type UnifiedPaymentGroup = (typeof UNIFIED_PAYMENT_GROUPS)[number];

export function mapMethodToUnifiedGroup(method: string): UnifiedPaymentGroup {
  if (method === 'EFECTIVO') return 'EFECTIVO';
  if (method === 'TARJETA') return 'TARJETA';
  return 'PAGO_DIGITAL';
}

export const DEVICE_ROLES = ['MESERO', 'PIZZERIA', 'COCINA', 'CAJERO'] as const;
export type DeviceRole = (typeof DEVICE_ROLES)[number];

export const MANAGEMENT_ROLES = ['admin', 'manager'] as const;
export type ManagementRole = (typeof MANAGEMENT_ROLES)[number];

export type SessionLogStatus = 'active' | 'closed';

export type DriveSyncStatus = 'SUCCESS' | 'FAILED' | 'SKIPPED_UNCONFIGURED';

export interface AdminUserRow {
  id: number;
  email: string;
  full_name: string;
  password_hash: string;
  role: ManagementRole;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ManagerSessionRow {
  id: number;
  user_id: number;
  token_hash: string;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
  device_info: string | null;
  revoked_at: string | null;
}

export interface SectionPinRow {
  section_role: DeviceRole;
  pin_hash: string;
  pin_ciphertext: string;
  pin_iv: string;
  pin_auth_tag: string;
  updated_at: string;
  updated_by_user_id: number | null;
}

export interface SessionLogRow {
  id: number;
  section_role: DeviceRole;
  entered_at: string;
  last_seen_at: string;
  closed_at: string | null;
  closed_by: string | null;
  device_info: string;
  session_token_hash: string;
  status: SessionLogStatus;
}

export interface DriveSyncLogRow {
  id: number;
  period: 'DAY' | 'WEEK' | 'MONTH';
  filename: string;
  drive_file_id: string | null;
  drive_web_view_link: string | null;
  triggered_by: string;
  status: DriveSyncStatus;
  error_message: string | null;
  created_at: string;
}

export interface AuthenticatedManager {
  userId: number;
  email: string;
  fullName: string;
  role: ManagementRole;
  sessionId: number;
}

export interface CategoryRow {
  id: number;
  name: string;
  default_station: Station;
  sort_order: number;
}

export interface ProductRow {
  id: number;
  category_id: number;
  name: string;
  price_cop: number;
  station: Station;
  is_available: number;
  requires_kds: number;
}

export type ShiftStatus = 'OPEN' | 'CLOSED';

export interface CashierShiftRow {
  id: number;
  business_date: string;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
  closing_notes: string | null;
  opening_bills_cop: number;
  opening_coins_cop: number;
  inherited_opening_base_cop: number;
  opening_base_confirmed: number;
  opening_variance_cop: number;
  opening_variance_note: string | null;
  closing_base_bills_cop: number;
  closing_base_coins_cop: number;
  closing_base_cop: number;
  counted_cash_cop: number | null;
  closing_variance_cop: number | null;
}

export interface TableSessionRow {
  id: number;
  table_number: number;
  status: SessionStatus;
  has_cross_station: number;
  opened_at: string;
  closed_at: string | null;
  total_cop: number;
  service_tip_cop?: number;
  shift_id?: number | null;
  ticket_number?: number | null;
}

export interface OrderBatchRow {
  id: number;
  session_id: number;
  batch_number: number;
  idempotency_key: string;
  has_cross_station: number;
  shift_id?: number | null;
  shift_order_number?: number | null;
  created_at: string;
}

export interface IngredientRow {
  id: number;
  name: string;
  category_label: string;
  is_available: number;
  sort_order: number;
}

export interface ProductIngredientRow {
  product_id: number;
  ingredient_id: number;
  flavor_name: string;
}

export interface ShiftTipDistributionRow {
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
}

export interface OrderItemRow {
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
  prep_status: PrepStatus;
  updated_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface ItemCancellationRow {
  id: number;
  session_id: number;
  order_item_id: number;
  product_name_snapshot: string;
  quantity: number;
  unit_price_cop: number;
  subtotal_cop: number;
  reason: string;
  created_at: string;
}

export interface PaymentRow {
  id: number;
  session_id: number;
  idempotency_key: string;
  request_key: string;
  method: PaymentMethod;
  amount_cop: number;
  cash_received_cop: number;
  change_cop: number;
  payer_label?: string | null;
  payment_channel?: string | null;
  created_at: string;
}

export interface DeviceTokenRow {
  id: number;
  token: string;
  role: DeviceRole;
  updated_at: string;
}

export const EXPENSE_CATEGORIES = [
  'GASTO_HORMIGA',
  'ASEO_INSUMOS',
  'TRANSPORTE',
  'OTROS',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_SOURCE_METHODS = [
  'EFECTIVO',
  'PAGO_DIGITAL',
  'NEQUI',
  'DAVIPLATA',
  'TRANSFERENCIA',
] as const;

export type ExpenseSourceMethod = (typeof EXPENSE_SOURCE_METHODS)[number];

export interface CashExpenseRow {
  id: number;
  shift_id: number | null;
  category: ExpenseCategory;
  description: string;
  amount_cop: number;
  source_method: ExpenseSourceMethod;
  payment_channel?: string | null;
  created_at: string;
}

export interface WorkerPayoutRow {
  id: number;
  shift_id: number | null;
  worker_name: string;
  role_label: string | null;
  amount_cop: number;
  source_method: ExpenseSourceMethod;
  payment_channel: string | null;
  entry_time: string | null;
  exit_time: string | null;
  worked_hours: number | null;
  hourly_rate_cop: number | null;
  notes: string | null;
  tip_amount_cop?: number;
  tip_distribution_id?: number | null;
  created_at: string;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
