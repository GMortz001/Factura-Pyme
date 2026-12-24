export type Station = 'PIZZERIA' | 'COCINA';

export type DeviceRole = 'MESERO' | 'PIZZERIA' | 'COCINA' | 'CAJERO';

export type AccessRole = DeviceRole | 'GERENTE';

export type AppView = DeviceRole | 'GERENCIA';

export type ManagementRole = 'admin' | 'manager';

export interface LoginPinResponse {
  valid: boolean;
  role: DeviceRole;
  allowed_views: DeviceRole[];
  session_token?: string;
  session_id?: number;
  entered_at?: string;
  device_info?: string;
}

export interface ManagementUser {
  id: number;
  email: string;
  full_name: string;
  role: ManagementRole;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ManagerAuthSession {
  token: string;
  expires_at: string;
  user: ManagementUser;
}

export interface BootstrapStatusResponse {
  requires_bootstrap: boolean;
}

export interface SectionPinOverview {
  section_role: DeviceRole;
  updated_at: string;
  updated_by_name: string | null;
  active_sessions_count: number;
}

export interface SectionPinRevealResponse {
  section_role: DeviceRole;
  pin: string;
  updated_at: string;
}

export type SectionSessionStatus = 'active' | 'closed';

export interface SectionSessionRecord {
  id: number;
  section_role: DeviceRole;
  entered_at: string;
  last_seen_at: string;
  closed_at: string | null;
  closed_by: string | null;
  device_info: string;
  status: SectionSessionStatus;
}

export interface SectionSessionsResponse {
  active_sessions: SectionSessionRecord[];
  recent_closed_sessions: SectionSessionRecord[];
  active_counts_by_role: Record<DeviceRole, number>;
}

export type SessionStatus = 'OPEN' | 'PAID' | 'CANCELLED';

export type PrepStatus = 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELLED';

export type UpdatableKdsStatus = 'PREPARING' | 'READY' | 'DELIVERED';

export type PaymentMethod =
  | 'EFECTIVO'
  | 'PAGO_DIGITAL'
  | 'NEQUI'
  | 'DAVIPLATA'
  | 'TARJETA'
  | 'TRANSFERENCIA';

export type UnifiedPaymentGroup = 'EFECTIVO' | 'PAGO_DIGITAL' | 'TARJETA';

export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'EFECTIVO',
  'PAGO_DIGITAL',
  'TARJETA',
];

export const DIGITAL_PAYMENT_CHANNELS = [
  'Nequi',
  'Llave',
  'Transferencia',
] as const;

export type DigitalPaymentChannel = (typeof DIGITAL_PAYMENT_CHANNELS)[number];

export const ROLE_LABELS: Record<DeviceRole, string> = {
  MESERO: 'Mesero',
  PIZZERIA: 'Pizzería',
  COCINA: 'Cocina',
  CAJERO: 'Caja',
};

export interface MenuIngredient {
  id: number;
  name: string;
  category_label: string;
  is_available: boolean;
  sort_order: number;
  warning_badge: string;
  affected_products: string[];
}

export interface MenuProduct {
  id: number;
  category_id: number;
  name: string;
  price_cop: number;
  station: Station;
  is_available: boolean;
  requires_kds?: boolean;
  missing_ingredients?: string[];
  flavor_warnings?: Record<string, string[]>;
}

export interface MenuCategory {
  id: number;
  name: string;
  default_station: Station;
  sort_order: number;
  products: MenuProduct[];
}

export interface PizzaSizePricing {
  size: 'Personal' | 'Pequeña' | 'Mediana' | 'Grande' | 'Extra Grande';
  slices: number;
  base_price_cop: number;
  addition_cop: number;
  cheese_border_cop: number;
  allows_pantalon: boolean;
  max_flavors: number;
}

export interface PizzaConfig {
  flavors: string[];
  sizes: PizzaSizePricing[];
  additions?: string[];
  flavor_warnings?: Record<string, string[]>;
  flavor_recipes?: Record<string, string[]>;
}

export interface MenuResponse {
  categories: MenuCategory[];
  products: MenuProduct[];
  ingredients?: MenuIngredient[];
  juice_flavors?: string[];
  fixed_service_tip_cop?: number;
  pizza_config: PizzaConfig;
  michelada_surcharge_cop: number;
}

export interface LiveTableStatus {
  table_number: number;
  label: string;
  status: 'FREE' | 'OCCUPIED';
  session_id: number | null;
  opened_at: string | null;
  elapsed_minutes: number;
  total_cop: number;
  paid_cop: number;
  remaining_cop: number;
  has_cross_station: boolean;
  pending_items_count: number;
  ready_items_count: number;
}

export interface TablesResponse {
  tables: LiveTableStatus[];
}

export interface OrderItemPayload {
  product_id: number;
  flavors?: string[];
  juice_flavor?: string;
  cheese_border?: boolean;
  additions?: string[];
  additions_count?: number;
  michelada?: boolean;
  quantity: number;
  notes?: string;
}

export interface CreateOrderPayload {
  table_number: number;
  idempotency_key: string;
  items: OrderItemPayload[];
}

export interface OrderItemDetail {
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
  updated_at?: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  missing_ingredients?: string[];
}

export interface OrderBatchResponse {
  idempotent_replay: boolean;
  session: {
    id: number;
    table_number: number;
    status: SessionStatus;
    opened_at: string;
    closed_at: string | null;
    total_cop: number;
    has_cross_station: boolean;
  };
  batch: {
    id: number;
    session_id: number;
    batch_number: number;
    shift_order_number?: number;
    idempotency_key: string;
    has_cross_station: boolean;
    created_at: string;
    items: OrderItemDetail[];
  };
}

export interface KdsItem {
  id: number;
  batch_id: number;
  batch_number: number;
  shift_order_number?: number;
  session_id: number;
  table_number: number;
  table_label: string;
  opened_at: string;
  elapsed_minutes: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'PENDING' | 'PREPARING';
  has_cross_station: boolean;
  cross_station_alert: string | null;
  missing_ingredients?: string[];
}

export interface KdsCounterpartItem {
  id: number;
  product_name_snapshot: string;
  quantity: number;
  prep_status: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED';
}

export interface KdsCounterpartStatus {
  station: Station;
  status: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED';
  pending_count: number;
  preparing_count: number;
  ready_count: number;
  delivered_count: number;
  total_units: number;
  summary_label: string;
  items?: KdsCounterpartItem[];
  items_summary?: string;
}

export interface KdsBatchCard {
  batch_id: number;
  batch_number: number;
  shift_order_number?: number;
  batch_created_at: string;
  session_id: number;
  table_number: number;
  table_label: string;
  opened_at: string;
  elapsed_minutes: number;
  has_cross_station: boolean;
  cross_station_alert: string | null;
  counterpart_status?: KdsCounterpartStatus | null;
  items: KdsItem[];
}

export interface KdsStationResponse {
  station: Station;
  batches: KdsBatchCard[];
  items: KdsItem[];
}

export interface KdsHistoryItem {
  id: number;
  batch_id: number;
  batch_number: number;
  session_id: number;
  table_number: number;
  table_label: string;
  session_status: SessionStatus;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  notes: string | null;
  station: Station;
  prep_status: 'READY' | 'DELIVERED' | 'CANCELLED';
  cancel_reason: string | null;
  ordered_at: string;
  completed_at: string;
}

export interface KdsStationHistoryResponse {
  station: Station;
  date: string;
  dispatched_units_count: number;
  cancelled_units_count: number;
  items: KdsHistoryItem[];
}

export interface UpdateKdsStatusResponse {
  item: {
    id: number;
    batch_id: number;
    session_id: number;
    product_id: number;
    product_name_snapshot: string;
    quantity: number;
    notes: string | null;
    station: Station;
    prep_status: PrepStatus;
  };
  session: {
    id: number;
    table_number: number;
    has_cross_station: boolean;
    total_cop: number;
  };
}

export interface SessionBatchSummary {
  id: number;
  session_id: number;
  batch_number: number;
  shift_order_number?: number;
  idempotency_key: string;
  has_cross_station: boolean;
  created_at: string;
}

export interface PaymentRecord {
  id: number;
  session_id: number;
  idempotency_key: string;
  request_key: string;
  method: PaymentMethod;
  payment_channel?: string | null;
  amount_cop: number;
  cash_received_cop: number;
  change_cop: number;
  payer_label?: string | null;
  created_at: string;
}

export interface ItemCancellationRecord {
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

export interface SessionDetailResponse {
  session: {
    id: number;
    table_number: number;
    status: SessionStatus;
    has_cross_station: boolean;
    opened_at: string;
    closed_at: string | null;
    total_cop: number;
    service_tip_cop?: number;
    ticket_number?: number | null;
    paid_cop: number;
    remaining_cop: number;
  };
  batches: SessionBatchSummary[];
  items: OrderItemDetail[];
  payments: PaymentRecord[];
  cancellations: ItemCancellationRecord[];
}

export interface CancelItemResponse {
  cancelled_item: OrderItemDetail;
  cancelled_quantity?: number;
  remaining_quantity?: number;
  audit: ItemCancellationRecord;
  session: {
    id: number;
    table_number: number;
    status: SessionStatus;
    total_cop: number;
    has_cross_station: boolean;
  };
}

export interface PaymentEntryPayload {
  method: PaymentMethod;
  payment_channel?: string;
  amount_cop: number;
  cash_received_cop?: number;
  payer_label?: string;
}

export interface PaySessionPayload {
  idempotency_key: string;
  payments: PaymentEntryPayload[];
  close_session?: boolean;
  service_tip_cop?: number;
}

export interface PaySessionResponse {
  idempotent_replay: boolean;
  session: {
    id: number;
    table_number: number;
    status: SessionStatus;
    opened_at: string;
    closed_at: string | null;
    total_cop: number;
    service_tip_cop?: number;
    ticket_number?: number | null;
  };
  payments: PaymentRecord[];
  all_session_payments: PaymentRecord[];
  total_paid_cop: number;
  remaining_cop: number;
  total_change_cop: number;
}

export interface PaymentMethodSummary {
  method: PaymentMethod;
  total_cop: number;
  transactions_count: number;
  total_cash_received_cop: number;
  total_change_cop: number;
}

export interface UnifiedPaymentSummary {
  group?: UnifiedPaymentGroup;
  method?: UnifiedPaymentGroup;
  total_cop: number;
  transactions_count: number;
  total_cash_received_cop: number;
  total_change_cop: number;
}

export interface InheritedBaseInfo {
  has_previous_shift: boolean;
  previous_shift_id: number | null;
  previous_business_date: string | null;
  previous_closed_at: string | null;
  bills_cop: number;
  coins_cop: number;
  total_cop: number;
}

export interface CashierShift {
  id: number;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  closed_at: string | null;
  closing_notes: string | null;
  opening_bills_cop?: number;
  opening_coins_cop?: number;
  opening_base_cop?: number;
  inherited_opening_base_cop?: number;
  opening_base_confirmed?: boolean;
  opening_variance_cop?: number;
  opening_variance_note?: string | null;
  closing_base_bills_cop?: number;
  closing_base_coins_cop?: number;
  closing_base_cop?: number;
  counted_cash_cop?: number | null;
  external_cash_replenishment_cop?: number;
  closing_variance_cop?: number | null;
}

export interface ShiftSummary extends CashierShift {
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
  expected_cash_in_drawer_cop: number;
  attended_sessions_count: number;
  total_collected_cop: number;
  total_service_tips_cop: number;
}

export type ExpenseCategory =
  | 'GASTO_HORMIGA'
  | 'ASEO_INSUMOS'
  | 'TRANSPORTE'
  | 'OTROS';

export type ExpenseSourceMethod =
  | 'EFECTIVO'
  | 'PAGO_DIGITAL'
  | 'NEQUI'
  | 'DAVIPLATA'
  | 'TRANSFERENCIA';

export interface CashExpenseRecord {
  id: number;
  shift_id: number | null;
  category: ExpenseCategory;
  description: string;
  amount_cop: number;
  source_method: ExpenseSourceMethod;
  payment_channel?: string | null;
  created_at: string;
}

export interface CashExpensesListResponse {
  shift: CashierShift | null;
  total_expenses_cop: number;
  cash_expenses_cop: number;
  expenses: CashExpenseRecord[];
}

export interface WorkerPayoutRecord {
  id: number;
  shift_id: number | null;
  worker_name: string;
  role_label: string | null;
  amount_cop: number;
  base_amount_cop?: number;
  source_method: ExpenseSourceMethod;
  payment_channel?: string | null;
  entry_time?: string | null;
  exit_time?: string | null;
  worked_hours?: number | null;
  hourly_rate_cop?: number | null;
  notes: string | null;
  tip_amount_cop?: number;
  tip_distribution_id?: number | null;
  created_at: string;
}

export interface TipDistributionRecipient {
  payout_id: number;
  worker_name: string;
  role_label: string | null;
  base_amount_cop?: number;
  tip_share_cop: number;
  total_paid_cop?: number;
}

export interface ShiftTipDistribution {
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
  recipients: TipDistributionRecipient[];
  distributed_at: string;
}

export interface DistributeTipsPayload {
  shift_id: number;
  workers: Array<{
    payout_id?: number;
    worker_name: string;
    role_label?: string;
  }>;
  source_method: ExpenseSourceMethod;
  payment_channel?: string;
}

export interface DistributeTipsResponse {
  distribution: ShiftTipDistribution;
  updated_payouts: WorkerPayoutRecord[];
}

export interface WorkerPayoutsListResponse {
  shift: CashierShift | null;
  total_payouts_cop: number;
  total_base_payouts_cop?: number;
  total_tip_payouts_cop?: number;
  cash_payouts_cop: number;
  payouts: WorkerPayoutRecord[];
}

export type ExportPeriod = 'DAY' | 'WEEK' | 'MONTH';

export interface ReportMonthOption {
  month: string;
  label: string;
  start_date: string;
  end_date: string;
  worked_days_count: number;
}

export interface ReportWeekOption {
  week_key: string;
  label: string;
  start_date: string;
  end_date: string;
  worked_days_count: number;
}

export interface AvailableReportPeriodsResponse {
  months: ReportMonthOption[];
  weeks: ReportWeekOption[];
}

export interface DailyReportResponse {
  date: string;
  timezone: 'America/Bogota';
  shift?: CashierShift | null;
  active_shift?: CashierShift | null;
  inherited_base?: InheritedBaseInfo;
  opening_bills_cop?: number;
  opening_coins_cop?: number;
  opening_base_cop?: number;
  inherited_opening_base_cop?: number;
  opening_base_confirmed?: boolean;
  opening_variance_cop?: number;
  opening_variance_note?: string | null;
  closing_base_bills_cop?: number;
  closing_base_coins_cop?: number;
  closing_base_cop?: number;
  counted_cash_cop?: number | null;
  external_cash_replenishment_cop?: number;
  closing_variance_cop?: number | null;
  total_collected_cop: number;
  total_service_tips_cop?: number;
  total_expenses_cop?: number;
  cash_expenses_cop?: number;
  total_worker_payouts_cop?: number;
  total_worker_base_payouts_cop?: number;
  total_worker_tip_payouts_cop?: number;
  cash_worker_payouts_cop?: number;
  net_cash_sales_cop?: number;
  expected_cash_in_drawer_cop?: number;
  attended_sessions_count: number;
  tables_served_count: number;
  open_sessions_count: number;
  by_method: Record<PaymentMethod, number>;
  methods_breakdown: PaymentMethodSummary[];
  grouped_by_method?: Record<UnifiedPaymentGroup, number>;
  grouped_methods_breakdown?: UnifiedPaymentSummary[];
  tip_distribution?: ShiftTipDistribution | null;
}

export interface ClosedSessionHistoryEntry {
  session_id: number;
  ticket_number?: number | null;
  table_number: number;
  table_label: string;
  opened_at: string;
  closed_at: string | null;
  total_cop: number;
  service_tip_cop?: number;
  items: OrderItemDetail[];
  payments: PaymentRecord[];
}

export interface CancellationHistoryEntry extends ItemCancellationRecord {
  table_number: number;
  table_label: string;
}

export interface CashierShiftHistoryResponse {
  date: string;
  timezone: 'America/Bogota';
  closed_sessions: ClosedSessionHistoryEntry[];
  cancellations: CancellationHistoryEntry[];
}

export interface WaiterHistoryItem extends OrderItemDetail {
  batch_number: number;
}

export interface WaiterAttendedSession {
  session_id: number;
  table_number: number;
  table_label: string;
  status: SessionStatus;
  opened_at: string;
  closed_at: string | null;
  total_cop: number;
  rounds_count: number;
  items_count: number;
  items: WaiterHistoryItem[];
}

export interface WaiterDailyHistoryResponse {
  date: string;
  timezone: 'America/Bogota';
  total_sessions_count: number;
  sessions: WaiterAttendedSession[];
}

export interface DeviceRegistrationResponse {
  device: {
    id: number;
    token: string;
    role: DeviceRole;
    updated_at: string;
  };
}

export type PosEventType = 'NEW_ORDER_BATCH' | 'ORDER_ITEM_READY' | 'STATION_BELL';

export interface PosEventItem {
  id: number;
  event_type: PosEventType;
  target_role: DeviceRole;
  station: Station | null;
  table_number: number | null;
  title: string;
  body: string;
  data: Record<string, string>;
  created_at: string;
}

export interface PosEventsFeedResponse {
  role: DeviceRole;
  latest_event_id: number;
  events: PosEventItem[];
}

export interface RingStationBellResponse {
  event: PosEventItem;
}

export interface AlertBannerMessage {
  id: string;
  title: string;
  subtitle: string;
  crossStationWarning: string | null;
  createdAt: number;
}

export interface TransferTableResponse {
  session: {
    id: number;
    table_number: number;
    table_label: string;
    status: SessionStatus;
    opened_at: string;
    total_cop: number;
    has_cross_station: boolean;
  };
  from_table_number: number;
  to_table_number: number;
  to_table_label: string;
}

export interface BackupFileInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupRunResult {
  filename: string;
  size_bytes: number;
  created_at: string;
  retained_count: number;
  pruned_count: number;
}

export interface CancelSessionResponse {
  session: {
    id: number;
    table_number: number;
    status: SessionStatus;
    closed_at: string;
    total_cop: number;
    has_cross_station: boolean;
  };
  cancelled_items_count: number;
  reason: string;
}
