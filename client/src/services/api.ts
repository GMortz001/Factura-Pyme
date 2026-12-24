import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  AccessRole,
  AvailableReportPeriodsResponse,
  BackupFileInfo,
  BackupRunResult,
  BootstrapStatusResponse,
  CancelItemResponse,
  CancelSessionResponse,
  CashExpenseRecord,
  CashExpensesListResponse,
  CashierShift,
  CashierShiftHistoryResponse,
  CreateOrderPayload,
  DailyReportResponse,
  DeviceRegistrationResponse,
  DeviceRole,
  DistributeTipsPayload,
  DistributeTipsResponse,
  ExpenseCategory,
  ExpenseSourceMethod,
  ExportPeriod,
  InheritedBaseInfo,
  KdsStationHistoryResponse,
  KdsStationResponse,
  LiveTableStatus,
  LoginPinResponse,
  ManagementRole,
  ManagementUser,
  ManagerAuthSession,
  MenuIngredient,
  MenuProduct,
  MenuResponse,
  OrderBatchResponse,
  PosEventsFeedResponse,
  RingStationBellResponse,
  OrderItemPayload,
  PaySessionPayload,
  PaySessionResponse,
  PaymentEntryPayload,
  SectionPinOverview,
  SectionPinRevealResponse,
  SectionSessionRecord,
  SectionSessionsResponse,
  SessionDetailResponse,
  ShiftSummary,
  Station,
  TablesResponse,
  TransferTableResponse,
  UpdatableKdsStatus,
  UpdateKdsStatusResponse,
  WaiterDailyHistoryResponse,
  WorkerPayoutRecord,
  WorkerPayoutsListResponse,
} from '../types';

const API_BASE_STORAGE_KEY = 'factura_pyme_api_base_url';
const DEVICE_TOKEN_STORAGE_KEY = 'factura_pyme_device_token';
const SECTION_SESSION_STORAGE_KEY = 'factura_pyme_section_session_v1';
const MANAGER_SESSION_STORAGE_KEY = 'factura_pyme_manager_session_v1';

let currentAccessRole: AccessRole | null = null;
let currentSectionToken: string | null = null;
let currentManagerToken: string | null = null;
let onSectionRevokedListener: ((reason: string) => void) | null = null;
let onManagerAuthExpiredListener: ((reason: string) => void) | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))
    );
  }
  return btoa(binary);
}

export interface StoredSectionSession {
  role: DeviceRole;
  token: string;
  sessionId?: number;
  enteredAt?: string;
}

export function setActiveAccessRole(role: AccessRole | null): void {
  currentAccessRole = role;
}

export function setSectionSessionToken(token: string | null): void {
  currentSectionToken = token;
}

export function setManagerAuthToken(token: string | null): void {
  currentManagerToken = token;
}

export function setOnSectionRevokedListener(
  listener: ((reason: string) => void) | null
): void {
  onSectionRevokedListener = listener;
}

export function setOnManagerAuthExpiredListener(
  listener: ((reason: string) => void) | null
): void {
  onManagerAuthExpiredListener = listener;
}

export function saveStoredSectionSession(session: StoredSectionSession | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(SECTION_SESSION_STORAGE_KEY);
      localStorage.removeItem(SECTION_SESSION_STORAGE_KEY);
    } else if (session.role === 'COCINA' || session.role === 'PIZZERIA') {
      localStorage.setItem(SECTION_SESSION_STORAGE_KEY, JSON.stringify(session));
      sessionStorage.removeItem(SECTION_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SECTION_SESSION_STORAGE_KEY, JSON.stringify(session));
      localStorage.removeItem(SECTION_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignorar restricciones de almacenamiento local
  }
}

export function loadStoredSectionSession(): StoredSectionSession | null {
  try {
    const raw =
      localStorage.getItem(SECTION_SESSION_STORAGE_KEY) ??
      sessionStorage.getItem(SECTION_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSectionSession>;
    if (
      parsed &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      (parsed.role === 'MESERO' ||
        parsed.role === 'PIZZERIA' ||
        parsed.role === 'COCINA' ||
        parsed.role === 'CAJERO')
    ) {
      return {
        role: parsed.role,
        token: parsed.token,
        ...(typeof parsed.sessionId === 'number' ? { sessionId: parsed.sessionId } : {}),
        ...(typeof parsed.enteredAt === 'string' ? { enteredAt: parsed.enteredAt } : {}),
      };
    }
  } catch {
    // Ignorar JSON corrupto
  }
  return null;
}

export function saveStoredManagerSession(session: ManagerAuthSession | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(MANAGER_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(MANAGER_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignorar restricciones de sessionStorage
  }
}

export function loadStoredManagerSession(): ManagerAuthSession | null {
  try {
    const raw = sessionStorage.getItem(MANAGER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ManagerAuthSession>;
    if (
      parsed &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed.expires_at === 'string' &&
      parsed.user &&
      typeof parsed.user.email === 'string' &&
      (parsed.user.role === 'admin' || parsed.user.role === 'manager')
    ) {
      return parsed as ManagerAuthSession;
    }
  } catch {
    // Ignorar JSON corrupto
  }
  return null;
}

/**
 * Genera un UUID v4 criptográfico compatible tanto con contextos HTTPS/localhost
 * (crypto.randomUUID) como con WebViews Android conectados por IP LAN HTTP (crypto.getRandomValues).
 */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  // Ajustar bits RFC 4122 versión 4 y variante 10xx
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function getConfiguredApiBaseUrl(): string {
  try {
    const stored = localStorage.getItem(API_BASE_STORAGE_KEY);
    if (stored && stored.trim().length > 0) {
      return stored.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignorar acceso restringido a localStorage
  }

  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  return '';
}

export function setConfiguredApiBaseUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '');
  if (clean.length === 0) {
    localStorage.removeItem(API_BASE_STORAGE_KEY);
  } else {
    localStorage.setItem(API_BASE_STORAGE_KEY, clean);
  }
}

export function getOrCreateLocalDeviceToken(): string {
  try {
    const existing = localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY);
    if (existing && existing.length >= 12) {
      return existing;
    }
    const created = `agy-pos-${generateIdempotencyKey()}`;
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, created);
    return created;
  } catch {
    return `agy-pos-${generateIdempotencyKey()}`;
  }
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 600;

interface RequestOptions {
  timeoutMs?: number;
  retryOnNetworkError?: boolean;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (currentAccessRole) {
    headers['X-Access-Role'] = currentAccessRole;
  }
  if (currentSectionToken) {
    headers['X-Section-Token'] = currentSectionToken;
  }
  if (currentManagerToken) {
    headers.Authorization = `Bearer ${currentManagerToken}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(),
        ...(init?.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  options?: RequestOptions
): Promise<T> {
  const baseUrl = getConfiguredApiBaseUrl();
  const url = `${baseUrl}${path}`;
  const method = (init?.method ?? 'GET').toUpperCase();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts =
    options?.retryOnNetworkError === true || method === 'GET' ? 2 : 1;

  let response: Response | null = null;
  let lastNetworkErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await fetchWithTimeout(url, init, timeoutMs);
      break;
    } catch (err) {
      lastNetworkErr = err;
      if (attempt < maxAttempts) {
        await waitMs(RETRY_DELAY_MS);
      }
    }
  }

  if (!response) {
    const isTimeout =
      lastNetworkErr instanceof DOMException && lastNetworkErr.name === 'AbortError';
    throw new ApiClientError(
      0,
      isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
      isTimeout
        ? 'El servidor tardó demasiado en responder. Verifica la señal Wi-Fi.'
        : 'Sin conexión con el servidor POS. Verifica la red Wi-Fi o la dirección del backend.'
    );
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj = parsed as { error?: { code?: string; message?: string } } | null;
    const code = errObj?.error?.code ?? `HTTP_${response.status}`;
    const message =
      errObj?.error?.message ?? `Error del servidor (código HTTP ${response.status}).`;

    if (
      response.status === 401 &&
      (code === 'SESSION_REVOKED' || code === 'SECTION_TOKEN_REQUIRED') &&
      currentSectionToken
    ) {
      currentSectionToken = null;
      saveStoredSectionSession(null);
      onSectionRevokedListener?.(message);
    }

    if (
      response.status === 401 &&
      (code === 'MANAGER_SESSION_INVALID' || code === 'MANAGER_AUTH_REQUIRED') &&
      currentManagerToken
    ) {
      currentManagerToken = null;
      saveStoredManagerSession(null);
      onManagerAuthExpiredListener?.(message);
    }

    throw new ApiClientError(response.status, code, message);
  }

  return parsed as T;
}

export const api = {
  checkHealth(): Promise<{ status: string; timestamp: string }> {
    return requestJson<{ status: string; timestamp: string }>('/api/health');
  },

  getMenu(): Promise<MenuResponse> {
    return requestJson<MenuResponse>('/api/menu');
  },

  getTables(): Promise<TablesResponse> {
    return requestJson<TablesResponse>('/api/tables');
  },

  addExtraTable(label?: string): Promise<{ table: LiveTableStatus }> {
    return requestJson<{ table: LiveTableStatus }>('/api/tables/extra', {
      method: 'POST',
      body: JSON.stringify(label && label.trim().length > 0 ? { label: label.trim() } : {}),
    });
  },

  removeExtraTable(tableNumber: number): Promise<{ removed_table_number: number }> {
    return requestJson<{ removed_table_number: number }>(
      `/api/tables/extra/${tableNumber}`,
      { method: 'DELETE' }
    );
  },

  getWaiterHistory(date?: string): Promise<WaiterDailyHistoryResponse> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    return requestJson<WaiterDailyHistoryResponse>(`/api/tables/history${query}`);
  },

  createOrder(params: {
    tableNumber: number;
    items: OrderItemPayload[];
    idempotencyKey?: string;
  }): Promise<OrderBatchResponse> {
    const payload: CreateOrderPayload = {
      table_number: params.tableNumber,
      idempotency_key: params.idempotencyKey ?? generateIdempotencyKey(),
      items: params.items,
    };
    return requestJson<OrderBatchResponse>(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { retryOnNetworkError: true }
    );
  },

  getKdsByStation(station: Station): Promise<KdsStationResponse> {
    return requestJson<KdsStationResponse>(`/api/kds/${station}`);
  },

  getKdsHistory(
    station: Station,
    date?: string
  ): Promise<KdsStationHistoryResponse> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    return requestJson<KdsStationHistoryResponse>(
      `/api/kds/${station}/history${query}`
    );
  },

  updateKdsItemStatus(
    itemId: number,
    status: UpdatableKdsStatus
  ): Promise<UpdateKdsStatusResponse> {
    return requestJson<UpdateKdsStatusResponse>(`/api/kds/items/${itemId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  getSessionDetail(sessionId: number): Promise<SessionDetailResponse> {
    return requestJson<SessionDetailResponse>(`/api/sessions/${sessionId}`);
  },

  cancelSessionItem(
    sessionId: number,
    itemId: number,
    reason: string,
    quantity?: number
  ): Promise<CancelItemResponse> {
    return requestJson<CancelItemResponse>(`/api/sessions/${sessionId}/items/${itemId}`, {
      method: 'DELETE',
      body: JSON.stringify({
        reason,
        ...(quantity !== undefined ? { quantity } : {}),
      }),
    });
  },

  paySession(params: {
    sessionId: number;
    payments: PaymentEntryPayload[];
    idempotencyKey?: string;
    closeSession?: boolean;
    serviceTipCop?: number;
  }): Promise<PaySessionResponse> {
    const payload: PaySessionPayload = {
      idempotency_key: params.idempotencyKey ?? generateIdempotencyKey(),
      payments: params.payments,
      ...(params.closeSession !== undefined ? { close_session: params.closeSession } : {}),
      ...(params.serviceTipCop !== undefined && params.serviceTipCop > 0
        ? { service_tip_cop: params.serviceTipCop }
        : {}),
    };
    return requestJson<PaySessionResponse>(
      `/api/sessions/${params.sessionId}/pay`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { retryOnNetworkError: true }
    );
  },

  getDailyReport(params?: { date?: string; shiftId?: number }): Promise<DailyReportResponse> {
    const search = new URLSearchParams();
    if (params?.date) search.set('date', params.date);
    if (params?.shiftId !== undefined) search.set('shiftId', String(params.shiftId));
    const qs = search.toString();
    return requestJson<DailyReportResponse>(`/api/reports/daily${qs ? `?${qs}` : ''}`);
  },

  getShifts(): Promise<{
    active_shift: CashierShift | null;
    inherited_base?: InheritedBaseInfo;
    shifts: ShiftSummary[];
  }> {
    return requestJson<{
      active_shift: CashierShift | null;
      inherited_base?: InheritedBaseInfo;
      shifts: ShiftSummary[];
    }>('/api/reports/shifts');
  },

  openShift(params?: {
    businessDate?: string;
    openingBillsCop?: number;
    openingCoinsCop?: number;
    openingBaseConfirmed?: boolean;
    openingVarianceNote?: string;
  }): Promise<{ shift: CashierShift; inherited_base?: InheritedBaseInfo }> {
    return requestJson<{ shift: CashierShift; inherited_base?: InheritedBaseInfo }>(
      '/api/reports/shifts/open',
      {
        method: 'POST',
        body: JSON.stringify({
          ...(params?.businessDate ? { business_date: params.businessDate } : {}),
          ...(params?.openingBillsCop !== undefined
            ? { opening_bills_cop: params.openingBillsCop }
            : {}),
          ...(params?.openingCoinsCop !== undefined
            ? { opening_coins_cop: params.openingCoinsCop }
            : {}),
          ...(params?.openingBaseConfirmed !== undefined
            ? { opening_base_confirmed: params.openingBaseConfirmed }
            : {}),
          ...(params?.openingVarianceNote && params.openingVarianceNote.trim().length > 0
            ? { opening_variance_note: params.openingVarianceNote.trim() }
            : {}),
        }),
      }
    );
  },

  updateShiftBase(params: {
    openingBillsCop: number;
    openingCoinsCop: number;
    openingBaseConfirmed?: boolean;
    openingVarianceNote?: string;
  }): Promise<{ shift: CashierShift }> {
    return requestJson<{ shift: CashierShift }>('/api/reports/shifts/base', {
      method: 'PATCH',
      body: JSON.stringify({
        opening_bills_cop: params.openingBillsCop,
        opening_coins_cop: params.openingCoinsCop,
        ...(params.openingBaseConfirmed !== undefined
          ? { opening_base_confirmed: params.openingBaseConfirmed }
          : {}),
        ...(params.openingVarianceNote !== undefined
          ? { opening_variance_note: params.openingVarianceNote }
          : {}),
      }),
    });
  },

  closeShift(
    params?:
      | string
      | {
          notes?: string;
          countedCashCop?: number;
          closingBaseBillsCop?: number;
          closingBaseCoinsCop?: number;
          externalCashReplenishmentCop?: number;
        }
  ): Promise<{ shift: ShiftSummary }> {
    const payload =
      typeof params === 'string'
        ? params.trim().length > 0
          ? { notes: params.trim() }
          : {}
        : {
            ...(params?.notes && params.notes.trim().length > 0
              ? { notes: params.notes.trim() }
              : {}),
            ...(params?.countedCashCop !== undefined
              ? { counted_cash_cop: params.countedCashCop }
              : {}),
            ...(params?.closingBaseBillsCop !== undefined
              ? { closing_base_bills_cop: params.closingBaseBillsCop }
              : {}),
            ...(params?.closingBaseCoinsCop !== undefined
              ? { closing_base_coins_cop: params.closingBaseCoinsCop }
              : {}),
            ...(params?.externalCashReplenishmentCop !== undefined
              ? {
                  external_cash_replenishment_cop:
                    params.externalCashReplenishmentCop,
                }
              : {}),
          };

    return requestJson<{ shift: ShiftSummary }>('/api/reports/shifts/close', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getExpenses(params?: {
    shiftId?: number;
    date?: string;
  }): Promise<CashExpensesListResponse> {
    const search = new URLSearchParams();
    if (params?.date) search.set('date', params.date);
    if (params?.shiftId !== undefined) search.set('shiftId', String(params.shiftId));
    const qs = search.toString();
    return requestJson<CashExpensesListResponse>(
      `/api/reports/expenses${qs ? `?${qs}` : ''}`
    );
  },

  createExpense(params: {
    description: string;
    amountCop: number;
    category: ExpenseCategory;
    sourceMethod: ExpenseSourceMethod;
    paymentChannel?: string;
  }): Promise<{ expense: CashExpenseRecord }> {
    return requestJson<{ expense: CashExpenseRecord }>('/api/reports/expenses', {
      method: 'POST',
      body: JSON.stringify({
        description: params.description,
        amount_cop: params.amountCop,
        category: params.category,
        source_method: params.sourceMethod,
        ...(params.paymentChannel && params.paymentChannel.trim().length > 0
          ? { payment_channel: params.paymentChannel.trim() }
          : {}),
      }),
    });
  },

  deleteExpense(expenseId: number): Promise<{ deleted_id: number }> {
    return requestJson<{ deleted_id: number }>(`/api/reports/expenses/${expenseId}`, {
      method: 'DELETE',
    });
  },

  getWorkerPayouts(params?: {
    shiftId?: number;
    date?: string;
  }): Promise<WorkerPayoutsListResponse> {
    const search = new URLSearchParams();
    if (params?.date) search.set('date', params.date);
    if (params?.shiftId !== undefined) search.set('shiftId', String(params.shiftId));
    const qs = search.toString();
    return requestJson<WorkerPayoutsListResponse>(
      `/api/reports/worker-payouts${qs ? `?${qs}` : ''}`
    );
  },

  createWorkerPayout(params: {
    workerName: string;
    roleLabel?: string;
    amountCop: number;
    sourceMethod: ExpenseSourceMethod;
    paymentChannel?: string;
    entryTime?: string;
    exitTime?: string;
    workedHours?: number;
    hourlyRateCop?: number;
    notes?: string;
  }): Promise<{ payout: WorkerPayoutRecord }> {
    return requestJson<{ payout: WorkerPayoutRecord }>('/api/reports/worker-payouts', {
      method: 'POST',
      body: JSON.stringify({
        worker_name: params.workerName,
        ...(params.roleLabel && params.roleLabel.trim().length > 0
          ? { role_label: params.roleLabel.trim() }
          : {}),
        amount_cop: params.amountCop,
        source_method: params.sourceMethod,
        ...(params.paymentChannel && params.paymentChannel.trim().length > 0
          ? { payment_channel: params.paymentChannel.trim() }
          : {}),
        ...(params.entryTime && params.entryTime.trim().length > 0
          ? { entry_time: params.entryTime.trim() }
          : {}),
        ...(params.exitTime && params.exitTime.trim().length > 0
          ? { exit_time: params.exitTime.trim() }
          : {}),
        ...(typeof params.workedHours === 'number' && params.workedHours > 0
          ? { worked_hours: params.workedHours }
          : {}),
        ...(typeof params.hourlyRateCop === 'number' && params.hourlyRateCop >= 0
          ? { hourly_rate_cop: params.hourlyRateCop }
          : {}),
        ...(params.notes && params.notes.trim().length > 0
          ? { notes: params.notes.trim() }
          : {}),
      }),
    });
  },

  deleteWorkerPayout(payoutId: number): Promise<{ deleted_id: number }> {
    return requestJson<{ deleted_id: number }>(`/api/reports/worker-payouts/${payoutId}`, {
      method: 'DELETE',
    });
  },

  distributeTips(payload: DistributeTipsPayload): Promise<DistributeTipsResponse> {
    return requestJson<DistributeTipsResponse>('/api/reports/tips/distribute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getReportPeriods(): Promise<AvailableReportPeriodsResponse> {
    return requestJson<AvailableReportPeriodsResponse>('/api/reports/periods');
  },

  async downloadArqueoExcel(params: {
    period: ExportPeriod;
    date?: string;
    shiftId?: number;
    month?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<string> {
    const search = new URLSearchParams();
    search.set('period', params.period);
    if (params.date) search.set('date', params.date);
    if (params.period === 'DAY' && params.shiftId !== undefined) {
      search.set('shiftId', String(params.shiftId));
    }
    if (params.period === 'MONTH' && params.month) {
      search.set('month', params.month);
    }
    if (params.period === 'WEEK' && params.startDate && params.endDate) {
      search.set('startDate', params.startDate);
      search.set('endDate', params.endDate);
    }
    const baseUrl = getConfiguredApiBaseUrl();
    const url = `${baseUrl}/api/reports/export?${search.toString()}`;
    const response = await fetch(url, {
      headers: buildAuthHeaders(),
    });
    if (!response.ok) {
      if (response.status === 401 && currentSectionToken) {
        currentSectionToken = null;
        saveStoredSectionSession(null);
        onSectionRevokedListener?.(
          'Tu sesión fue cerrada remotamente por Gerencia. Ingresa nuevamente con el PIN.'
        );
      }
      throw new ApiClientError(
        response.status,
        `HTTP_${response.status}`,
        'No se pudo generar el archivo Excel del arqueo.'
      );
    }

    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename =
      match?.[1] ?? `buona-pizza-arqueo-${params.period.toLowerCase()}.xls`;
    const blob = await response.blob();
    if (Capacitor.isNativePlatform()) {
      const result = await Filesystem.writeFile({
        path: filename,
        data: arrayBufferToBase64(await blob.arrayBuffer()),
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        url: result.uri,
        dialogTitle: 'Guardar o enviar Excel',
      });
      return filename;
    }

    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    }
    return filename;
  },

  getCashierHistory(date?: string): Promise<CashierShiftHistoryResponse> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    return requestJson<CashierShiftHistoryResponse>(`/api/reports/history${query}`);
  },

  registerDevice(role: DeviceRole, customToken?: string): Promise<DeviceRegistrationResponse> {
    const token = customToken ?? getOrCreateLocalDeviceToken();
    return requestJson<DeviceRegistrationResponse>('/api/devices/register', {
      method: 'POST',
      body: JSON.stringify({ token, role }),
    });
  },

  getPosEvents(role: DeviceRole, afterId?: number): Promise<PosEventsFeedResponse> {
    const search = new URLSearchParams();
    search.set('role', role);
    if (afterId !== undefined) {
      search.set('after_id', String(afterId));
    }
    return requestJson<PosEventsFeedResponse>(`/api/devices/events?${search.toString()}`);
  },

  ringStationBell(
    station: 'PIZZERIA' | 'COCINA',
    params?: {
      tableNumber?: number;
      sessionId?: number;
      batchId?: number;
      shiftOrderNumber?: number;
      message?: string;
    }
  ): Promise<RingStationBellResponse> {
    return requestJson<RingStationBellResponse>(`/api/kds/${station}/bell`, {
      method: 'POST',
      body: JSON.stringify({
        ...(params?.tableNumber !== undefined ? { table_number: params.tableNumber } : {}),
        ...(params?.sessionId !== undefined ? { session_id: params.sessionId } : {}),
        ...(params?.batchId !== undefined ? { batch_id: params.batchId } : {}),
        ...(params?.shiftOrderNumber !== undefined
          ? { shift_order_number: params.shiftOrderNumber }
          : {}),
        ...(params?.message && params.message.trim().length > 0
          ? { message: params.message.trim() }
          : {}),
      }),
    });
  },

  verifyCashierPin(pin: string): Promise<{ valid: boolean }> {
    return requestJson<{ valid: boolean }>('/api/auth/cashier-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },

  loginWithPin(role: DeviceRole, pin: string): Promise<LoginPinResponse> {
    return requestJson<LoginPinResponse>('/api/auth/login-pin', {
      method: 'POST',
      body: JSON.stringify({ role, pin }),
    });
  },

  checkSectionSession(): Promise<{ active: boolean; session: SectionSessionRecord }> {
    return requestJson<{ active: boolean; session: SectionSessionRecord }>(
      '/api/auth/session-check'
    );
  },

  logoutSectionSession(): Promise<{ closed: boolean }> {
    return requestJson<{ closed: boolean }>('/api/auth/logout-section', {
      method: 'POST',
    });
  },

  // --- Gestión / Administración (correo y contraseña) ---
  getManagementBootstrapStatus(): Promise<BootstrapStatusResponse> {
    return requestJson<BootstrapStatusResponse>('/api/management/bootstrap-status');
  },

  bootstrapFirstAdmin(params: {
    fullName: string;
    email: string;
    password: string;
  }): Promise<ManagerAuthSession> {
    return requestJson<ManagerAuthSession>('/api/management/bootstrap', {
      method: 'POST',
      body: JSON.stringify({
        full_name: params.fullName,
        email: params.email,
        password: params.password,
      }),
    });
  },

  loginManager(email: string, password: string): Promise<ManagerAuthSession> {
    return requestJson<ManagerAuthSession>('/api/management/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  getManagerMe(): Promise<{ user: ManagementUser }> {
    return requestJson<{ user: ManagementUser }>('/api/management/me');
  },

  logoutManager(): Promise<{ logged_out: boolean }> {
    return requestJson<{ logged_out: boolean }>('/api/management/logout', {
      method: 'POST',
    });
  },

  // --- PIN único por sección ---
  getSectionPins(): Promise<{ pins: SectionPinOverview[] }> {
    return requestJson<{ pins: SectionPinOverview[] }>('/api/management/pins');
  },

  revealSectionPin(role: DeviceRole): Promise<SectionPinRevealResponse> {
    return requestJson<SectionPinRevealResponse>(`/api/management/pins/${role}/reveal`);
  },

  rotateSectionPin(
    role: DeviceRole,
    customPin?: string
  ): Promise<SectionPinRevealResponse> {
    return requestJson<SectionPinRevealResponse>(`/api/management/pins/${role}/rotate`, {
      method: 'POST',
      body: JSON.stringify(customPin ? { custom_pin: customPin } : {}),
    });
  },

  // --- Control y cierre remoto de sesiones ---
  getSectionSessions(): Promise<SectionSessionsResponse> {
    return requestJson<SectionSessionsResponse>('/api/management/sessions');
  },

  closeSectionSessionRemotely(
    sessionId: number
  ): Promise<{ session: SectionSessionRecord }> {
    return requestJson<{ session: SectionSessionRecord }>(
      `/api/management/sessions/${sessionId}/close`,
      { method: 'POST' }
    );
  },

  closeAllSectionSessions(
    sectionRole: DeviceRole
  ): Promise<{ section_role: DeviceRole; closed_count: number }> {
    return requestJson<{ section_role: DeviceRole; closed_count: number }>(
      '/api/management/sessions/close-role',
      {
        method: 'POST',
        body: JSON.stringify({ section_role: sectionRole }),
      }
    );
  },

  // --- Gestión de cuentas Admin / Gerente (solo admin) ---
  getManagementUsers(): Promise<{ users: ManagementUser[] }> {
    return requestJson<{ users: ManagementUser[] }>('/api/management/users');
  },

  createManagementUser(params: {
    fullName: string;
    email: string;
    password: string;
    role: ManagementRole;
  }): Promise<{ user: ManagementUser }> {
    return requestJson<{ user: ManagementUser }>('/api/management/users', {
      method: 'POST',
      body: JSON.stringify({
        full_name: params.fullName,
        email: params.email,
        password: params.password,
        role: params.role,
      }),
    });
  },

  setManagementUserStatus(
    userId: number,
    isActive: boolean
  ): Promise<{ user: ManagementUser }> {
    return requestJson<{ user: ManagementUser }>(
      `/api/management/users/${userId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_active: isActive }),
      }
    );
  },

  resetManagementUserPassword(
    userId: number,
    password: string
  ): Promise<{ user: ManagementUser }> {
    return requestJson<{ user: ManagementUser }>(
      `/api/management/users/${userId}/password`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password }),
      }
    );
  },

  deleteManagementUser(userId: number): Promise<{ deleted_id: number }> {
    return requestJson<{ deleted_id: number }>(`/api/management/users/${userId}`, {
      method: 'DELETE',
    });
  },

  transferSession(
    sessionId: number,
    targetTableNumber: number
  ): Promise<TransferTableResponse> {
    return requestJson<TransferTableResponse>(`/api/sessions/${sessionId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ target_table_number: targetTableNumber }),
    });
  },

  cancelSession(sessionId: number, reason: string): Promise<CancelSessionResponse> {
    return requestJson<CancelSessionResponse>(`/api/sessions/${sessionId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  getManageMenu(): Promise<MenuResponse> {
    return requestJson<MenuResponse>('/api/menu/manage');
  },

  setProductAvailability(
    productId: number,
    isAvailable: boolean
  ): Promise<{ product: MenuProduct }> {
    return requestJson<{ product: MenuProduct }>(
      `/api/menu/products/${productId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_available: isAvailable }),
      }
    );
  },

  getIngredients(): Promise<{ ingredients: MenuIngredient[] }> {
    return requestJson<{ ingredients: MenuIngredient[] }>('/api/menu/ingredients');
  },

  setIngredientAvailability(
    ingredientId: number,
    isAvailable: boolean
  ): Promise<{ ingredient: MenuIngredient }> {
    return requestJson<{ ingredient: MenuIngredient }>(
      `/api/menu/ingredients/${ingredientId}/availability`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_available: isAvailable }),
      }
    );
  },

  getBackups(): Promise<{ backups: BackupFileInfo[] }> {
    return requestJson<{ backups: BackupFileInfo[] }>('/api/reports/backups');
  },

  createBackup(): Promise<{ backup: BackupRunResult }> {
    return requestJson<{ backup: BackupRunResult }>('/api/reports/backup', {
      method: 'POST',
    });
  },
};
