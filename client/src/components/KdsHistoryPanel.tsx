import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type {
  KdsHistoryItem,
  KdsStationHistoryResponse,
  Station,
} from '../types';
import { formatColombiaTime } from '../utils/format';
import {
  IconChevronLeft,
  IconChevronRight,
  IconRefresh,
  IconSearch,
} from './Icons';

interface KdsHistoryPanelProps {
  station: Station;
}

interface TableHistoryGroup {
  tableNumber: number;
  tableLabel: string;
  dispatchedUnits: number;
  cancelledUnits: number;
  roundsCount: number;
  latestCompletedAt: string;
  items: KdsHistoryItem[];
}

export function KdsHistoryPanel({ station }: KdsHistoryPanelProps) {
  const [history, setHistory] = useState<KdsStationHistoryResponse | null>(null);
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'DISPATCHED' | 'CANCELLED'
  >('ALL');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getKdsHistory(station);
      setHistory(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo consultar el historial.'
      );
    } finally {
      setLoading(false);
    }
  }, [station]);

  useEffect(() => {
    let active = true;
    api
      .getKdsHistory(station)
      .then((res) => {
        if (active) {
          setHistory(res);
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
              : 'No se pudo consultar el historial.'
          );
        }
      });

    return () => {
      active = false;
    };
  }, [station]);

  const tableGroups = useMemo((): TableHistoryGroup[] => {
    const items = history?.items ?? [];
    const q = searchText.trim().toLowerCase();

    const matchingItems = items.filter((item) => {
      if (statusFilter === 'DISPATCHED' && item.prep_status === 'CANCELLED') {
        return false;
      }
      if (statusFilter === 'CANCELLED' && item.prep_status !== 'CANCELLED') {
        return false;
      }
      return true;
    });

    const byTable = new Map<
      number,
      {
        tableNumber: number;
        tableLabel: string;
        dispatchedUnits: number;
        cancelledUnits: number;
        batchIds: Set<number>;
        latestCompletedAt: string;
        items: KdsHistoryItem[];
      }
    >();

    for (const item of matchingItems) {
      let entry = byTable.get(item.table_number);
      if (!entry) {
        entry = {
          tableNumber: item.table_number,
          tableLabel:
            item.table_number === 0
              ? 'Para Llevar (0)'
              : item.table_label ||
                (item.table_number >= 14
                  ? `Mesa ${item.table_number}+`
                  : `Mesa ${item.table_number}`),
          dispatchedUnits: 0,
          cancelledUnits: 0,
          batchIds: new Set<number>(),
          latestCompletedAt: item.completed_at,
          items: [],
        };
        byTable.set(item.table_number, entry);
      }

      if (item.prep_status === 'CANCELLED') {
        entry.cancelledUnits += item.quantity;
      } else {
        entry.dispatchedUnits += item.quantity;
      }

      entry.batchIds.add(item.batch_id);
      if (item.completed_at > entry.latestCompletedAt) {
        entry.latestCompletedAt = item.completed_at;
      }
      entry.items.push(item);
    }

    return Array.from(byTable.values())
      .map((entry) => ({
        tableNumber: entry.tableNumber,
        tableLabel: entry.tableLabel,
        dispatchedUnits: entry.dispatchedUnits,
        cancelledUnits: entry.cancelledUnits,
        roundsCount: entry.batchIds.size,
        latestCompletedAt: entry.latestCompletedAt,
        items: entry.items,
      }))
      .filter((group) => {
        if (q.length === 0) return true;
        if (group.tableLabel.toLowerCase().includes(q)) return true;
        return group.items.some((i) =>
          `${i.product_name_snapshot} ${i.notes ?? ''}`.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.latestCompletedAt.localeCompare(a.latestCompletedAt));
  }, [history, searchText, statusFilter]);

  const activeGroup =
    selectedTableNumber !== null
      ? tableGroups.find((g) => g.tableNumber === selectedTableNumber) ?? null
      : null;

  return (
    <div className="space-y-4">
      <div className="pos-card space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-4 py-2">
              <span className="block text-xs font-semibold text-[#1B7A56]">
                Despachados hoy
              </span>
              <span className="text-xl font-bold text-[#111827] tabular-nums">
                {history?.dispatched_units_count ?? 0}
              </span>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 py-2">
              <span className="block text-xs font-semibold text-[#6B7280]">
                Mesas en historial
              </span>
              <span className="text-xl font-bold text-[#111827] tabular-nums">
                {tableGroups.length}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void refreshHistory()}
            disabled={loading}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50"
          >
            <IconRefresh width={15} height={15} />
            <span>{loading ? 'Actualizando...' : 'Actualizar'}</span>
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <IconSearch
              width={16}
              height={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Buscar mesa o producto..."
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex gap-1.5">
            {(
              [
                { id: 'ALL', label: 'Todos' },
                { id: 'DISPATCHED', label: 'Despachados' },
                { id: 'CANCELLED', label: 'Anulados' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`min-h-12 rounded-xl px-3.5 text-xs font-semibold transition sm:text-sm ${
                  statusFilter === opt.id
                    ? 'bg-[#111827] text-white'
                    : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {activeGroup ? (
        <div className="space-y-3">
          <div className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedTableNumber(null)}
                className="inline-flex min-h-12 items-center gap-1 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB]"
              >
                <IconChevronLeft width={16} height={16} />
                <span>Mesas</span>
              </button>
              <div>
                <h3 className="text-lg font-bold text-[#111827]">
                  {activeGroup.tableLabel}
                </h3>
                <p className="text-xs font-medium text-[#6B7280] tabular-nums">
                  {activeGroup.dispatchedUnits} pedido(s) · {activeGroup.roundsCount}{' '}
                  ronda(s)
                </p>
              </div>
            </div>

            <span className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-3 py-1.5 text-xs font-semibold text-[#6B7280] tabular-nums">
              Última salida: {formatColombiaTime(activeGroup.latestCompletedAt)}
            </span>
          </div>

          <div className="space-y-2">
            {activeGroup.items.map((item) => {
              const isCancelled = item.prep_status === 'CANCELLED';
              const isDelivered = item.prep_status === 'DELIVERED';

              return (
                <div
                  key={item.id}
                  className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#6B7280] tabular-nums">
                      <span className="rounded border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 font-semibold text-[#111827]">
                        Ronda #{item.batch_number}
                      </span>
                      <span>
                        {formatColombiaTime(item.ordered_at)} →{' '}
                        <strong className="font-semibold text-[#111827]">
                          {formatColombiaTime(item.completed_at)}
                        </strong>
                      </span>
                    </div>

                    <p
                      className={`text-sm font-bold sm:text-base ${
                        isCancelled
                          ? 'text-[#B91C1C] line-through'
                          : 'text-[#111827]'
                      }`}
                    >
                      {item.quantity}x {item.product_name_snapshot}
                    </p>

                    {item.notes && (
                      <p className="text-xs font-medium text-[#C96A09] sm:text-sm">
                        Nota: {item.notes}
                      </p>
                    )}

                    {isCancelled && item.cancel_reason && (
                      <p className="text-xs font-semibold text-[#B91C1C]">
                        Motivo: {item.cancel_reason}
                      </p>
                    )}
                  </div>

                  <span
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      isCancelled
                        ? 'bg-[#FEF2F2] text-[#B91C1C]'
                        : isDelivered
                          ? 'bg-[#ECF8F2] text-[#1B7A56]'
                          : 'bg-[#1B7A56] text-white'
                    }`}
                  >
                    {isCancelled
                      ? 'Anulado'
                      : isDelivered
                        ? 'Entregado'
                        : 'Despachado'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : tableGroups.length === 0 ? (
        <div className="pos-card rounded-2xl p-12 text-center text-sm font-semibold text-[#6B7280]">
          {loading
            ? 'Cargando historial...'
            : 'No hay registros en el historial del turno.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {tableGroups.map((group) => (
            <button
              key={group.tableNumber}
              type="button"
              onClick={() => setSelectedTableNumber(group.tableNumber)}
              className="pos-card group flex min-h-28 flex-col justify-between rounded-xl p-4 text-left transition hover:border-[#111827]/35 active:scale-[0.99]"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-lg font-bold text-[#111827]">
                    {group.tableLabel}
                  </h4>
                  <p className="mt-0.5 text-xs font-medium text-[#6B7280] tabular-nums">
                    Última salida: {formatColombiaTime(group.latestCompletedAt)}
                  </p>
                </div>

                <span className="rounded-lg bg-[#ECF8F2] px-2.5 py-1 text-xs font-bold text-[#1B7A56] tabular-nums">
                  {group.dispatchedUnits}{' '}
                  {group.dispatchedUnits === 1 ? 'pedido' : 'pedidos'}
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[#E5E7EB] pt-2.5 text-xs font-semibold">
                <span className="text-[#6B7280]">{group.roundsCount} ronda(s)</span>
                <span className="inline-flex items-center gap-0.5 text-[#111827]">
                  <span>Ver detalle</span>
                  <IconChevronRight width={14} height={14} />
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
