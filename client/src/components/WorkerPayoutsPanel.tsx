import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import {
  DIGITAL_PAYMENT_CHANNELS,
  type DigitalPaymentChannel,
  type ExpenseSourceMethod,
  type WorkerPayoutsListResponse,
} from '../types';
import {
  computeExactWorkedHours,
  extractBogotaHhMm,
  formatColombiaTime,
  formatCop,
  formatCopInput,
  formatHhMm12h,
  formatPaymentMethodLabel,
  formatWorkedHours,
} from '../utils/format';
import { IconClock, IconPlus, IconRefresh, IconX } from './Icons';

const ROLE_PRESETS: readonly string[] = [
  'Mesero',
  'Pizzero',
  'Cocina',
  'Caja',
  'Domiciliario',
];

const SOURCE_OPTIONS: ReadonlyArray<{ id: ExpenseSourceMethod; label: string }> = [
  { id: 'EFECTIVO', label: 'Efectivo caja' },
  { id: 'PAGO_DIGITAL', label: 'Pago digital' },
];

function parsePositiveInt(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 0) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

interface WorkerPayoutsPanelProps {
  shiftId?: number | null;
  date?: string;
  defaultExitTime?: string;
  onChanged?: () => void;
}

export function WorkerPayoutsPanel({
  shiftId,
  date,
  defaultExitTime = '00:00',
  onChanged,
}: WorkerPayoutsPanelProps) {
  const [data, setData] = useState<WorkerPayoutsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [workerName, setWorkerName] = useState('');
  const [roleLabel, setRoleLabel] = useState('Mesero');

  // Calculadora por hora exacta (sin tarifas ni sueldos fijos por cargo)
  const [entryTime, setEntryTime] = useState('');
  const [exitTimeOverride, setExitTimeOverride] = useState<string | null>(null);
  const [hourlyRateText, setHourlyRateText] = useState('');
  const [manualAmountText, setManualAmountText] = useState<string | null>(null);

  const [sourceMethod, setSourceMethod] = useState<ExpenseSourceMethod>('EFECTIVO');
  const [paymentChannel, setPaymentChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const loadPayouts = useCallback(async () => {
    try {
      const query = shiftId ? { shiftId } : date ? { date } : undefined;
      const res = await api.getWorkerPayouts(query);
      setData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron cargar los pagos a trabajadores.'
      );
    } finally {
      setLoading(false);
    }
  }, [shiftId, date]);

  useEffect(() => {
    const initialLoadId = window.setTimeout(() => void loadPayouts(), 0);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadPayouts();
    }, 15000);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') void loadPayouts();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(initialLoadId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadPayouts]);

  // Hora de salida por defecto: cierre real del turno si ya cerró, o cierre estándar (12:00 a. m.)
  const shiftCloseHhMm = extractBogotaHhMm(data?.shift?.closed_at);
  const effectiveExitTime = exitTimeOverride ?? shiftCloseHhMm ?? defaultExitTime;

  const workedHours =
    entryTime.trim().length > 0
      ? computeExactWorkedHours(entryTime, effectiveExitTime)
      : null;
  const hourlyRateCop = parsePositiveInt(hourlyRateText);
  const suggestedAmountCop =
    workedHours !== null && hourlyRateCop > 0
      ? Math.round(workedHours * hourlyRateCop)
      : 0;

  const effectiveAmountDigits =
    manualAmountText !== null
      ? manualAmountText
      : suggestedAmountCop > 0
        ? String(suggestedAmountCop)
        : '';

  const amountCop = parsePositiveInt(effectiveAmountDigits);
  const isAmountOverridden =
    manualAmountText !== null &&
    suggestedAmountCop > 0 &&
    amountCop !== suggestedAmountCop;

  const crossesMidnight = (() => {
    if (!entryTime || !effectiveExitTime) return false;
    const [inH, inM] = entryTime.split(':').map(Number);
    const [outH, outM] = effectiveExitTime.split(':').map(Number);
    const inTotal = (inH ?? 0) * 60 + (inM ?? 0);
    const outTotal = (outH ?? 0) * 60 + (outM ?? 0);
    return outTotal < inTotal;
  })();

  const hasInvalidSameTime =
    entryTime.trim().length > 0 && entryTime.trim() === effectiveExitTime.trim();

  const canSubmit =
    workerName.trim().length >= 2 &&
    amountCop > 0 &&
    !hasInvalidSameTime &&
    !submitting;

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const hasHourlyRange = entryTime.trim().length > 0 && workedHours !== null;
      await api.createWorkerPayout({
        workerName: workerName.trim(),
        roleLabel: roleLabel.trim() || undefined,
        amountCop,
        sourceMethod,
        paymentChannel:
          sourceMethod === 'PAGO_DIGITAL' && paymentChannel
            ? paymentChannel
            : undefined,
        entryTime: hasHourlyRange ? entryTime : undefined,
        exitTime: hasHourlyRange ? effectiveExitTime : undefined,
        workedHours: hasHourlyRange ? workedHours : undefined,
        hourlyRateCop: hourlyRateCop > 0 ? hourlyRateCop : undefined,
        notes: notes.trim() || undefined,
      });
      setWorkerName('');
      setEntryTime('');
      setExitTimeOverride(null);
      setHourlyRateText('');
      setManualAmountText(null);
      setNotes('');
      await loadPayouts();
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo registrar el pago al trabajador.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleDelete(payoutId: number): Promise<void> {
    setDeletingId(payoutId);
    setErrorMsg(null);
    try {
      await api.deleteWorkerPayout(payoutId);
      await loadPayouts();
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo eliminar el pago al trabajador.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Formulario de registro de pago diario a trabajador con calculadora por hora */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="pos-card space-y-4 rounded-2xl p-4 sm:p-5 lg:col-span-5"
      >
        <div className="border-b border-[#E5E7EB] pb-3">
          <h3 className="text-base font-bold text-[#111827]">
            Registrar pago diario a trabajador
          </h3>
          <p className="text-xs font-medium text-[#6B7280]">
            Calcula el pago exacto por horas trabajadas o ajusta el monto manualmente. Si
            sale de efectivo de caja, se descuenta del cuadre del cajón.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Nombre del trabajador
          </label>
          <input
            type="text"
            value={workerName}
            onChange={(e) => setWorkerName(e.target.value)}
            placeholder="Ej: Carlos Pérez, Laura Gómez..."
            maxLength={80}
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#6B7280]/70 focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Cargo / Puesto
          </label>
          <div className="flex flex-wrap gap-1.5">
            {ROLE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRoleLabel(preset)}
                className={`rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                  roleLabel === preset
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {/* Calculadora exacta por hora (minutos / 60 redondeado a 2 decimales) */}
        <div className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#111827]">
              <IconClock width={14} height={14} />
              <span>Calculadora por hora</span>
            </span>
            {workedHours !== null && (
              <span className="rounded-lg bg-white px-2.5 py-0.5 text-xs font-bold text-[#111827] tabular-nums">
                {formatWorkedHours(workedHours)}h exactas
                {crossesMidnight ? ' · cruza medianoche' : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase text-[#6B7280]">
                  Hora de entrada
                </label>
                {entryTime && (
                  <span className="text-[11px] font-semibold text-[#111827] tabular-nums">
                    {formatHhMm12h(entryTime)}
                  </span>
                )}
              </div>
              <input
                type="time"
                value={entryTime}
                onChange={(e) => setEntryTime(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase text-[#6B7280]">
                  Hora de salida
                </label>
                <span className="text-[11px] font-semibold text-[#111827] tabular-nums">
                  {formatHhMm12h(effectiveExitTime)}
                </span>
              </div>
              <input
                type="time"
                value={effectiveExitTime}
                onChange={(e) => setExitTimeOverride(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-bold uppercase text-[#6B7280]">
              Tarifa por hora (COP · editable)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={formatCopInput(hourlyRateText)}
              onChange={(e) => setHourlyRateText(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Ingresa tarifa/hora en COP (ej: 8.000)"
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-sm font-bold text-[#111827] tabular-nums placeholder:font-medium placeholder:text-[#6B7280]/70 focus:border-[#111827] focus:outline-none"
            />
          </div>

          {hasInvalidSameTime && (
            <p className="text-xs font-semibold text-[#B91C1C]">
              La hora de salida debe ser distinta a la hora de entrada.
            </p>
          )}

          {workedHours !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-xs">
              <span className="font-semibold text-[#111827] tabular-nums">
                {formatHhMm12h(entryTime)} – {formatHhMm12h(effectiveExitTime)} ·{' '}
                <strong>{formatWorkedHours(workedHours)}h</strong>
                {hourlyRateCop > 0 ? ` × ${formatCop(hourlyRateCop)}` : ''}
              </span>
              {suggestedAmountCop > 0 && (
                <span className="font-extrabold text-[#1E7E5A] tabular-nums">
                  Sugerido: {formatCop(suggestedAmountCop)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Valor pagado (COP)
            </label>
            {isAmountOverridden && (
              <button
                type="button"
                onClick={() => setManualAmountText(null)}
                className="text-xs font-bold text-[#1E7E5A] underline"
              >
                Usar sugerido ({formatCop(suggestedAmountCop)})
              </button>
            )}
          </div>
          <input
            type="text"
            inputMode="numeric"
            value={formatCopInput(effectiveAmountDigits)}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^\d]/g, '');
              setManualAmountText(raw);
            }}
            placeholder="Ej: 54.000"
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-lg font-bold text-[#111827] tabular-nums placeholder:font-medium placeholder:text-[#6B7280]/70 focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            ¿De dónde salió el pago?
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {SOURCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceMethod(opt.id)}
                className={`min-h-11 rounded-xl border px-3 text-xs font-bold transition ${
                  sourceMethod === opt.id
                    ? 'border-[#1E7E5A] bg-[#ECF8F2] text-[#1E7E5A]'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {sourceMethod === 'PAGO_DIGITAL' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                Canal opcional:
              </span>
              {DIGITAL_PAYMENT_CHANNELS.map((ch) => {
                const active = paymentChannel === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setPaymentChannel(active ? '' : ch)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                      active
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {ch}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Nota opcional
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej: Turno completo, reemplazo..."
            maxLength={160}
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#6B7280]/70 focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#6B7280]"
        >
          <IconPlus width={16} height={16} />
          <span>
            {submitting
              ? 'Guardando...'
              : amountCop > 0
                ? `Registrar pago (${formatCop(amountCop)})`
                : 'Registrar pago'}
          </span>
        </button>
      </form>

      {/* Listado de pagos a trabajadores de la jornada */}
      <div className="pos-card space-y-4 rounded-2xl p-4 sm:p-5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Pagos a trabajadores ({data?.payouts.length ?? 0})
              {data?.shift ? ` · ${data.shift.business_date}` : ''}
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Total pagado:{' '}
              <strong className="text-[#111827] tabular-nums">
                {formatCop(data?.total_payouts_cop ?? 0)}
              </strong>
              {(data?.total_tip_payouts_cop ?? 0) > 0 && (
                <>
                  {' '}
                  (Base:{' '}
                  <strong className="text-[#111827] tabular-nums">
                    {formatCop(data?.total_base_payouts_cop ?? 0)}
                  </strong>
                  {' + '}Propinas:{' '}
                  <strong className="text-[#1B7A56] tabular-nums">
                    {formatCop(data?.total_tip_payouts_cop ?? 0)}
                  </strong>
                  )
                </>
              )}
              {' · '}De efectivo en caja:{' '}
              <strong className="text-[#B91C1C] tabular-nums">
                {formatCop(data?.cash_payouts_cop ?? 0)}
              </strong>
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadPayouts()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB]"
          >
            <IconRefresh width={14} height={14} />
            <span>Actualizar</span>
          </button>
        </div>

        {loading ? (
          <div className="rounded-xl bg-[#F3F4F6] py-10 text-center text-sm font-semibold text-[#6B7280]">
            Cargando pagos...
          </div>
        ) : !data || data.payouts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-10 text-center text-sm font-semibold text-[#6B7280]">
            No hay pagos diarios a trabajadores registrados en esta jornada.
          </div>
        ) : (
          <div className="space-y-2">
            {data.payouts.map((payout) => {
              const sourceLabel =
                payout.source_method === 'EFECTIVO'
                  ? 'Efectivo caja'
                  : formatPaymentMethodLabel(payout.source_method, payout.payment_channel);

              const hasTimeRange = Boolean(payout.entry_time && payout.exit_time);
              const hasWorkedHours =
                typeof payout.worked_hours === 'number' && payout.worked_hours > 0;
              const hasHourlyRate =
                typeof payout.hourly_rate_cop === 'number' && payout.hourly_rate_cop > 0;

              return (
                <div
                  key={payout.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {payout.role_label && (
                        <span className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-bold text-[#111827]">
                          {payout.role_label}
                        </span>
                      )}
                      <span className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#6B7280]">
                        {sourceLabel}
                      </span>
                      <span className="text-xs font-medium text-[#6B7280] tabular-nums">
                        Registro {formatColombiaTime(payout.created_at)}
                      </span>
                      {(payout.tip_amount_cop ?? 0) > 0 && (
                        <span className="rounded-md bg-[#ECF8F2] px-2 py-0.5 text-[11px] font-bold text-[#1B7A56] tabular-nums">
                          Base{' '}
                          {formatCop(
                            payout.base_amount_cop ??
                              Math.max(0, payout.amount_cop - (payout.tip_amount_cop ?? 0))
                          )}{' '}
                          + Propina {formatCop(payout.tip_amount_cop ?? 0)} = Total{' '}
                          {formatCop(payout.amount_cop)}
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-bold text-[#111827]">{payout.worker_name}</p>

                    {(hasTimeRange || hasWorkedHours) && (
                      <p className="text-xs font-semibold text-[#111827] tabular-nums">
                        {hasTimeRange
                          ? `${formatHhMm12h(payout.entry_time)} – ${formatHhMm12h(payout.exit_time)}`
                          : ''}
                        {hasTimeRange && hasWorkedHours ? ' · ' : ''}
                        {hasWorkedHours
                          ? `${formatWorkedHours(payout.worked_hours!)}h${
                              hasHourlyRate ? ` × ${formatCop(payout.hourly_rate_cop!)}` : ''
                            }`
                          : ''}
                      </p>
                    )}

                    {payout.notes && (
                      <p className="text-xs font-medium text-[#6B7280]">{payout.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-base font-bold text-[#B91C1C] tabular-nums">
                      −{formatCop(payout.amount_cop)}
                    </span>
                    <button
                      type="button"
                      disabled={
                        deletingId === payout.id || payout.tip_distribution_id != null
                      }
                      onClick={() => void handleDelete(payout.id)}
                      aria-label="Eliminar pago a trabajador"
                      title={
                        payout.tip_distribution_id != null
                          ? 'No se puede eliminar un pago con reparto de propinas auditado'
                          : 'Eliminar pago'
                      }
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#6B7280] hover:border-[#B91C1C]/40 hover:bg-[#FEF2F2] hover:text-[#B91C1C] disabled:opacity-50"
                    >
                      <IconX width={15} height={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
