import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type { PrepStatus, WaiterDailyHistoryResponse } from '../types';
import { formatColombiaTime, formatCop } from '../utils/format';
import { IconRefresh, IconSearch } from './Icons';

const ITEM_BADGE: Record<PrepStatus, { label: string; style: string }> = {
  PENDING: {
    label: 'Pendiente',
    style: 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]',
  },
  PREPARING: { label: 'Preparando', style: 'bg-[#FEF6E7] text-[#A85605]' },
  READY: { label: 'Listo', style: 'bg-[#1B7A56] text-white' },
  DELIVERED: { label: 'Entregado', style: 'bg-[#ECF8F2] text-[#1B7A56]' },
  CANCELLED: { label: 'Anulado', style: 'bg-[#FEF2F2] text-[#B91C1C]' },
};

const TABLE_FILTER_OPTIONS: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
];

export function WaiterHistoryPanel() {
  const [selectedDate, setSelectedDate] = useState('');
  const [history, setHistory] = useState<WaiterDailyHistoryResponse | null>(null);
  const [tableFilter, setTableFilter] = useState<number | 'ALL'>('ALL');
  const [searchText, setSearchText] = useState('');
  const [expandedSessionId, setExpandedSessionId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadHistory = useCallback(async (dateParam?: string) => {
    setLoading(true);
    try {
      const res = await api.getWaiterHistory(dateParam || undefined);
      setHistory(res);
      if (!dateParam) setSelectedDate(res.date);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el historial de mesas atendidas.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getWaiterHistory()
      .then((res) => {
        if (active) {
          setHistory(res);
          setSelectedDate(res.date);
          setErrorMsg(null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoading(false);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el historial de mesas atendidas.'
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const filteredSessions = useMemo(() => {
    const list = history?.sessions ?? [];
    const q = searchText.trim().toLowerCase();

    return list.filter((session) => {
      if (tableFilter !== 'ALL' && session.table_number !== tableFilter) return false;
      if (q.length > 0) {
        const openedLabel = formatColombiaTime(session.opened_at);
        const closedLabel = formatColombiaTime(session.closed_at);
        const itemsText = session.items
          .map((i) => `${i.product_name_snapshot} ${i.notes ?? ''}`)
          .join(' ');
        const haystack =
          `${session.table_label} ${openedLabel} ${closedLabel} #${session.session_id} ${itemsText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [history, tableFilter, searchText]);

  return (
    <section className="space-y-4">
      <div className="pos-card space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Historial de mesas atendidas
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Identificado por mesa y hora exacta de llegada
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedDate(next);
                void loadHistory(next);
              }}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void loadHistory(selectedDate)}
              disabled={loading}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50"
            >
              <IconRefresh width={15} height={15} />
              <span>{loading ? '...' : 'Actualizar'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <select
              value={tableFilter === 'ALL' ? 'ALL' : String(tableFilter)}
              onChange={(e) =>
                setTableFilter(
                  e.target.value === 'ALL'
                    ? 'ALL'
                    : Number.parseInt(e.target.value, 10)
                )
              }
              aria-label="Filtrar por mesa"
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:outline-none"
            >
              <option value="ALL">
                Todas las mesas ({history?.total_sessions_count ?? 0})
              </option>
              {TABLE_FILTER_OPTIONS.map((num) => (
                <option key={num} value={String(num)}>
                  {num === 0 ? 'Para Llevar (0)' : `Mesa ${num}`}
                </option>
              ))}
            </select>
          </div>

          <div className="relative sm:col-span-8">
            <IconSearch
              width={16}
              height={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Buscar por hora, mesa o producto..."
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {filteredSessions.length === 0 ? (
        <div className="pos-card rounded-2xl p-10 text-center text-sm font-semibold text-[#6B7280]">
          {loading
            ? 'Cargando historial...'
            : 'No hay mesas atendidas registradas con este filtro.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredSessions.map((session) => {
            const isExpanded = expandedSessionId === session.session_id;
            const isOpen = session.status === 'OPEN';
            const openedTime = formatColombiaTime(session.opened_at);
            const closedTime = session.closed_at
              ? formatColombiaTime(session.closed_at)
              : null;

            return (
              <div key={session.session_id} className="pos-card rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-bold text-[#111827]">
                        {session.table_number === 0
                          ? 'Para Llevar (0)'
                          : session.table_label}{' '}
                        <span className="text-[#C83E2B] tabular-nums">
                          · {openedTime}
                        </span>
                      </h4>

                      <span
                        className={`rounded-lg px-2.5 py-0.5 text-xs font-semibold ${
                          isOpen
                            ? 'bg-[#ECF8F2] text-[#1B7A56]'
                            : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                        }`}
                      >
                        {isOpen ? 'En atención' : `Cerrada ${closedTime ?? ''}`}
                      </span>
                    </div>

                    <p className="text-xs font-medium text-[#6B7280]">
                      {session.rounds_count} ronda(s) · {session.items_count}{' '}
                      producto(s)
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-lg font-bold text-[#111827] tabular-nums">
                      {formatCop(session.total_cop)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSessionId(isExpanded ? null : session.session_id)
                      }
                      className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB]"
                    >
                      {isExpanded ? 'Ocultar' : 'Ver pedidos'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-3 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
                    {session.items.map((item) => {
                      const cancelled = item.prep_status === 'CANCELLED';
                      const badge = ITEM_BADGE[item.prep_status];
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-xs font-semibold text-[#6B7280]">
                                R#{item.batch_number}
                              </span>
                              <p
                                className={`font-semibold ${
                                  cancelled
                                    ? 'text-[#B91C1C] line-through'
                                    : 'text-[#111827]'
                                }`}
                              >
                                {item.quantity}x {item.product_name_snapshot}
                              </p>
                              <span
                                className={`rounded-md px-2 py-0.5 text-xs font-semibold ${badge.style}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            {item.notes && (
                              <p className="text-xs font-medium text-[#C96A09]">
                                Nota: {item.notes}
                              </p>
                            )}
                          </div>

                          <span
                            className={`font-bold tabular-nums ${
                              cancelled
                                ? 'text-[#9CA3AF] line-through'
                                : 'text-[#111827]'
                            }`}
                          >
                            {formatCop(item.subtotal_cop)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
