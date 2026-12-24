import type { DbExecutor } from '../databaseAdapter';
import {
  AppError,
  mapMethodToUnifiedGroup,
  type CashExpenseRow,
  type CashierShiftRow,
  type ItemCancellationRow,
  type OrderItemRow,
  type PaymentRow,
  type TableSessionRow,
  type UnifiedPaymentGroup,
  type WorkerPayoutRow,
} from '../types';
import { listCashExpenses } from './expenseService';
import { getDailySalesReport, resolveBogotaDayBounds } from './paymentService';
import { getBogotaDateString } from './shiftService';
import { formatTableLabel } from './tableService';
import { listWorkerPayouts } from './workerPayoutService';

export type ExportPeriod = 'DAY' | 'WEEK' | 'MONTH';

interface ExcelCell {
  value: string | number;
  type?: 'String' | 'Number';
  formula?: string;
  styleId?:
    | 'Header'
    | 'Title'
    | 'SubTitle'
    | 'SectionHeader'
    | 'Currency'
    | 'Decimal'
    | 'TotalDecimal'
    | 'TotalLabel'
    | 'TotalCurrency'
    | 'VarianceAlert'
    | 'Normal'
    | 'BoldText';
}

interface ExcelSheet {
  name: string;
  columnWidths: number[];
  rows: ExcelCell[][];
}

export interface ExcelExportResult {
  filename: string;
  contentType: string;
  xml: string;
}

export interface ReportMonthOptionDto {
  month: string; // YYYY-MM
  label: string;
  start_date: string;
  end_date: string;
  worked_days_count: number;
}

export interface ReportWeekOptionDto {
  week_key: string; // YYYY-MM-DD (Lunes)
  label: string;
  start_date: string;
  end_date: string;
  worked_days_count: number;
}

export interface AvailableReportPeriodsDto {
  months: ReportMonthOptionDto[];
  weeks: ReportWeekOptionDto[];
}

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

const MONTH_SHORT_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
] as const;

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatHhMmTo12h(hhMm: string | null | undefined): string {
  if (!hhMm || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(hhMm.trim())) {
    return '—';
  }
  const [hStr, mStr] = hhMm.trim().split(':');
  const hour24 = Number(hStr);
  const suffix = hour24 >= 12 ? 'p. m.' : 'a. m.';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${mStr} ${suffix}`;
}

function formatBogotaTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(parsed);
}

function formatBogotaDateTimeNow(): string {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(new Date());
}

function formatBogotaDateFromIso(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso.slice(0, 10);
  const bogota = new Date(ms - 5 * 60 * 60 * 1000);
  return bogota.toISOString().slice(0, 10);
}

function formatMethodWithChannel(
  method: string,
  channel?: string | null
): string {
  const grp = mapMethodToUnifiedGroup(method);
  if (grp === 'EFECTIVO') return 'Efectivo';
  if (grp === 'TARJETA') return 'Tarjeta';
  const effectiveChannel =
    channel && channel.trim().length > 0
      ? channel.trim()
      : method === 'NEQUI'
        ? 'Nequi'
        : method === 'TRANSFERENCIA'
          ? 'Transferencia'
          : method === 'DAVIPLATA'
            ? 'Daviplata'
            : null;
  return effectiveChannel
    ? `Pago Digital (${effectiveChannel})`
    : 'Pago Digital';
}

function formatTicketCode(
  ticketNumber: number | null | undefined,
  sessionId: number,
  status: TableSessionRow['status']
): string {
  if (status !== 'PAID') {
    return '—';
  }
  if (typeof ticketNumber === 'number' && ticketNumber > 0) {
    return String(ticketNumber).padStart(4, '0');
  }
  return `#${sessionId}`;
}

function formatTicketAndSessionRef(
  ticketNumber: number | null | undefined,
  sessionId: number
): string {
  if (typeof ticketNumber === 'number' && ticketNumber > 0) {
    return `Ticket ${String(ticketNumber).padStart(4, '0')} · Sesión #${sessionId}`;
  }
  return `Sesión #${sessionId}`;
}

function formatSessionStatusLabel(status: TableSessionRow['status']): string {
  if (status === 'PAID') return 'PAGADA';
  if (status === 'CANCELLED') return 'ANULADA';
  return 'ABIERTA';
}

function pushRow(rows: ExcelCell[][], row: ExcelCell[]): number {
  rows.push(row);
  return rows.length;
}

function appendClosingAuditBlock(
  rows: ExcelCell[][],
  generatedAtText: string,
  shiftsStatusSummary: string
): void {
  pushRow(rows, []);
  pushRow(rows, []);
  pushRow(rows, [
    {
      value: 'CIERRE Y VALIDACIÓN DE AUDITORÍA — BUONA PIZZA',
      styleId: 'SectionHeader',
    },
    { value: '', styleId: 'SectionHeader' },
  ]);
  pushRow(rows, [
    { value: 'Fecha y hora de generación' },
    { value: generatedAtText },
  ]);
  pushRow(rows, [
    { value: 'Estado de jornadas del periodo' },
    { value: shiftsStatusSummary, styleId: 'BoldText' },
  ]);
  pushRow(rows, [
    { value: 'Responsable / Firma Caja' },
    { value: '________________________________________' },
  ]);
  pushRow(rows, [
    { value: 'Revisión / Firma Gerencia' },
    { value: '________________________________________' },
  ]);
  pushRow(rows, [
    { value: 'Observaciones de auditoría' },
    { value: '________________________________________' },
  ]);
}

function buildSpreadsheetXml(sheets: ExcelSheet[]): string {
  const worksheetBlocks = sheets
    .map((sheet) => {
      const safeName = escapeXml(sheet.name.slice(0, 31));
      const columnsXml = sheet.columnWidths
        .map((width) => `<Column ss:AutoFitWidth="0" ss:Width="${width}"/>`)
        .join('');
      const rowsXml = sheet.rows
        .map((row) => {
          const cellsXml = row
            .map((cell) => {
              const cellType =
                cell.type ?? (typeof cell.value === 'number' ? 'Number' : 'String');
              const styleAttr = cell.styleId ? ` ss:StyleID="${cell.styleId}"` : '';
              const formulaAttr = cell.formula
                ? ` ss:Formula="${escapeXml(cell.formula)}"`
                : '';
              const dataValue =
                cellType === 'Number'
                  ? String(cell.value)
                  : escapeXml(String(cell.value));
              return `<Cell${styleAttr}${formulaAttr}><Data ss:Type="${cellType}">${dataValue}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cellsXml}</Row>`;
        })
        .join('');

      return `<Worksheet ss:Name="${safeName}"><Table>${columnsXml}${rowsXml}</Table></Worksheet>`;
    })
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Styles>',
    '<Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Calibri" ss:Size="11" ss:Color="#111827"/></Style>',
    '<Style ss:ID="Title"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1" ss:Color="#C83E2B"/></Style>',
    '<Style ss:ID="SubTitle"><Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1" ss:Color="#6B7280"/></Style>',
    '<Style ss:ID="SectionHeader"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111827"/><Interior ss:Color="#E5E7EB" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="Header"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#111827" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="Currency"><NumberFormat ss:Format="&quot;$ &quot;#,##0"/></Style>',
    '<Style ss:ID="Decimal"><NumberFormat ss:Format="0.00"/></Style>',
    '<Style ss:ID="TotalDecimal"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111827"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/><NumberFormat ss:Format="0.00"/></Style>',
    '<Style ss:ID="TotalLabel"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111827"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="TotalCurrency"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111827"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/><NumberFormat ss:Format="&quot;$ &quot;#,##0"/></Style>',
    '<Style ss:ID="VarianceAlert"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#B91C1C"/><Interior ss:Color="#FEF2F2" ss:Pattern="Solid"/><NumberFormat ss:Format="&quot;$ &quot;#,##0"/></Style>',
    '<Style ss:ID="BoldText"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111827"/></Style>',
    '<Style ss:ID="Normal"><Font ss:FontName="Calibri" ss:Size="11" ss:Color="#111827"/></Style>',
    '</Styles>',
    worksheetBlocks,
    '</Workbook>',
  ].join('');
}

function getMondayAndSundayForDate(dateStr: string): {
  monday: string;
  sunday: string;
} {
  const [y, m, d] = dateStr.split('-').map(Number);
  const base = new Date(Date.UTC(y!, m! - 1, d!));
  const weekday = (base.getUTCDay() + 6) % 7; // Lunes = 0 .. Domingo = 6
  const start = new Date(base.getTime() - weekday * 86_400_000);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  return {
    monday: start.toISOString().slice(0, 10),
    sunday: end.toISOString().slice(0, 10),
  };
}

function formatShortEsDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const mLabel = MONTH_SHORT_ES[(m ?? 1) - 1] ?? '';
  return `${d} ${mLabel} ${y}`;
}

export async function listAvailableReportPeriods(
  db: DbExecutor
): Promise<AvailableReportPeriodsDto> {
  const distinctDates = new Set<string>();

  const shiftDates = await db.all<{ business_date: string }>(
    `SELECT DISTINCT business_date FROM cashier_shifts WHERE business_date IS NOT NULL`
  );
  for (const r of shiftDates) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(r.business_date)) {
      distinctDates.add(r.business_date);
    }
  }

  const orphanPaidSessions = await db.all<{ closed_at: string }>(
    `SELECT closed_at FROM table_sessions WHERE status = 'PAID' AND shift_id IS NULL AND closed_at IS NOT NULL`
  );
  for (const r of orphanPaidSessions) {
    distinctDates.add(formatBogotaDateFromIso(r.closed_at));
  }

  const workedDatesSet = new Set<string>(distinctDates);
  const todayBogota = getBogotaDateString();

  // Garantizar que el mes y semana actual siempre estén disponibles en los selectores
  const allCandidateDates = new Set<string>(distinctDates);
  allCandidateDates.add(todayBogota);

  const monthsMap = new Map<string, Set<string>>();
  const weeksMap = new Map<
    string,
    { monday: string; sunday: string; workedDays: Set<string> }
  >();

  for (const dateStr of allCandidateDates) {
    const monthKey = dateStr.slice(0, 7);
    if (!monthsMap.has(monthKey)) {
      monthsMap.set(monthKey, new Set<string>());
    }
    if (workedDatesSet.has(dateStr)) {
      monthsMap.get(monthKey)!.add(dateStr);
    }

    const { monday, sunday } = getMondayAndSundayForDate(dateStr);
    if (!weeksMap.has(monday)) {
      weeksMap.set(monday, { monday, sunday, workedDays: new Set<string>() });
    }
    if (workedDatesSet.has(dateStr)) {
      weeksMap.get(monday)!.workedDays.add(dateStr);
    }
  }

  const months: ReportMonthOptionDto[] = Array.from(monthsMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([monthKey, workedSet]) => {
      const [yStr, mStr] = monthKey.split('-');
      const year = Number(yStr);
      const month = Number(mStr);
      const first = new Date(Date.UTC(year, month - 1, 1))
        .toISOString()
        .slice(0, 10);
      const last = new Date(Date.UTC(year, month, 0))
        .toISOString()
        .slice(0, 10);
      const monthName = MONTH_NAMES_ES[month - 1] ?? monthKey;
      return {
        month: monthKey,
        label: `${monthName} ${year} (${workedSet.size} día${workedSet.size === 1 ? '' : 's'})`,
        start_date: first,
        end_date: last,
        worked_days_count: workedSet.size,
      };
    });

  const weeks: ReportWeekOptionDto[] = Array.from(weeksMap.values())
    .sort((a, b) => b.monday.localeCompare(a.monday))
    .map((w) => ({
      week_key: w.monday,
      label: `${formatShortEsDate(w.monday)} – ${formatShortEsDate(w.sunday)} (${w.workedDays.size} día${w.workedDays.size === 1 ? '' : 's'})`,
      start_date: w.monday,
      end_date: w.sunday,
      worked_days_count: w.workedDays.size,
    }));

  return { months, weeks };
}

function resolvePeriodDateRange(options: {
  period: ExportPeriod;
  date?: string | undefined;
  month?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}): { startDate: string; endDate: string; label: string } {
  if (options.period === 'MONTH' && options.month && options.month.trim().length > 0) {
    const cleanMonth = options.month.trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanMonth)) {
      throw new AppError(
        400,
        'INVALID_MONTH_FORMAT',
        'El parámetro month debe tener formato YYYY-MM.'
      );
    }
    const [yStr, mStr] = cleanMonth.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const first = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { startDate: first, endDate: last, label: cleanMonth };
  }

  if (
    options.period === 'WEEK' &&
    options.startDate &&
    options.endDate &&
    options.startDate.trim().length > 0 &&
    options.endDate.trim().length > 0
  ) {
    const sBounds = resolveBogotaDayBounds(options.startDate.trim());
    const eBounds = resolveBogotaDayBounds(options.endDate.trim());
    if (sBounds.targetDate > eBounds.targetDate) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'La fecha inicial no puede ser mayor a la fecha final.'
      );
    }
    return {
      startDate: sBounds.targetDate,
      endDate: eBounds.targetDate,
      label: `${sBounds.targetDate}_a_${eBounds.targetDate}`,
    };
  }

  const { targetDate } = resolveBogotaDayBounds(options.date);
  if (options.period === 'DAY') {
    return { startDate: targetDate, endDate: targetDate, label: targetDate };
  }

  if (options.period === 'WEEK') {
    const { monday, sunday } = getMondayAndSundayForDate(targetDate);
    return { startDate: monday, endDate: sunday, label: `${monday}_a_${sunday}` };
  }

  const [yearStr, monthStr] = targetDate.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const first = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { startDate: first, endDate: last, label: `${yearStr}-${monthStr}` };
}

interface CancellationExportRow extends ItemCancellationRow {
  table_number: number;
  ticket_number: number | null;
  session_status: TableSessionRow['status'];
}

async function buildDayExport(
  db: DbExecutor,
  dateQuery?: string,
  shiftId?: number
): Promise<ExcelExportResult> {
  const report = await getDailySalesReport(db, dateQuery, shiftId);
  const expensesList = await listCashExpenses(
    db,
    report.shift ? { shiftId: report.shift.id } : { date: report.date }
  );
  const payoutsList = await listWorkerPayouts(
    db,
    report.shift ? { shiftId: report.shift.id } : { date: report.date }
  );

  let shiftSessions: TableSessionRow[];
  let cancellationRows: CancellationExportRow[];

  if (report.shift) {
    shiftSessions = await db.all<TableSessionRow>(
      `SELECT id, table_number, status, has_cross_station, opened_at, closed_at,
              total_cop, service_tip_cop, shift_id, ticket_number
       FROM table_sessions
       WHERE shift_id = ?
         AND status IN ('PAID', 'CANCELLED')
       ORDER BY COALESCE(closed_at, opened_at) ASC, id ASC`,
      [report.shift.id]
    );

    cancellationRows = await db.all<CancellationExportRow>(
      `SELECT ic.id, ic.session_id, ic.order_item_id, ic.product_name_snapshot,
              ic.quantity, ic.unit_price_cop, ic.subtotal_cop, ic.reason, ic.created_at,
              ts.table_number, ts.ticket_number, ts.status AS session_status
       FROM item_cancellations ic
       INNER JOIN table_sessions ts ON ts.id = ic.session_id
       WHERE ts.shift_id = ?
       ORDER BY ic.created_at ASC, ic.id ASC`,
      [report.shift.id]
    );
  } else {
    const bounds = resolveBogotaDayBounds(report.date);
    shiftSessions = await db.all<TableSessionRow>(
      `SELECT ts.id, ts.table_number, ts.status, ts.has_cross_station, ts.opened_at,
              ts.closed_at, ts.total_cop, ts.service_tip_cop, ts.shift_id, ts.ticket_number
       FROM table_sessions ts
       LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
       WHERE ts.status IN ('PAID', 'CANCELLED')
         AND (
           cs.business_date = ?
           OR (ts.shift_id IS NULL AND ts.closed_at >= ? AND ts.closed_at < ?)
         )
       ORDER BY COALESCE(ts.closed_at, ts.opened_at) ASC, ts.id ASC`,
      [report.date, bounds.startUtcIso, bounds.endUtcIso]
    );

    cancellationRows = await db.all<CancellationExportRow>(
      `SELECT ic.id, ic.session_id, ic.order_item_id, ic.product_name_snapshot,
              ic.quantity, ic.unit_price_cop, ic.subtotal_cop, ic.reason, ic.created_at,
              ts.table_number, ts.ticket_number, ts.status AS session_status
       FROM item_cancellations ic
       INNER JOIN table_sessions ts ON ts.id = ic.session_id
       LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
       WHERE cs.business_date = ?
          OR (ts.shift_id IS NULL AND ic.created_at >= ? AND ic.created_at < ?)
       ORDER BY ic.created_at ASC, ic.id ASC`,
      [report.date, bounds.startUtcIso, bounds.endUtcIso]
    );
  }

  const generatedAtText = formatBogotaDateTimeNow();

  // =========================================================================
  // HOJA 1: Resumen Turno
  // =========================================================================
  const summaryRows: ExcelCell[][] = [];
  const shiftObj = report.shift;
  const shiftStatusText = shiftObj
    ? shiftObj.status === 'OPEN'
      ? 'ABIERTA (EN CURSO)'
      : 'CERRADA'
    : 'CONSOLIDADO POR FECHA';

  const openingConfirmationText = shiftObj
    ? shiftObj.opening_base_confirmed
      ? shiftObj.opening_variance_cop === 0
        ? 'Confirmada completa (sin diferencia)'
        : 'Confirmada con diferencia registrada'
      : shiftObj.inherited_opening_base_cop > 0
        ? 'Pendiente de confirmación'
        : 'Apertura inicial'
    : 'N/A';

  pushRow(summaryRows, [{ value: 'BUONA PIZZA · NIT 66852083-7', styleId: 'Title' }]);
  pushRow(summaryRows, [
    {
      value: shiftObj
        ? `Arqueo Diario · Jornada #${shiftObj.id} (${report.date})`
        : `Arqueo Diario · Fecha ${report.date}`,
      styleId: 'SubTitle',
    },
  ]);
  pushRow(summaryRows, []);

  pushRow(summaryRows, [
    { value: 'Concepto', styleId: 'Header' },
    { value: 'Valor / Detalle', styleId: 'Header' },
  ]);

  pushRow(summaryRows, [
    { value: 'Estado del turno' },
    { value: shiftStatusText, styleId: 'BoldText' },
  ]);
  pushRow(summaryRows, [
    { value: 'Fecha operativa' },
    { value: report.date },
  ]);
  pushRow(summaryRows, [
    { value: 'Hora de apertura (12 h)' },
    { value: shiftObj ? formatBogotaTime(shiftObj.opened_at) : '—' },
  ]);
  pushRow(summaryRows, [
    { value: 'Hora de cierre (12 h)' },
    { value: shiftObj?.closed_at ? formatBogotaTime(shiftObj.closed_at) : 'En curso' },
  ]);
  if (shiftObj?.closing_notes) {
    pushRow(summaryRows, [
      { value: 'Observaciones de cierre' },
      { value: shiftObj.closing_notes },
    ]);
  }
  pushRow(summaryRows, []);

  pushRow(summaryRows, [
    { value: '1. RELEVO Y APERTURA DE BASE', styleId: 'SectionHeader' },
    { value: '', styleId: 'SectionHeader' },
  ]);
  const inheritedBaseRow = pushRow(summaryRows, [
    { value: 'Base heredada esperada (turno anterior)' },
    { value: report.inherited_opening_base_cop, styleId: 'Currency' },
  ]);
  pushRow(summaryRows, [
    { value: 'Confirmación de apertura' },
    { value: openingConfirmationText },
  ]);
  const openingBillsRow = pushRow(summaryRows, [
    { value: 'Base inicial declarada (billetes)' },
    { value: report.opening_bills_cop, styleId: 'Currency' },
  ]);
  const openingCoinsRow = pushRow(summaryRows, [
    { value: 'Base inicial declarada (monedas)' },
    { value: report.opening_coins_cop, styleId: 'Currency' },
  ]);
  const totalOpeningBaseRow = pushRow(summaryRows, [
    { value: 'Total base inicial', styleId: 'TotalLabel' },
    {
      value: report.opening_base_cop,
      type: 'Number',
      formula: `=SUM(R${openingBillsRow}C2:R${openingCoinsRow}C2)`,
      styleId: 'TotalCurrency',
    },
  ]);
  const computedOpeningVariance =
    report.opening_base_cop - report.inherited_opening_base_cop;
  pushRow(summaryRows, [
    { value: 'Diferencia de apertura (Inicial − Heredada)' },
    {
      value: computedOpeningVariance,
      type: 'Number',
      formula: `=R${totalOpeningBaseRow}C2-R${inheritedBaseRow}C2`,
      styleId: computedOpeningVariance !== 0 ? 'VarianceAlert' : 'Currency',
    },
  ]);
  pushRow(summaryRows, [
    { value: 'Nota de apertura / diferencia' },
    { value: report.opening_variance_note ?? '—' },
  ]);
  pushRow(summaryRows, []);

  // Ventas agrupadas: EFECTIVO, PAGO_DIGITAL (Nequi / Llave / Transferencia) y TARJETA
  pushRow(summaryRows, [
    { value: '2. VENTAS POR MÉTODO DE PAGO', styleId: 'SectionHeader' },
    { value: '', styleId: 'SectionHeader' },
  ]);
  const cashSalesRow = pushRow(summaryRows, [
    { value: 'Ventas Efectivo' },
    { value: report.grouped_by_method.EFECTIVO, styleId: 'Currency' },
  ]);
  pushRow(summaryRows, [
    { value: 'Ventas Pago Digital (Nequi / Llave / Transferencia)' },
    { value: report.grouped_by_method.PAGO_DIGITAL, styleId: 'Currency' },
  ]);
  const lastMethodRow = pushRow(summaryRows, [
    { value: 'Ventas Tarjeta' },
    { value: report.grouped_by_method.TARJETA, styleId: 'Currency' },
  ]);
  pushRow(summaryRows, [
    { value: 'TOTAL RECAUDADO', styleId: 'TotalLabel' },
    {
      value: report.total_collected_cop,
      type: 'Number',
      formula: `=SUM(R${cashSalesRow}C2:R${lastMethodRow}C2)`,
      styleId: 'TotalCurrency',
    },
  ]);
  pushRow(summaryRows, [
    { value: 'Servicio voluntario / Propinas incluidas' },
    { value: report.total_service_tips_cop, styleId: 'Currency' },
  ]);
  const tipDistText = report.tip_distribution
    ? [
        `Repartidas: $${report.tip_distribution.distributed_total_cop.toLocaleString('es-CO')}`,
        report.tip_distribution.remainder_cop > 0
          ? `último corte: $${report.tip_distribution.share_per_worker_cop.toLocaleString('es-CO')} × ${report.tip_distribution.workers_count} + residuo $${report.tip_distribution.remainder_cop.toLocaleString('es-CO')}`
          : `último corte: $${report.tip_distribution.share_per_worker_cop.toLocaleString('es-CO')} × ${report.tip_distribution.workers_count} trabajadores`,
        ...(report.tip_distribution.pending_tips_cop > 0
          ? [`Pendiente de reaplicar: $${report.tip_distribution.pending_tips_cop.toLocaleString('es-CO')}`]
          : []),
      ].join(' · ')
    : report.total_service_tips_cop > 0
      ? 'Pendiente de repartir'
      : 'N/A';
  pushRow(summaryRows, [
    { value: 'Estado reparto de propinas' },
    { value: tipDistText },
  ]);
  pushRow(summaryRows, []);

  pushRow(summaryRows, [
    { value: '3. SALIDAS Y CUADRE DE EFECTIVO EN CAJÓN', styleId: 'SectionHeader' },
    { value: '', styleId: 'SectionHeader' },
  ]);
  pushRow(summaryRows, [
    { value: 'Gastos hormiga (total)' },
    { value: report.total_expenses_cop, styleId: 'Currency' },
  ]);
  const cashExpensesRow = pushRow(summaryRows, [
    { value: 'Gastos hormiga en efectivo' },
    { value: report.cash_expenses_cop, styleId: 'Currency' },
  ]);
  const workerBasePayoutsRow = pushRow(summaryRows, [
    { value: 'Pagos a trabajadores (pago base)' },
    { value: report.total_worker_base_payouts_cop, styleId: 'Currency' },
  ]);
  const workerTipPayoutsRow = pushRow(summaryRows, [
    { value: 'Pagos a trabajadores (propinas asignadas)' },
    { value: report.total_worker_tip_payouts_cop, styleId: 'Currency' },
  ]);
  pushRow(summaryRows, [
    { value: 'Pagos a trabajadores (total pagado = base + propinas)', styleId: 'BoldText' },
    {
      value: report.total_worker_payouts_cop,
      type: 'Number',
      formula: `=SUM(R${workerBasePayoutsRow}C2:R${workerTipPayoutsRow}C2)`,
      styleId: 'Currency',
    },
  ]);
  const cashPayoutsRow = pushRow(summaryRows, [
    { value: 'Pagos a trabajadores en efectivo' },
    { value: report.cash_worker_payouts_cop, styleId: 'Currency' },
  ]);
  const externalCashRow = pushRow(summaryRows, [
    { value: 'Reposición / menuda externa' },
    { value: report.external_cash_replenishment_cop, styleId: 'Currency' },
  ]);
  const expectedCashRow = pushRow(summaryRows, [
    { value: 'EFECTIVO ESPERADO EN CAJÓN', styleId: 'TotalLabel' },
    {
      value: report.expected_cash_in_drawer_cop,
      type: 'Number',
      formula: `=R${totalOpeningBaseRow}C2+R${cashSalesRow}C2-R${cashExpensesRow}C2-R${cashPayoutsRow}C2+R${externalCashRow}C2`,
      styleId: 'TotalCurrency',
    },
  ]);
  pushRow(summaryRows, []);

  pushRow(summaryRows, [
    { value: '4. CIERRE Y BASE PARA SIGUIENTE TURNO', styleId: 'SectionHeader' },
    { value: '', styleId: 'SectionHeader' },
  ]);
  const hasCountedCash = typeof report.counted_cash_cop === 'number';
  const countedCashRow = pushRow(
    summaryRows,
    hasCountedCash
      ? [
          { value: 'Efectivo físico contado al cierre' },
          { value: report.counted_cash_cop as number, styleId: 'Currency' },
        ]
      : [
          { value: 'Efectivo físico contado al cierre' },
          { value: 'Pendiente (turno abierto)' },
        ]
  );

  const cachedClosingVariance = hasCountedCash
    ? (report.closing_variance_cop ??
      (report.counted_cash_cop as number) - report.expected_cash_in_drawer_cop)
    : 0;
  pushRow(summaryRows, [
    { value: 'Diferencia de cierre (Contado − Esperado)', styleId: 'TotalLabel' },
    {
      value: cachedClosingVariance,
      type: 'Number',
      formula: `=IF(ISNUMBER(R${countedCashRow}C2),R${countedCashRow}C2-R${expectedCashRow}C2,0)`,
      styleId: cachedClosingVariance !== 0 ? 'VarianceAlert' : 'TotalCurrency',
    },
  ]);

  const closingBillsRow = pushRow(summaryRows, [
    { value: 'Base dejada al cierre (billetes)' },
    { value: report.closing_base_bills_cop, styleId: 'Currency' },
  ]);
  const closingCoinsRow = pushRow(summaryRows, [
    { value: 'Base dejada al cierre (monedas)' },
    { value: report.closing_base_coins_cop, styleId: 'Currency' },
  ]);
  const totalClosingBaseRow = pushRow(summaryRows, [
    { value: 'Total base dejada al cierre', styleId: 'TotalLabel' },
    {
      value: report.closing_base_cop,
      type: 'Number',
      formula: `=SUM(R${closingBillsRow}C2:R${closingCoinsRow}C2)`,
      styleId: 'TotalCurrency',
    },
  ]);

  const cachedNetCashWithdrawn = hasCountedCash
    ? Math.max(0, (report.counted_cash_cop as number) - report.closing_base_cop)
    : 0;
  pushRow(summaryRows, [
    { value: 'Efectivo neto retirado / entregado' },
    {
      value: cachedNetCashWithdrawn,
      type: 'Number',
      formula: `=IF(ISNUMBER(R${countedCashRow}C2),MAX(0,R${countedCashRow}C2-R${totalClosingBaseRow}C2),0)`,
      styleId: 'Currency',
    },
  ]);

  pushRow(summaryRows, []);
  pushRow(summaryRows, [
    { value: 'Cuentas cobradas en la jornada' },
    { value: report.attended_sessions_count, type: 'Number' },
  ]);
  pushRow(summaryRows, [
    { value: 'Unidades anuladas en la jornada' },
    {
      value: cancellationRows.reduce((acc, c) => acc + c.quantity, 0),
      type: 'Number',
    },
  ]);

  appendClosingAuditBlock(
    summaryRows,
    generatedAtText,
    shiftObj
      ? `Jornada #${shiftObj.id} · ${shiftStatusText}`
      : `Consolidado fecha ${report.date}`
  );

  // =========================================================================
  // HOJA 2: Detalle Ventas
  // =========================================================================
  const salesRows: ExcelCell[][] = [];
  pushRow(salesRows, [{ value: 'Detalle de Ventas del Turno', styleId: 'Title' }]);
  pushRow(salesRows, []);
  pushRow(salesRows, [
    { value: 'Ticket', styleId: 'Header' },
    { value: 'Mesa', styleId: 'Header' },
    { value: 'Estado', styleId: 'Header' },
    { value: 'Apertura (12 h)', styleId: 'Header' },
    { value: 'Cierre (12 h)', styleId: 'Header' },
    { value: 'Detalle Ítems', styleId: 'Header' },
    { value: 'Subtotal', styleId: 'Header' },
    { value: 'Propina', styleId: 'Header' },
    { value: 'Total', styleId: 'Header' },
    { value: 'Método de Pago', styleId: 'Header' },
  ]);

  let totalSalesConsumo = 0;
  let totalSalesTips = 0;
  let totalSalesGrand = 0;
  let firstSaleRow = 0;
  let lastSaleRow = 0;

  for (const session of shiftSessions) {
    const allItems = await db.all<OrderItemRow>(
      `SELECT id, batch_id, session_id, product_id, product_name_snapshot, quantity,
              unit_price_cop, subtotal_cop, notes, station, prep_status, updated_at, cancelled_at, cancel_reason
       FROM order_items
       WHERE session_id = ?
       ORDER BY id ASC`,
      [session.id]
    );
    const visibleItems =
      session.status === 'CANCELLED'
        ? allItems
        : allItems.filter((i) => i.prep_status !== 'CANCELLED');
    const payments = await db.all<PaymentRow>(
      `SELECT id, session_id, idempotency_key, request_key, method,
              amount_cop, cash_received_cop, change_cop, payer_label, payment_channel, created_at
       FROM payments
       WHERE session_id = ?
       ORDER BY id ASC`,
      [session.id]
    );
    const itemsText = visibleItems
      .map((i) => `${i.quantity}x ${i.product_name_snapshot}`)
      .join(' | ');
    const paymentsText =
      session.status === 'CANCELLED'
        ? 'ANULADA'
        : payments
            .map(
              (p) =>
                `${formatMethodWithChannel(p.method, p.payment_channel)}: $${p.amount_cop.toLocaleString('es-CO')}`
            )
            .join(' + ');

    const tipCop = session.status === 'PAID' ? (session.service_tip_cop ?? 0) : 0;
    const grandCop = session.status === 'PAID' ? session.total_cop : 0;
    const consumoCop = Math.max(0, grandCop - tipCop);

    totalSalesConsumo += consumoCop;
    totalSalesTips += tipCop;
    totalSalesGrand += grandCop;

    const rIdx = pushRow(salesRows, [
      { value: formatTicketCode(session.ticket_number, session.id, session.status) },
      { value: formatTableLabel(session.table_number) },
      { value: formatSessionStatusLabel(session.status) },
      { value: formatBogotaTime(session.opened_at) },
      { value: formatBogotaTime(session.closed_at) },
      { value: itemsText },
      { value: consumoCop, styleId: 'Currency' },
      { value: tipCop, styleId: 'Currency' },
      {
        value: grandCop,
        type: 'Number',
        formula: '=RC[-2]+RC[-1]',
        styleId: 'Currency',
      },
      { value: paymentsText },
    ]);
    if (firstSaleRow === 0) firstSaleRow = rIdx;
    lastSaleRow = rIdx;
  }

  const paidCount = shiftSessions.filter((s) => s.status === 'PAID').length;
  pushRow(salesRows, [
    { value: 'TOTALES', styleId: 'TotalLabel' },
    { value: `${paidCount} pagada(s)`, styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totalSalesConsumo,
      type: 'Number',
      ...(firstSaleRow > 0
        ? { formula: `=SUM(R${firstSaleRow}C:R${lastSaleRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totalSalesTips,
      type: 'Number',
      ...(firstSaleRow > 0
        ? { formula: `=SUM(R${firstSaleRow}C:R${lastSaleRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totalSalesGrand,
      type: 'Number',
      ...(firstSaleRow > 0
        ? { formula: `=SUM(R${firstSaleRow}C:R${lastSaleRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    { value: '', styleId: 'TotalLabel' },
  ]);

  // =========================================================================
  // HOJA 3: Anulaciones (con # Ticket / ID Sesión junto a la mesa + fórmula SUM)
  // =========================================================================
  const cancellationsSheetRows: ExcelCell[][] = [];
  pushRow(cancellationsSheetRows, [
    { value: 'Auditoría de Anulaciones del Turno', styleId: 'Title' },
  ]);
  pushRow(cancellationsSheetRows, []);
  pushRow(cancellationsSheetRows, [
    { value: 'Hora (12 h)', styleId: 'Header' },
    { value: 'Mesa', styleId: 'Header' },
    { value: '# Ticket / Sesión', styleId: 'Header' },
    { value: 'Estado Cuenta', styleId: 'Header' },
    { value: 'Producto', styleId: 'Header' },
    { value: 'Unidades', styleId: 'Header' },
    { value: 'Precio Unitario', styleId: 'Header' },
    { value: 'Monto Anulado', styleId: 'Header' },
    { value: 'Motivo', styleId: 'Header' },
  ]);

  let totalCancelledUnits = 0;
  let totalCancelledCop = 0;
  let firstCancelRow = 0;
  let lastCancelRow = 0;

  for (const c of cancellationRows) {
    totalCancelledUnits += c.quantity;
    totalCancelledCop += c.subtotal_cop;
    const rIdx = pushRow(cancellationsSheetRows, [
      { value: formatBogotaTime(c.created_at) },
      { value: formatTableLabel(c.table_number) },
      { value: formatTicketAndSessionRef(c.ticket_number, c.session_id) },
      { value: formatSessionStatusLabel(c.session_status) },
      { value: c.product_name_snapshot },
      { value: c.quantity, type: 'Number' },
      { value: c.unit_price_cop, styleId: 'Currency' },
      { value: c.subtotal_cop, styleId: 'Currency' },
      { value: c.reason },
    ]);
    if (firstCancelRow === 0) firstCancelRow = rIdx;
    lastCancelRow = rIdx;
  }

  pushRow(cancellationsSheetRows, [
    { value: 'TOTAL ANULACIONES', styleId: 'TotalLabel' },
    { value: `${cancellationRows.length} registro(s)`, styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totalCancelledUnits,
      type: 'Number',
      ...(firstCancelRow > 0
        ? { formula: `=SUM(R${firstCancelRow}C:R${lastCancelRow}C)` }
        : {}),
      styleId: 'TotalLabel',
    },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totalCancelledCop,
      type: 'Number',
      ...(firstCancelRow > 0
        ? { formula: `=SUM(R${firstCancelRow}C:R${lastCancelRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    { value: '', styleId: 'TotalLabel' },
  ]);

  // =========================================================================
  // HOJA 4: Gastos y Personal (Pago Base + Propina Asignada = Total Pagado)
  // =========================================================================
  const outflowsRows: ExcelCell[][] = [];
  pushRow(outflowsRows, [
    { value: 'Pagos a Trabajadores y Gastos del Turno', styleId: 'Title' },
  ]);
  pushRow(outflowsRows, []);
  pushRow(outflowsRows, [
    { value: 'Tipo', styleId: 'Header' },
    { value: 'Registro (12 h)', styleId: 'Header' },
    { value: 'Trabajador / Concepto', styleId: 'Header' },
    { value: 'Rol / Categoría', styleId: 'Header' },
    { value: 'Hora Ingreso', styleId: 'Header' },
    { value: 'Hora Salida', styleId: 'Header' },
    { value: 'Horas', styleId: 'Header' },
    { value: 'Tarifa/Hora', styleId: 'Header' },
    { value: 'Método de Pago', styleId: 'Header' },
    { value: 'Pago Base (COP)', styleId: 'Header' },
    { value: 'Propina Asignada (COP)', styleId: 'Header' },
    { value: 'Total Pagado (COP)', styleId: 'Header' },
    { value: 'Observaciones', styleId: 'Header' },
  ]);

  let firstOutflowRow = 0;
  let lastOutflowRow = 0;
  let totalWorkedHoursDay = 0;
  let totalBasePayoutsDay = 0;
  let totalTipPayoutsDay = 0;

  for (const payout of payoutsList.payouts) {
    if (typeof payout.worked_hours === 'number') {
      totalWorkedHoursDay += payout.worked_hours;
    }
    const tipCop = payout.tip_amount_cop ?? 0;
    const baseCop = Math.max(0, payout.amount_cop - tipCop);
    totalBasePayoutsDay += baseCop;
    totalTipPayoutsDay += tipCop;

    const rIdx = pushRow(outflowsRows, [
      { value: 'Pago trabajador' },
      { value: formatBogotaTime(payout.created_at) },
      { value: payout.worker_name },
      { value: payout.role_label ?? 'Personal' },
      { value: formatHhMmTo12h(payout.entry_time) },
      { value: formatHhMmTo12h(payout.exit_time) },
      typeof payout.worked_hours === 'number'
        ? { value: payout.worked_hours, type: 'Number', styleId: 'Decimal' }
        : { value: '—' },
      typeof payout.hourly_rate_cop === 'number' && payout.hourly_rate_cop > 0
        ? { value: payout.hourly_rate_cop, type: 'Number', styleId: 'Currency' }
        : { value: '—' },
      { value: formatMethodWithChannel(payout.source_method, payout.payment_channel) },
      { value: baseCop, type: 'Number', styleId: 'Currency' },
      { value: tipCop, type: 'Number', styleId: 'Currency' },
      {
        value: payout.amount_cop,
        type: 'Number',
        formula: '=RC[-2]+RC[-1]',
        styleId: 'Currency',
      },
      { value: payout.notes ?? '' },
    ]);
    if (firstOutflowRow === 0) firstOutflowRow = rIdx;
    lastOutflowRow = rIdx;
  }

  for (const exp of expensesList.expenses) {
    const rIdx = pushRow(outflowsRows, [
      { value: 'Gasto hormiga' },
      { value: formatBogotaTime(exp.created_at) },
      { value: exp.description },
      { value: exp.category },
      { value: '—' },
      { value: '—' },
      { value: '—' },
      { value: '—' },
      { value: formatMethodWithChannel(exp.source_method, exp.payment_channel) },
      { value: '—' },
      { value: '—' },
      { value: exp.amount_cop, type: 'Number', styleId: 'Currency' },
      { value: '' },
    ]);
    if (firstOutflowRow === 0) firstOutflowRow = rIdx;
    lastOutflowRow = rIdx;
  }

  const totalOutflowsCop =
    payoutsList.total_payouts_cop + expensesList.total_expenses_cop;

  pushRow(outflowsRows, [
    { value: 'TOTAL SALIDAS', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: `${payoutsList.payouts.length} pagos · ${expensesList.expenses.length} gastos`,
      styleId: 'TotalLabel',
    },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: Math.round(totalWorkedHoursDay * 100) / 100,
      type: 'Number',
      ...(firstOutflowRow > 0
        ? { formula: `=SUM(R${firstOutflowRow}C:R${lastOutflowRow}C)` }
        : {}),
      styleId: 'TotalDecimal',
    },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totalBasePayoutsDay,
      type: 'Number',
      ...(firstOutflowRow > 0
        ? { formula: `=SUM(R${firstOutflowRow}C:R${lastOutflowRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totalTipPayoutsDay,
      type: 'Number',
      ...(firstOutflowRow > 0
        ? { formula: `=SUM(R${firstOutflowRow}C:R${lastOutflowRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totalOutflowsCop,
      type: 'Number',
      ...(firstOutflowRow > 0
        ? { formula: `=SUM(R${firstOutflowRow}C:R${lastOutflowRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    { value: '', styleId: 'TotalLabel' },
  ]);

  const dayAuditStatus = shiftObj
    ? `Jornada #${shiftObj.id} · ${shiftStatusText}`
    : `Consolidado fecha ${report.date}`;
  appendClosingAuditBlock(salesRows, generatedAtText, dayAuditStatus);
  appendClosingAuditBlock(cancellationsSheetRows, generatedAtText, dayAuditStatus);
  appendClosingAuditBlock(outflowsRows, generatedAtText, dayAuditStatus);

  const xml = buildSpreadsheetXml([
    { name: 'Resumen Turno', columnWidths: [280, 200], rows: summaryRows },
    {
      name: 'Detalle Ventas',
      columnWidths: [75, 95, 85, 90, 90, 260, 100, 90, 105, 190],
      rows: salesRows,
    },
    {
      name: 'Anulaciones',
      columnWidths: [85, 90, 145, 95, 205, 75, 100, 110, 220],
      rows: cancellationsSheetRows,
    },
    {
      name: 'Gastos y Personal',
      columnWidths: [110, 85, 175, 110, 85, 85, 65, 95, 135, 110, 125, 115, 175],
      rows: outflowsRows,
    },
  ]);

  return {
    filename: `buona-pizza-arqueo-dia-${report.date}.xls`,
    contentType: 'application/vnd.ms-excel; charset=utf-8',
    xml,
  };
}

interface DayAccumulator {
  date: string;
  shiftIds: Set<number>;
  hasOpenShift: boolean;
  hasCountedCash: boolean;
  inheritedOpeningBaseCop: number;
  openingBaseCop: number;
  externalCashReplenishmentCop: number;
  countedCashCop: number;
  sessionsCount: number;
  byGroup: Record<UnifiedPaymentGroup, number>;
  totalCollectedCop: number;
  totalTipsCop: number;
  cashExpensesCop: number;
  digitalExpensesCop: number;
  cashWorkerPayoutsCop: number;
  digitalWorkerPayoutsCop: number;
}

function getOrCreateDayAcc(map: Map<string, DayAccumulator>, date: string): DayAccumulator {
  let acc = map.get(date);
  if (!acc) {
    acc = {
      date,
      shiftIds: new Set<number>(),
      hasOpenShift: false,
      hasCountedCash: false,
      inheritedOpeningBaseCop: 0,
      openingBaseCop: 0,
      externalCashReplenishmentCop: 0,
      countedCashCop: 0,
      sessionsCount: 0,
      byGroup: {
        EFECTIVO: 0,
        PAGO_DIGITAL: 0,
        TARJETA: 0,
      },
      totalCollectedCop: 0,
      totalTipsCop: 0,
      cashExpensesCop: 0,
      digitalExpensesCop: 0,
      cashWorkerPayoutsCop: 0,
      digitalWorkerPayoutsCop: 0,
    };
    map.set(date, acc);
  }
  return acc;
}

async function buildRangeExport(
  db: DbExecutor,
  options: {
    period: 'WEEK' | 'MONTH';
    date?: string | undefined;
    month?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
  }
): Promise<ExcelExportResult> {
  const { startDate, endDate, label } = resolvePeriodDateRange(options);
  const startBounds = resolveBogotaDayBounds(startDate);
  const endBounds = resolveBogotaDayBounds(endDate);
  const generatedAtText = formatBogotaDateTimeNow();

  const dayMap = new Map<string, DayAccumulator>();

  // 0. Jornadas de caja del rango (bases heredadas, diferencias apertura y conteo cierre)
  const shiftRows = await db.all<CashierShiftRow>(
    `SELECT id, business_date, status, opened_at, closed_at, closing_notes,
            opening_bills_cop, opening_coins_cop, inherited_opening_base_cop,
            opening_base_confirmed, opening_variance_cop, opening_variance_note,
            closing_base_bills_cop, closing_base_coins_cop, closing_base_cop,
            counted_cash_cop, external_cash_replenishment_cop, closing_variance_cop
     FROM cashier_shifts
     WHERE business_date >= ? AND business_date <= ?
     ORDER BY business_date ASC, id ASC`,
    [startDate, endDate]
  );

  let closedShiftsInRange = 0;
  let openShiftsInRange = 0;

  for (const sh of shiftRows) {
    const acc = getOrCreateDayAcc(dayMap, sh.business_date);
    acc.shiftIds.add(sh.id);
    acc.inheritedOpeningBaseCop += sh.inherited_opening_base_cop ?? 0;
    acc.openingBaseCop += (sh.opening_bills_cop ?? 0) + (sh.opening_coins_cop ?? 0);
    acc.externalCashReplenishmentCop +=
      sh.external_cash_replenishment_cop ?? 0;
    if (sh.status === 'OPEN') {
      openShiftsInRange += 1;
      acc.hasOpenShift = true;
    } else {
      closedShiftsInRange += 1;
    }
    if (typeof sh.counted_cash_cop === 'number') {
      acc.hasCountedCash = true;
      acc.countedCashCop += sh.counted_cash_cop;
    }
  }

  // 1. Sesiones pagadas en el rango
  const paidSessions = await db.all<{
    id: number;
    shift_id: number | null;
    business_date: string | null;
    closed_at: string | null;
    service_tip_cop: number;
  }>(
    `SELECT ts.id, ts.shift_id, cs.business_date, ts.closed_at,
            COALESCE(ts.service_tip_cop, 0) AS service_tip_cop
     FROM table_sessions ts
     LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
     WHERE ts.status = 'PAID'
       AND (
         (cs.business_date >= ? AND cs.business_date <= ?)
         OR (ts.shift_id IS NULL AND ts.closed_at >= ? AND ts.closed_at < ?)
       )`,
    [startDate, endDate, startBounds.startUtcIso, endBounds.endUtcIso]
  );

  const sessionDateById = new Map<number, string>();
  for (const s of paidSessions) {
    const workDate =
      s.business_date ?? (s.closed_at ? formatBogotaDateFromIso(s.closed_at) : startDate);
    sessionDateById.set(s.id, workDate);
    const acc = getOrCreateDayAcc(dayMap, workDate);
    acc.sessionsCount += 1;
    acc.totalTipsCop += s.service_tip_cop;
    if (s.shift_id !== null) acc.shiftIds.add(s.shift_id);
  }

  // 2. Pagos de esas sesiones (agrupando NEQUI + TRANSFERENCIA + DAVIPLATA + PAGO_DIGITAL)
  if (paidSessions.length > 0) {
    const placeholders = paidSessions.map(() => '?').join(', ');
    const paymentRows = await db.all<{
      session_id: number;
      method: string;
      amount_cop: number;
    }>(
      `SELECT session_id, method, amount_cop
       FROM payments
       WHERE session_id IN (${placeholders})`,
      paidSessions.map((s) => s.id)
    );

    for (const p of paymentRows) {
      const workDate = sessionDateById.get(p.session_id);
      if (!workDate) continue;
      const acc = getOrCreateDayAcc(dayMap, workDate);
      const grp = mapMethodToUnifiedGroup(p.method);
      acc.byGroup[grp] += p.amount_cop;
      acc.totalCollectedCop += p.amount_cop;
    }
  }

  // 3. Gastos del rango
  const expenseRows = await db.all<CashExpenseRow & { business_date: string | null }>(
    `SELECT ce.id, ce.shift_id, ce.category, ce.description, ce.amount_cop,
            ce.source_method, ce.payment_channel, ce.created_at, cs.business_date
     FROM cash_expenses ce
     LEFT JOIN cashier_shifts cs ON cs.id = ce.shift_id
     WHERE (cs.business_date >= ? AND cs.business_date <= ?)
        OR (ce.shift_id IS NULL AND ce.created_at >= ? AND ce.created_at < ?)
     ORDER BY COALESCE(cs.business_date, substr(ce.created_at, 1, 10)) ASC, ce.created_at ASC`,
    [startDate, endDate, startBounds.startUtcIso, endBounds.endUtcIso]
  );

  for (const exp of expenseRows) {
    const workDate = exp.business_date ?? formatBogotaDateFromIso(exp.created_at);
    const acc = getOrCreateDayAcc(dayMap, workDate);
    if (exp.source_method === 'EFECTIVO') {
      acc.cashExpensesCop += exp.amount_cop;
    } else {
      acc.digitalExpensesCop += exp.amount_cop;
    }
    if (exp.shift_id !== null) acc.shiftIds.add(exp.shift_id);
  }

  // 4. Pagos a trabajadores del rango (incluye propinas asignadas para desglose base + propina)
  const payoutRows = await db.all<WorkerPayoutRow & { business_date: string | null }>(
    `SELECT wp.id, wp.shift_id, wp.worker_name, wp.role_label, wp.amount_cop,
            (wp.amount_cop - COALESCE(wp.tip_amount_cop, 0)) AS base_amount_cop,
            wp.source_method, wp.payment_channel, wp.entry_time, wp.exit_time,
            wp.worked_hours, wp.hourly_rate_cop, wp.notes,
            COALESCE(wp.tip_amount_cop, 0) AS tip_amount_cop,
            wp.tip_distribution_id, wp.created_at, cs.business_date
     FROM worker_payouts wp
     LEFT JOIN cashier_shifts cs ON cs.id = wp.shift_id
     WHERE (cs.business_date >= ? AND cs.business_date <= ?)
        OR (wp.shift_id IS NULL AND wp.created_at >= ? AND wp.created_at < ?)
     ORDER BY COALESCE(cs.business_date, substr(wp.created_at, 1, 10)) ASC, wp.created_at ASC`,
    [startDate, endDate, startBounds.startUtcIso, endBounds.endUtcIso]
  );

  for (const wp of payoutRows) {
    const workDate = wp.business_date ?? formatBogotaDateFromIso(wp.created_at);
    const acc = getOrCreateDayAcc(dayMap, workDate);
    if (wp.source_method === 'EFECTIVO') {
      acc.cashWorkerPayoutsCop += wp.amount_cop;
    } else {
      acc.digitalWorkerPayoutsCop += wp.amount_cop;
    }
    if (wp.shift_id !== null) acc.shiftIds.add(wp.shift_id);
  }

  // 5. Anulaciones del rango (incluyendo ticket_number y session_id)
  const cancellationRows = await db.all<
    CancellationExportRow & { business_date: string | null }
  >(
    `SELECT ic.id, ic.session_id, ic.order_item_id, ic.product_name_snapshot,
            ic.quantity, ic.unit_price_cop, ic.subtotal_cop, ic.reason, ic.created_at,
            ts.table_number, ts.ticket_number, ts.status AS session_status, cs.business_date
     FROM item_cancellations ic
     INNER JOIN table_sessions ts ON ts.id = ic.session_id
     LEFT JOIN cashier_shifts cs ON cs.id = ts.shift_id
     WHERE (cs.business_date >= ? AND cs.business_date <= ?)
        OR (ts.shift_id IS NULL AND ic.created_at >= ? AND ic.created_at < ?)
     ORDER BY COALESCE(cs.business_date, substr(ic.created_at, 1, 10)) ASC, ic.created_at ASC`,
    [startDate, endDate, startBounds.startUtcIso, endBounds.endUtcIso]
  );

  const workedDays = Array.from(dayMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const shiftsStatusSummary = `${closedShiftsInRange} jornada(s) cerrada(s) · ${openShiftsInRange} abierta(s)`;

  // =========================================================================
  // HOJA 1: Resumen por Dia (con Base heredada, Dif. apertura, Esperado, Contado, Dif. cierre y fórmulas)
  // =========================================================================
  const periodTitle = options.period === 'WEEK' ? 'Resumen Semanal' : 'Resumen Mensual';
  const summaryRows: ExcelCell[][] = [];
  pushRow(summaryRows, [
    { value: `BUONA PIZZA · NIT 66852083-7 · ${periodTitle}`, styleId: 'Title' },
  ]);
  pushRow(summaryRows, [
    {
      value: `Periodo: ${startDate} a ${endDate} · Días trabajados: ${workedDays.length}`,
      styleId: 'SubTitle',
    },
  ]);
  pushRow(summaryRows, []);
  pushRow(summaryRows, [
    { value: 'Fecha', styleId: 'Header' }, // C1
    { value: 'Cuentas', styleId: 'Header' }, // C2
    { value: 'Base Heredada', styleId: 'Header' }, // C3
    { value: 'Base Apertura', styleId: 'Header' }, // C4
    { value: 'Dif. Apertura', styleId: 'Header' }, // C5 = C4 - C3
    { value: 'Efectivo', styleId: 'Header' }, // C6
    { value: 'Pago Digital', styleId: 'Header' }, // C7
    { value: 'Tarjeta', styleId: 'Header' }, // C8
    { value: 'Total Ventas', styleId: 'Header' }, // C9 = SUM(C6:C8)
    { value: 'Propinas', styleId: 'Header' }, // C10
    { value: 'Gastos Efectivo', styleId: 'Header' }, // C11
    { value: 'Personal Efectivo', styleId: 'Header' }, // C12
    { value: 'Menuda Externa', styleId: 'Header' }, // C13
    { value: 'Salidas Digitales', styleId: 'Header' }, // C14
    { value: 'Efectivo Esperado', styleId: 'Header' }, // C15 = C4 + C6 - C11 - C12 + C13
    { value: 'Efectivo Contado', styleId: 'Header' }, // C16
    { value: 'Dif. Cierre', styleId: 'Header' }, // C17 = IF(ISNUMBER(C16), C16 - C15, 0)
    { value: 'Neto Día', styleId: 'Header' }, // C18 = C9 - C11 - C12 - C14
  ]);

  let totSessions = 0;
  let totInheritedBase = 0;
  let totOpeningBase = 0;
  let totOpeningVar = 0;
  let totCash = 0;
  let totDigital = 0;
  let totCard = 0;
  let totCollected = 0;
  let totTips = 0;
  let totCashExp = 0;
  let totCashPay = 0;
  let totExternalCash = 0;
  let totDigOut = 0;
  let totExpectedCash = 0;
  let totCountedCash = 0;
  let totClosingVar = 0;
  let totNet = 0;
  let firstDayRow = 0;
  let lastDayRow = 0;

  for (const d of workedDays) {
    const openingVar = d.openingBaseCop - d.inheritedOpeningBaseCop;
    const digitalOutflows = d.digitalExpensesCop + d.digitalWorkerPayoutsCop;
    const expectedCash =
      d.openingBaseCop +
      d.byGroup.EFECTIVO -
      d.cashExpensesCop -
      d.cashWorkerPayoutsCop +
      d.externalCashReplenishmentCop;
    const hasCounted = d.hasCountedCash && !d.hasOpenShift;
    const closingVar = hasCounted ? d.countedCashCop - expectedCash : 0;
    const netDay =
      d.totalCollectedCop -
      d.cashExpensesCop -
      d.cashWorkerPayoutsCop -
      digitalOutflows;

    totSessions += d.sessionsCount;
    totInheritedBase += d.inheritedOpeningBaseCop;
    totOpeningBase += d.openingBaseCop;
    totOpeningVar += openingVar;
    totCash += d.byGroup.EFECTIVO;
    totDigital += d.byGroup.PAGO_DIGITAL;
    totCard += d.byGroup.TARJETA;
    totCollected += d.totalCollectedCop;
    totTips += d.totalTipsCop;
    totCashExp += d.cashExpensesCop;
    totCashPay += d.cashWorkerPayoutsCop;
    totExternalCash += d.externalCashReplenishmentCop;
    totDigOut += digitalOutflows;
    totExpectedCash += expectedCash;
    if (hasCounted) totCountedCash += d.countedCashCop;
    totClosingVar += closingVar;
    totNet += netDay;

    const rIdx = pushRow(summaryRows, [
      { value: d.date },
      { value: d.sessionsCount, type: 'Number' },
      { value: d.inheritedOpeningBaseCop, styleId: 'Currency' },
      { value: d.openingBaseCop, styleId: 'Currency' },
      {
        value: openingVar,
        type: 'Number',
        formula: '=RC[-1]-RC[-2]',
        styleId: openingVar !== 0 ? 'VarianceAlert' : 'Currency',
      },
      { value: d.byGroup.EFECTIVO, styleId: 'Currency' },
      { value: d.byGroup.PAGO_DIGITAL, styleId: 'Currency' },
      { value: d.byGroup.TARJETA, styleId: 'Currency' },
      {
        value: d.totalCollectedCop,
        type: 'Number',
        formula: '=SUM(RC[-3]:RC[-1])',
        styleId: 'Currency',
      },
      { value: d.totalTipsCop, styleId: 'Currency' },
      { value: d.cashExpensesCop, styleId: 'Currency' },
      { value: d.cashWorkerPayoutsCop, styleId: 'Currency' },
      { value: d.externalCashReplenishmentCop, styleId: 'Currency' },
      { value: digitalOutflows, styleId: 'Currency' },
      {
        value: expectedCash,
        type: 'Number',
        formula: '=RC[-11]+RC[-9]-RC[-4]-RC[-3]+RC[-2]',
        styleId: 'Currency',
      },
      hasCounted
        ? { value: d.countedCashCop, styleId: 'Currency' }
        : { value: 'En curso' },
      {
        value: closingVar,
        type: 'Number',
        formula: '=IF(ISNUMBER(RC[-1]),RC[-1]-RC[-2],0)',
        styleId: closingVar !== 0 ? 'VarianceAlert' : 'Currency',
      },
      {
        value: netDay,
        type: 'Number',
        formula: '=RC[-9]-RC[-7]-RC[-6]-RC[-4]',
        styleId: 'Currency',
      },
    ]);
    if (firstDayRow === 0) firstDayRow = rIdx;
    lastDayRow = rIdx;
  }

  const daySumFormula =
    firstDayRow > 0 ? { formula: `=SUM(R${firstDayRow}C:R${lastDayRow}C)` } : {};

  pushRow(summaryRows, [
    { value: 'TOTALES', styleId: 'TotalLabel' },
    { value: totSessions, type: 'Number', ...daySumFormula, styleId: 'TotalLabel' },
    { value: totInheritedBase, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totOpeningBase, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    {
      value: totOpeningVar,
      type: 'Number',
      ...daySumFormula,
      styleId: totOpeningVar !== 0 ? 'VarianceAlert' : 'TotalCurrency',
    },
    { value: totCash, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totDigital, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totCard, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totCollected, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totTips, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totCashExp, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totCashPay, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totExternalCash, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totDigOut, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totExpectedCash, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    { value: totCountedCash, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
    {
      value: totClosingVar,
      type: 'Number',
      ...daySumFormula,
      styleId: totClosingVar !== 0 ? 'VarianceAlert' : 'TotalCurrency',
    },
    { value: totNet, type: 'Number', ...daySumFormula, styleId: 'TotalCurrency' },
  ]);

  appendClosingAuditBlock(summaryRows, generatedAtText, shiftsStatusSummary);

  // =========================================================================
  // HOJA 2: Pagos Trabajadores (Pago Base + Propina Asignada = Total Pagado)
  // =========================================================================
  const workerSheetRows: ExcelCell[][] = [];
  pushRow(workerSheetRows, [
    {
      value: `Pagos Diarios a Trabajadores (${startDate} a ${endDate})`,
      styleId: 'Title',
    },
  ]);
  pushRow(workerSheetRows, []);
  pushRow(workerSheetRows, [
    { value: 'Fecha', styleId: 'Header' },
    { value: 'Registro (12 h)', styleId: 'Header' },
    { value: 'Trabajador', styleId: 'Header' },
    { value: 'Rol', styleId: 'Header' },
    { value: 'Hora Ingreso', styleId: 'Header' },
    { value: 'Hora Salida', styleId: 'Header' },
    { value: 'Horas', styleId: 'Header' },
    { value: 'Tarifa/Hora', styleId: 'Header' },
    { value: 'Método de Pago', styleId: 'Header' },
    { value: 'Pago Base (COP)', styleId: 'Header' },
    { value: 'Propina Asignada (COP)', styleId: 'Header' },
    { value: 'Total Pagado (COP)', styleId: 'Header' },
    { value: 'Observaciones', styleId: 'Header' },
  ]);

  let firstWorkerRow = 0;
  let lastWorkerRow = 0;
  let totWorkedHours = 0;
  let totBasePayoutsAll = 0;
  let totTipPayoutsAll = 0;
  let totPayoutsAll = 0;

  for (const wp of payoutRows) {
    const workDate = wp.business_date ?? formatBogotaDateFromIso(wp.created_at);
    if (typeof wp.worked_hours === 'number') {
      totWorkedHours += wp.worked_hours;
    }
    const tipCop = wp.tip_amount_cop ?? 0;
    const baseCop = Math.max(0, wp.amount_cop - tipCop);
    totBasePayoutsAll += baseCop;
    totTipPayoutsAll += tipCop;
    totPayoutsAll += wp.amount_cop;

    const rIdx = pushRow(workerSheetRows, [
      { value: workDate },
      { value: formatBogotaTime(wp.created_at) },
      { value: wp.worker_name },
      { value: wp.role_label ?? 'Personal' },
      { value: formatHhMmTo12h(wp.entry_time) },
      { value: formatHhMmTo12h(wp.exit_time) },
      typeof wp.worked_hours === 'number'
        ? { value: wp.worked_hours, type: 'Number', styleId: 'Decimal' }
        : { value: '—' },
      typeof wp.hourly_rate_cop === 'number' && wp.hourly_rate_cop > 0
        ? { value: wp.hourly_rate_cop, type: 'Number', styleId: 'Currency' }
        : { value: '—' },
      { value: formatMethodWithChannel(wp.source_method, wp.payment_channel) },
      { value: baseCop, type: 'Number', styleId: 'Currency' },
      { value: tipCop, type: 'Number', styleId: 'Currency' },
      {
        value: wp.amount_cop,
        type: 'Number',
        formula: '=RC[-2]+RC[-1]',
        styleId: 'Currency',
      },
      { value: wp.notes ?? '' },
    ]);
    if (firstWorkerRow === 0) firstWorkerRow = rIdx;
    lastWorkerRow = rIdx;
  }

  pushRow(workerSheetRows, [
    { value: 'TOTAL PAGOS PERSONAL', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: `${payoutRows.length} registros`, styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: Math.round(totWorkedHours * 100) / 100,
      type: 'Number',
      ...(firstWorkerRow > 0
        ? { formula: `=SUM(R${firstWorkerRow}C:R${lastWorkerRow}C)` }
        : {}),
      styleId: 'TotalDecimal',
    },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totBasePayoutsAll,
      type: 'Number',
      ...(firstWorkerRow > 0
        ? { formula: `=SUM(R${firstWorkerRow}C:R${lastWorkerRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totTipPayoutsAll,
      type: 'Number',
      ...(firstWorkerRow > 0
        ? { formula: `=SUM(R${firstWorkerRow}C:R${lastWorkerRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    {
      value: totPayoutsAll,
      type: 'Number',
      ...(firstWorkerRow > 0
        ? { formula: `=SUM(R${firstWorkerRow}C:R${lastWorkerRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    { value: '', styleId: 'TotalLabel' },
  ]);

  appendClosingAuditBlock(workerSheetRows, generatedAtText, shiftsStatusSummary);

  // =========================================================================
  // HOJA 3: Gastos Periodo (con fórmula SUM)
  // =========================================================================
  const expensesSheetRows: ExcelCell[][] = [];
  pushRow(expensesSheetRows, [
    { value: `Gastos de Caja (${startDate} a ${endDate})`, styleId: 'Title' },
  ]);
  pushRow(expensesSheetRows, []);
  pushRow(expensesSheetRows, [
    { value: 'Fecha', styleId: 'Header' },
    { value: 'Hora (12 h)', styleId: 'Header' },
    { value: 'Descripción', styleId: 'Header' },
    { value: 'Categoría', styleId: 'Header' },
    { value: 'Método de Pago', styleId: 'Header' },
    { value: 'Valor (COP)', styleId: 'Header' },
  ]);

  let firstExpRow = 0;
  let lastExpRow = 0;
  let totExpensesAll = 0;

  for (const exp of expenseRows) {
    const workDate = exp.business_date ?? formatBogotaDateFromIso(exp.created_at);
    totExpensesAll += exp.amount_cop;
    const rIdx = pushRow(expensesSheetRows, [
      { value: workDate },
      { value: formatBogotaTime(exp.created_at) },
      { value: exp.description },
      { value: exp.category },
      { value: formatMethodWithChannel(exp.source_method, exp.payment_channel) },
      { value: exp.amount_cop, styleId: 'Currency' },
    ]);
    if (firstExpRow === 0) firstExpRow = rIdx;
    lastExpRow = rIdx;
  }

  pushRow(expensesSheetRows, [
    { value: 'TOTAL GASTOS', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: `${expenseRows.length} registros`, styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totExpensesAll,
      type: 'Number',
      ...(firstExpRow > 0
        ? { formula: `=SUM(R${firstExpRow}C:R${lastExpRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
  ]);

  appendClosingAuditBlock(expensesSheetRows, generatedAtText, shiftsStatusSummary);

  // =========================================================================
  // HOJA 4: Anulaciones (con # Ticket / ID Sesión y fórmula SUM)
  // =========================================================================
  const rangeCancelRows: ExcelCell[][] = [];
  pushRow(rangeCancelRows, [
    { value: `Anulaciones del Periodo (${startDate} a ${endDate})`, styleId: 'Title' },
  ]);
  pushRow(rangeCancelRows, []);
  pushRow(rangeCancelRows, [
    { value: 'Fecha', styleId: 'Header' },
    { value: 'Hora (12 h)', styleId: 'Header' },
    { value: 'Mesa', styleId: 'Header' },
    { value: '# Ticket / Sesión', styleId: 'Header' },
    { value: 'Estado Cuenta', styleId: 'Header' },
    { value: 'Producto', styleId: 'Header' },
    { value: 'Unidades', styleId: 'Header' },
    { value: 'Monto Anulado', styleId: 'Header' },
    { value: 'Motivo', styleId: 'Header' },
  ]);

  let totRangeCancelUnits = 0;
  let totRangeCancelCop = 0;
  let firstRangeCancelRow = 0;
  let lastRangeCancelRow = 0;

  for (const c of cancellationRows) {
    const workDate = c.business_date ?? formatBogotaDateFromIso(c.created_at);
    totRangeCancelUnits += c.quantity;
    totRangeCancelCop += c.subtotal_cop;
    const rIdx = pushRow(rangeCancelRows, [
      { value: workDate },
      { value: formatBogotaTime(c.created_at) },
      { value: formatTableLabel(c.table_number) },
      { value: formatTicketAndSessionRef(c.ticket_number, c.session_id) },
      { value: formatSessionStatusLabel(c.session_status) },
      { value: c.product_name_snapshot },
      { value: c.quantity, type: 'Number' },
      { value: c.subtotal_cop, styleId: 'Currency' },
      { value: c.reason },
    ]);
    if (firstRangeCancelRow === 0) firstRangeCancelRow = rIdx;
    lastRangeCancelRow = rIdx;
  }

  pushRow(rangeCancelRows, [
    { value: 'TOTAL ANULACIONES', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: `${cancellationRows.length} registros`, styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    { value: '', styleId: 'TotalLabel' },
    {
      value: totRangeCancelUnits,
      type: 'Number',
      ...(firstRangeCancelRow > 0
        ? { formula: `=SUM(R${firstRangeCancelRow}C:R${lastRangeCancelRow}C)` }
        : {}),
      styleId: 'TotalLabel',
    },
    {
      value: totRangeCancelCop,
      type: 'Number',
      ...(firstRangeCancelRow > 0
        ? { formula: `=SUM(R${firstRangeCancelRow}C:R${lastRangeCancelRow}C)` }
        : {}),
      styleId: 'TotalCurrency',
    },
    { value: '', styleId: 'TotalLabel' },
  ]);

  appendClosingAuditBlock(rangeCancelRows, generatedAtText, shiftsStatusSummary);

  const xml = buildSpreadsheetXml([
    {
      name: 'Resumen por Dia',
      columnWidths: [
        90, 62, 95, 95, 90, 95, 98, 92, 102, 85, 95, 100, 95, 105, 100, 90, 102,
      ],
      rows: summaryRows,
    },
    {
      name: 'Pagos Trabajadores',
      columnWidths: [90, 85, 165, 100, 85, 85, 65, 95, 135, 110, 125, 115, 175],
      rows: workerSheetRows,
    },
    {
      name: 'Gastos Periodo',
      columnWidths: [90, 85, 200, 115, 135, 110],
      rows: expensesSheetRows,
    },
    {
      name: 'Anulaciones',
      columnWidths: [90, 85, 90, 145, 95, 200, 75, 110, 220],
      rows: rangeCancelRows,
    },
  ]);

  const periodSlug = options.period === 'WEEK' ? 'semana' : 'mes';
  return {
    filename: `buona-pizza-arqueo-${periodSlug}-${label}.xls`,
    contentType: 'application/vnd.ms-excel; charset=utf-8',
    xml,
  };
}

export async function generateArqueoExcelExport(
  db: DbExecutor,
  options: {
    period?: string;
    date?: string;
    shiftId?: number;
    month?: string;
    startDate?: string;
    endDate?: string;
  }
): Promise<ExcelExportResult> {
  const rawPeriod = (options.period ?? 'DAY').trim().toUpperCase();
  if (rawPeriod !== 'DAY' && rawPeriod !== 'WEEK' && rawPeriod !== 'MONTH') {
    throw new AppError(
      400,
      'INVALID_EXPORT_PERIOD',
      'El periodo de exportación debe ser DAY, WEEK o MONTH.'
    );
  }

  if (rawPeriod === 'DAY') {
    return buildDayExport(db, options.date, options.shiftId);
  }
  return buildRangeExport(db, {
    period: rawPeriod,
    date: options.date,
    month: options.month,
    startDate: options.startDate,
    endDate: options.endDate,
  });
}
