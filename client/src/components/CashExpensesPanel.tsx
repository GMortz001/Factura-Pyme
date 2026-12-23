import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import {
  DIGITAL_PAYMENT_CHANNELS,
  type CashExpensesListResponse,
  type DigitalPaymentChannel,
  type ExpenseSourceMethod,
} from '../types';
import {
  formatColombiaTime,
  formatCop,
  formatCopInput,
  formatPaymentMethodLabel,
} from '../utils/format';
import { IconPlus, IconRefresh, IconX } from './Icons';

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

interface CashExpensesPanelProps {
  onChanged?: () => void;
}

export function CashExpensesPanel({ onChanged }: CashExpensesPanelProps) {
  const [data, setData] = useState<CashExpensesListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceMethod, setSourceMethod] = useState<ExpenseSourceMethod>('EFECTIVO');
  const [paymentChannel, setPaymentChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [description, setDescription] = useState('');
  const [amountText, setAmountText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const loadExpenses = useCallback(async () => {
    try {
      const res = await api.getExpenses();
      setData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar los gastos.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getExpenses()
      .then((res) => {
        if (!active) return;
        setData(res);
        setErrorMsg(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudieron cargar los gastos.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const amountCop = parsePositiveInt(amountText);
  const canSubmit = description.trim().length >= 2 && amountCop > 0 && !submitting;

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await api.createExpense({
        description: description.trim(),
        amountCop,
        category: 'GASTO_HORMIGA',
        sourceMethod,
        paymentChannel:
          sourceMethod === 'PAGO_DIGITAL' && paymentChannel
            ? paymentChannel
            : undefined,
      });
      setDescription('');
      setAmountText('');
      await loadExpenses();
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo registrar el gasto.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleDelete(expenseId: number): Promise<void> {
    setDeletingId(expenseId);
    setErrorMsg(null);
    try {
      await api.deleteExpense(expenseId);
      await loadExpenses();
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo eliminar el gasto.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Formulario rápido de registro */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="pos-card space-y-4 rounded-2xl p-4 sm:p-5 lg:col-span-5"
      >
        <div className="border-b border-[#E5E7EB] pb-3">
          <h3 className="text-base font-bold text-[#111827]">
            Registrar gasto de caja (Hormiga)
          </h3>
          <p className="text-xs font-medium text-[#6B7280]">
            Anota compras pequeñas o salidas menores; si salen en efectivo se descuentan
            automáticamente del cuadre del cajón.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Descripción del gasto hormiga
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Ej: Jabones vendedor ambulante, bolsas, hielo..."
            maxLength={160}
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Valor en COP
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={formatCopInput(amountText)}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="Ej: 15.000"
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-lg font-bold text-[#111827] tabular-nums placeholder:font-medium placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            ¿De dónde salió el dinero?
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {SOURCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceMethod(opt.id)}
                className={`min-h-11 rounded-xl border px-3 text-xs font-bold transition ${
                  sourceMethod === opt.id
                    ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#1B7A56]'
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

        {errorMsg && (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
        >
          <IconPlus width={16} height={16} />
          <span>
            {submitting
              ? 'Guardando...'
              : amountCop > 0
                ? `Registrar gasto (${formatCop(amountCop)})`
                : 'Registrar gasto'}
          </span>
        </button>
      </form>

      {/* Listado de gastos de la jornada */}
      <div className="pos-card space-y-4 rounded-2xl p-4 sm:p-5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Salidas de la jornada
              {data?.shift ? ` · ${data.shift.business_date}` : ''}
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Total:{' '}
              <strong className="text-[#111827] tabular-nums">
                {formatCop(data?.total_expenses_cop ?? 0)}
              </strong>
              {' · '}De efectivo en caja:{' '}
              <strong className="text-[#B91C1C] tabular-nums">
                {formatCop(data?.cash_expenses_cop ?? 0)}
              </strong>
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadExpenses()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB]"
          >
            <IconRefresh width={14} height={14} />
            <span>Actualizar</span>
          </button>
        </div>

        {loading ? (
          <div className="rounded-xl bg-[#F3F4F6] py-10 text-center text-sm font-semibold text-[#6B7280]">
            Cargando gastos...
          </div>
        ) : !data || data.expenses.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-10 text-center text-sm font-semibold text-[#6B7280]">
            No hay gastos hormiga registrados en esta jornada.
          </div>
        ) : (
          <div className="space-y-2">
            {data.expenses.map((exp) => {
              const sourceLabel =
                exp.source_method === 'EFECTIVO'
                  ? 'Efectivo caja'
                  : formatPaymentMethodLabel(exp.source_method, exp.payment_channel);
              return (
                <div
                  key={exp.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-bold text-[#6B7280]">
                        Gasto hormiga
                      </span>
                      <span className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#111827]">
                        {sourceLabel}
                      </span>
                      <span className="text-xs font-medium text-[#6B7280] tabular-nums">
                        {formatColombiaTime(exp.created_at)}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-[#111827]">{exp.description}</p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-base font-bold text-[#B91C1C] tabular-nums">
                      −{formatCop(exp.amount_cop)}
                    </span>
                    <button
                      type="button"
                      disabled={deletingId === exp.id}
                      onClick={() => void handleDelete(exp.id)}
                      aria-label="Eliminar gasto"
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
