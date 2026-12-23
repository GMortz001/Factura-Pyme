import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type {
  AvailableReportPeriodsResponse,
  DailyReportResponse,
  DriveStatusResponse,
  ExportPeriod,
  ReportMonthOption,
  ReportWeekOption,
} from '../types';
import { formatColombiaTime, formatCop } from '../utils/format';
import {
  IconAlert,
  IconCheck,
  IconCloudUpload,
  IconReceipt,
  IconRefresh,
} from './Icons';

export function ManagerReportsDrivePanel() {
  const [selectedDate, setSelectedDate] = useState('');
  const [report, setReport] = useState<DailyReportResponse | null>(null);
  const [periods, setPeriods] = useState<AvailableReportPeriodsResponse | null>(null);
  const [driveStatus, setDriveStatus] = useState<DriveStatusResponse | null>(null);
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>('');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [exportingPeriod, setExportingPeriod] = useState<ExportPeriod | null>(null);
  const [uploadingPeriod, setUploadingPeriod] = useState<ExportPeriod | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async (date?: string) => {
    setLoading(true);
    try {
      const [rep, per, drv] = await Promise.all([
        api.getDailyReport(date ? { date } : undefined),
        api
          .getReportPeriods()
          .catch((): AvailableReportPeriodsResponse => ({ months: [], weeks: [] })),
        api.getDriveStatus().catch(() => null),
      ]);
      setReport(rep);
      setSelectedDate(rep.date);
      setPeriods(per);
      setDriveStatus(drv);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar los reportes.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getDailyReport(),
      api
        .getReportPeriods()
        .catch((): AvailableReportPeriodsResponse => ({ months: [], weeks: [] })),
      api.getDriveStatus().catch(() => null),
    ])
      .then(([rep, per, drv]) => {
        if (!active) return;
        setReport(rep);
        setSelectedDate(rep.date);
        setPeriods(per);
        setDriveStatus(drv);
        setErrorMsg(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudieron cargar los reportes.'
        );
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const availableWeeks = useMemo<ReportWeekOption[]>(
    () => periods?.weeks ?? [],
    [periods]
  );
  const availableMonths = useMemo<ReportMonthOption[]>(
    () => periods?.months ?? [],
    [periods]
  );

  const effectiveWeek = useMemo(() => {
    if (selectedWeekKey) {
      const found = availableWeeks.find((w) => w.week_key === selectedWeekKey);
      if (found) return found;
    }
    return availableWeeks[0] ?? null;
  }, [selectedWeekKey, availableWeeks]);

  const effectiveMonth = useMemo(() => {
    if (selectedMonth && availableMonths.some((m) => m.month === selectedMonth)) {
      return selectedMonth;
    }
    return availableMonths[0]?.month ?? (selectedDate ? selectedDate.slice(0, 7) : '');
  }, [selectedMonth, availableMonths, selectedDate]);

  async function handleDownload(period: ExportPeriod): Promise<void> {
    if (exportingPeriod) return;
    setExportingPeriod(period);
    setNotice(null);
    setWarningMsg(null);
    setErrorMsg(null);
    try {
      const filename = await api.downloadArqueoExcel({
        period,
        date: selectedDate || undefined,
        shiftId: period === 'DAY' ? report?.shift?.id : undefined,
        ...(period === 'MONTH' && effectiveMonth ? { month: effectiveMonth } : {}),
        ...(period === 'WEEK' && effectiveWeek
          ? { startDate: effectiveWeek.start_date, endDate: effectiveWeek.end_date }
          : {}),
      });
      setNotice(`Excel descargado localmente: ${filename}`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo descargar el Excel.'
      );
    } finally {
      setExportingPeriod(null);
    }
  }

  async function handleUploadToDrive(period: ExportPeriod): Promise<void> {
    if (uploadingPeriod) return;
    setUploadingPeriod(period);
    setNotice(null);
    setWarningMsg(null);
    setErrorMsg(null);
    try {
      const res = await api.uploadArqueoToDrive({
        period,
        date: selectedDate || undefined,
        shiftId: period === 'DAY' ? report?.shift?.id : undefined,
        ...(period === 'MONTH' && effectiveMonth ? { month: effectiveMonth } : {}),
        ...(period === 'WEEK' && effectiveWeek
          ? { startDate: effectiveWeek.start_date, endDate: effectiveWeek.end_date }
          : {}),
        triggeredBy: 'Gerencia',
      });

      if (!res.configured || !res.uploaded) {
        setWarningMsg(res.message);
      } else {
        setNotice(res.message);
      }

      const freshStatus = await api.getDriveStatus().catch(() => null);
      if (freshStatus) setDriveStatus(freshStatus);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo enviar el reporte a Google Drive.'
      );
    } finally {
      setUploadingPeriod(null);
    }
  }

  const isDriveConfigured = Boolean(driveStatus?.configured);

  return (
    <div className="space-y-4">
      {/* Resumen financiero rápido del día */}
      <div className="pos-card space-y-4 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Reportes Excel (Diario, Semanal y Mensual)
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Descarga directa o sincronización hacia la carpeta compartida de Google Drive.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDate(val);
                void loadAll(val);
              }}
              className="min-h-11 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827]"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAll(selectedDate || undefined)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-bold text-[#111827] hover:bg-[#E5E7EB]"
            >
              <IconRefresh width={14} height={14} />
              <span>{loading ? '...' : 'Actualizar'}</span>
            </button>
          </div>
        </div>

        {report && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                Total recaudado ({report.date})
              </span>
              <p className="mt-1 text-xl font-extrabold text-[#111827] tabular-nums">
                {formatCop(report.total_collected_cop)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                Efectivo esperado en cajón
              </span>
              <p className="mt-1 text-xl font-extrabold text-[#1E7E5A] tabular-nums">
                {formatCop(report.expected_cash_in_drawer_cop ?? 0)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                Cuentas cerradas / abiertas
              </span>
              <p className="mt-1 text-xl font-extrabold text-[#111827] tabular-nums">
                {report.attended_sessions_count} / {report.open_sessions_count}
              </p>
            </div>
          </div>
        )}

        {notice && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-[#1E7E5A]/30 bg-[#ECF8F2] px-3.5 py-2 text-xs font-semibold text-[#1E7E5A]">
            <IconCheck width={14} height={14} />
            <span>{notice}</span>
          </div>
        )}

        {warningMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-[#D97706]/35 bg-[#FEF6E7] px-3.5 py-2.5 text-xs font-semibold text-[#B45309]">
            <IconAlert width={15} height={15} className="mt-0.5 shrink-0" />
            <span>{warningMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        {/* Tarjetas Diario / Semanal / Mensual */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Diario */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                Reporte Diario
              </span>
              <p className="mt-1 text-sm font-bold text-[#111827] tabular-nums">
                {report?.shift
                  ? `${report.shift.business_date} (Jornada #${report.shift.id})`
                  : selectedDate || 'Hoy'}
              </p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={exportingPeriod !== null}
                onClick={() => void handleDownload('DAY')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E7E5A] px-3 text-xs font-bold text-white hover:bg-[#166246] disabled:opacity-50"
              >
                <IconReceipt width={15} height={15} />
                <span>
                  {exportingPeriod === 'DAY' ? 'Generando...' : 'Descargar Excel Diario'}
                </span>
              </button>
              <button
                type="button"
                disabled={uploadingPeriod !== null}
                onClick={() => void handleUploadToDrive('DAY')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#111827] bg-white px-3 text-xs font-bold text-[#111827] hover:bg-[#111827] hover:text-white disabled:opacity-50"
              >
                <IconCloudUpload width={15} height={15} />
                <span>
                  {uploadingPeriod === 'DAY' ? 'Enviando...' : 'Enviar Diario a Drive'}
                </span>
              </button>
            </div>
          </div>

          {/* Semanal */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
            <div className="space-y-1.5">
              <label
                htmlFor="mgr-week-select"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]"
              >
                Reporte Semanal
              </label>
              <select
                id="mgr-week-select"
                value={effectiveWeek?.week_key ?? ''}
                onChange={(e) => setSelectedWeekKey(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827]"
              >
                {availableWeeks.length === 0 ? (
                  <option value="">Semana actual</option>
                ) : (
                  availableWeeks.map((wk) => (
                    <option key={wk.week_key} value={wk.week_key}>
                      {wk.label}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={exportingPeriod !== null}
                onClick={() => void handleDownload('WEEK')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3 text-xs font-bold text-white hover:bg-[#1F2937] disabled:opacity-50"
              >
                <IconReceipt width={15} height={15} />
                <span>
                  {exportingPeriod === 'WEEK'
                    ? 'Generando...'
                    : 'Descargar Excel Semanal'}
                </span>
              </button>
              <button
                type="button"
                disabled={uploadingPeriod !== null}
                onClick={() => void handleUploadToDrive('WEEK')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827] hover:border-[#111827] disabled:opacity-50"
              >
                <IconCloudUpload width={15} height={15} />
                <span>
                  {uploadingPeriod === 'WEEK' ? 'Enviando...' : 'Enviar Semanal a Drive'}
                </span>
              </button>
            </div>
          </div>

          {/* Mensual */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
            <div className="space-y-1.5">
              <label
                htmlFor="mgr-month-select"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]"
              >
                Reporte Mensual
              </label>
              <select
                id="mgr-month-select"
                value={effectiveMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827]"
              >
                {availableMonths.length === 0 ? (
                  <option value={effectiveMonth}>{effectiveMonth || 'Mes actual'}</option>
                ) : (
                  availableMonths.map((mo) => (
                    <option key={mo.month} value={mo.month}>
                      {mo.month} · {mo.label}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={exportingPeriod !== null}
                onClick={() => void handleDownload('MONTH')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3 text-xs font-bold text-white hover:bg-[#1F2937] disabled:opacity-50"
              >
                <IconReceipt width={15} height={15} />
                <span>
                  {exportingPeriod === 'MONTH'
                    ? 'Generando...'
                    : 'Descargar Excel Mensual'}
                </span>
              </button>
              <button
                type="button"
                disabled={uploadingPeriod !== null}
                onClick={() => void handleUploadToDrive('MONTH')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827] hover:border-[#111827] disabled:opacity-50"
              >
                <IconCloudUpload width={15} height={15} />
                <span>
                  {uploadingPeriod === 'MONTH' ? 'Enviando...' : 'Enviar Mensual a Drive'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Estado de configuración y último envío a Google Drive */}
      <div className="pos-card space-y-3 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                isDriveConfigured
                  ? 'bg-[#ECF8F2] text-[#1E7E5A]'
                  : 'border border-[#D97706]/35 bg-[#FEF6E7] text-[#B45309]'
              }`}
            >
              <IconCloudUpload width={14} height={14} />
              <span>
                {driveStatus?.status_label ?? 'Verificando estado de Drive...'}
              </span>
            </span>
            {driveStatus?.folder_id_preview && (
              <span className="text-xs font-medium text-[#6B7280] tabular-nums">
                Carpeta: <code>{driveStatus.folder_id_preview}</code>
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={uploadingPeriod !== null}
            onClick={() => void handleUploadToDrive('DAY')}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#C83E2B] px-4 text-xs font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
          >
            <IconCloudUpload width={15} height={15} />
            <span>
              {uploadingPeriod !== null
                ? 'Sincronizando...'
                : 'Sincronizar reporte del día ahora'}
            </span>
          </button>
        </div>

        {!isDriveConfigured && driveStatus && (
          <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF6E7] p-3 text-xs font-medium text-[#B45309]">
            <p className="font-bold">Drive no configurado en el servidor</p>
            <p className="mt-1">
              La descarga local de Excel funciona con normalidad. Para activar la subida
              automática a la carpeta del gerente, agrega en <code>server/.env</code>:{' '}
              <strong>{driveStatus.missing_env_vars.join(', ')}</strong>.
            </p>
          </div>
        )}

        {driveStatus?.last_sync && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold uppercase tracking-wider text-[#6B7280]">
                Último envío registrado
              </span>
              <span className="font-semibold text-[#111827] tabular-nums">
                {formatColombiaTime(driveStatus.last_sync.created_at)}
              </span>
            </div>
            <p className="mt-1 font-bold text-[#111827]">
              {driveStatus.last_sync.filename}{' '}
              <span className="font-medium text-[#6B7280]">
                ({driveStatus.last_sync.triggered_by})
              </span>
            </p>
            {driveStatus.last_sync.drive_web_view_link && (
              <a
                href={driveStatus.last_sync.drive_web_view_link}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block font-bold text-[#1E7E5A] underline"
              >
                Abrir archivo en Google Drive
              </a>
            )}
            {driveStatus.last_sync.error_message && (
              <p className="mt-1 font-medium text-[#B45309]">
                {driveStatus.last_sync.error_message}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
