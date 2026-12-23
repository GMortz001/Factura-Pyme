import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type {
  CashierShiftHistoryResponse,
  ClosedSessionHistoryEntry,
} from '../types';
import {
  formatColombiaTime,
  formatCop,
  formatPaymentMethodLabel,
} from '../utils/format';
import { IconReceipt, IconRefresh, IconSearch } from './Icons';
import { InvoicePreviewModal } from './InvoicePreviewModal';

export function CashierHistoryPanel() {
  const [selectedDate, setSelectedDate] = useState('');
  const [history, setHistory] = useState<CashierShiftHistoryResponse | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<number | null>(null);
  const [ticketEntry, setTicketEntry] = useState<ClosedSessionHistoryEntry | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadHistory = useCallback(async (dateParam?: string) => {
    setLoading(true);
    try {
      const res = await api.getCashierHistory(dateParam || undefined);
      setHistory(res);
      if (!dateParam) setSelectedDate(res.date);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar el historial.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getCashierHistory()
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
            err instanceof Error ? err.message : 'No se pudo cargar el historial.'
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const filteredSessions = useMemo(() => {
    const list = history?.closed_sessions ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (q.length === 0) return list;
    return list.filter((entry) => {
      const itemsText = entry.items
        .map((i) => `${i.product_name_snapshot} ${i.notes ?? ''}`)
        .join(' ');
      const methodsText = entry.payments
        .map((p) => `${p.method} ${formatPaymentMethodLabel(p.method, p.payment_channel)}`)
        .join(' ');
      return `${entry.table_label} #${entry.session_id} ${itemsText} ${methodsText}`
        .toLowerCase()
        .includes(q);
    });
  }, [history, searchQuery]);

  return (
    <div className="space-y-4">
      <div className="pos-card space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Historial del turno
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Cuentas cobradas y registro de anulaciones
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

        <div className="relative">
          <IconSearch
            width={16}
            height={16}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por mesa, producto o medio de pago..."
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      <div className="space-y-2.5">
        <h4 className="px-1 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
          Cuentas cobradas ({filteredSessions.length})
        </h4>

        {filteredSessions.length === 0 ? (
          <div className="pos-card rounded-2xl p-10 text-center text-sm font-semibold text-[#6B7280]">
            {loading
              ? 'Consultando cuentas...'
              : 'No hay cuentas cerradas para esta fecha.'}
          </div>
        ) : (
          filteredSessions.map((entry) => {
            const isExpanded = expandedSessionId === entry.session_id;
            const totalChange = entry.payments.reduce(
              (sum, p) => sum + p.change_cop,
              0
            );

            return (
              <div key={entry.session_id} className="pos-card rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-[#111827] px-2.5 py-0.5 text-xs font-bold text-white">
                        {entry.table_number === 0
                          ? 'Para Llevar (0)'
                          : entry.table_label}
                      </span>
                      {typeof entry.ticket_number === 'number' && entry.ticket_number > 0 && (
                        <span className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 text-xs font-bold text-[#111827] tabular-nums">
                          Ticket #{String(entry.ticket_number).padStart(4, '0')}
                        </span>
                      )}
                      <span className="text-xs font-medium text-[#6B7280] tabular-nums">
                        {formatColombiaTime(entry.opened_at)} →{' '}
                        <strong className="font-semibold text-[#111827]">
                          {formatColombiaTime(entry.closed_at)}
                        </strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {entry.payments.map((pay) => (
                        <span
                          key={pay.id}
                          className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-semibold text-[#111827] tabular-nums"
                        >
                          {formatPaymentMethodLabel(pay.method, pay.payment_channel)}:{' '}
                          {formatCop(pay.amount_cop)}
                        </span>
                      ))}
                      {totalChange > 0 && (
                        <span className="rounded-lg bg-[#ECF8F2] px-2.5 py-0.5 text-xs font-semibold text-[#1B7A56] tabular-nums">
                          Devuelta: {formatCop(totalChange)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold text-[#111827] tabular-nums">
                      {formatCop(entry.total_cop)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTicketEntry(entry)}
                      className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-bold text-[#111827] hover:border-[#111827]/40"
                    >
                      <IconReceipt width={14} height={14} />
                      <span>Ticket</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSessionId(isExpanded ? null : entry.session_id)
                      }
                      className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB]"
                    >
                      {isExpanded
                        ? 'Ocultar'
                        : `Ver ítems (${entry.items.length})`}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-3 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
                    {entry.items.map((item) => {
                      const cancelled = item.prep_status === 'CANCELLED';
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                        >
                          <div>
                            <p
                              className={`font-semibold ${
                                cancelled
                                  ? 'text-[#B91C1C] line-through'
                                  : 'text-[#111827]'
                              }`}
                            >
                              {item.quantity}x {item.product_name_snapshot}
                            </p>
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
          })
        )}
      </div>

      {history && history.cancellations.length > 0 && (
        <div className="space-y-2">
          <h4 className="px-1 text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
            Anulaciones registradas ({history.cancellations.length})
          </h4>
          {history.cancellations.map((cancel) => (
            <div
              key={cancel.id}
              className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-xl border-l-4 border-l-[#B91C1C] p-3.5"
            >
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-[#6B7280] tabular-nums">
                  {cancel.table_label} · {formatColombiaTime(cancel.created_at)}
                </p>
                <p className="text-sm font-bold text-[#111827]">
                  {cancel.quantity}x {cancel.product_name_snapshot}
                </p>
                <p className="text-xs font-semibold text-[#B91C1C]">
                  Motivo: {cancel.reason}
                </p>
              </div>

              <span className="text-base font-bold text-[#B91C1C] tabular-nums">
                −{formatCop(cancel.subtotal_cop)}
              </span>
            </div>
          ))}
        </div>
      )}
      {ticketEntry && (
        <InvoicePreviewModal
          sessionId={ticketEntry.session_id}
          ticketNumber={ticketEntry.ticket_number}
          tableLabel={
            ticketEntry.table_number === 0
              ? 'Para Llevar (0)'
              : ticketEntry.table_label
          }
          openedAt={ticketEntry.opened_at}
          closedAt={ticketEntry.closed_at}
          items={ticketEntry.items}
          payments={ticketEntry.payments}
          initialServiceTipCop={ticketEntry.service_tip_cop ?? 0}
          isPaid
          onClose={() => setTicketEntry(null)}
        />
      )}
    </div>
  );
}
