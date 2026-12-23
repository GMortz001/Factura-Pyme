import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import type {
  LiveTableStatus,
  MenuCategory,
  MenuProduct,
  PizzaConfig,
} from '../types';
import { dispatchPosEventAlert } from '../utils/alerts';
import { DEFAULT_JUICE_FLAVORS } from '../utils/menuTaxonomy';
import { IconHistory, IconUtensils } from './Icons';
import { TableMapGrid } from './TableMapGrid';
import { TableOrderPanel } from './TableOrderPanel';
import { WaiterHistoryPanel } from './WaiterHistoryPanel';

interface WaiterViewProps {
  onConnectionChange: (online: boolean) => void;
}

export function WaiterView({ onConnectionChange }: WaiterViewProps) {
  const [activeTab, setActiveTab] = useState<'MAP' | 'HISTORY'>('MAP');
  const [tables, setTables] = useState<LiveTableStatus[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [products, setProducts] = useState<MenuProduct[]>([]);
  const [pizzaConfig, setPizzaConfig] = useState<PizzaConfig | null>(null);
  const [juiceFlavors, setJuiceFlavors] = useState<readonly string[]>(DEFAULT_JUICE_FLAVORS);
  const [micheladaSurchargeCop, setMicheladaSurchargeCop] = useState(3000);
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const eventCursorRef = useRef<number | null>(null);

  const pollWaiterEvents = useCallback(async () => {
    try {
      const feed =
        eventCursorRef.current === null
          ? await api.getPosEvents('MESERO')
          : await api.getPosEvents('MESERO', eventCursorRef.current);

      if (eventCursorRef.current === null) {
        eventCursorRef.current = feed.latest_event_id;
        return false;
      }

      eventCursorRef.current = Math.max(eventCursorRef.current, feed.latest_event_id);
      for (const ev of feed.events) {
        dispatchPosEventAlert(ev);
      }
      return feed.events.length > 0;
    } catch {
      return false;
    }
  }, []);

  const loadMenu = useCallback(async () => {
    try {
      const menu = await api.getMenu();
      setCategories(menu.categories);
      setProducts(menu.products);
      setPizzaConfig(menu.pizza_config);
      setJuiceFlavors(
        menu.juice_flavors && menu.juice_flavors.length > 0
          ? menu.juice_flavors
          : DEFAULT_JUICE_FLAVORS
      );
      setMicheladaSurchargeCop(menu.michelada_surcharge_cop);
    } catch {
      // Mantiene el último catálogo cargado si falla un refresco
    }
  }, []);

  const loadTables = useCallback(async () => {
    try {
      const res = await api.getTables();
      setTables(res.tables);
      setErrorMsg(null);
      onConnectionChange(true);
    } catch (err) {
      onConnectionChange(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar el estado de las mesas.'
      );
    } finally {
      setLoading(false);
    }
  }, [onConnectionChange]);

  useEffect(() => {
    let active = true;

    api
      .getMenu()
      .then((menu) => {
        if (active) {
          setCategories(menu.categories);
          setProducts(menu.products);
          setPizzaConfig(menu.pizza_config);
          setJuiceFlavors(
            menu.juice_flavors && menu.juice_flavors.length > 0
              ? menu.juice_flavors
              : DEFAULT_JUICE_FLAVORS
          );
          setMicheladaSurchargeCop(menu.michelada_surcharge_cop);
        }
      })
      .catch(() => undefined);

    api
      .getTables()
      .then((res) => {
        if (active) {
          setTables(res.tables);
          setErrorMsg(null);
          setLoading(false);
          onConnectionChange(true);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          onConnectionChange(false);
          setLoading(false);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el estado de las mesas.'
          );
        }
      });

    let pollTimer: number | null = null;
    let clockTimer: number | null = null;

    const stopPolling = (): void => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (clockTimer !== null) window.clearInterval(clockTimer);
      pollTimer = null;
      clockTimer = null;
    };

    const startPolling = (): void => {
      if (document.visibilityState !== 'visible' || pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        void loadTables();
        void pollWaiterEvents();
      }, 4000);
      clockTimer = window.setInterval(() => setNowMs(Date.now()), 1000);
    };

    if (document.visibilityState === 'visible') {
      void pollWaiterEvents();
      startPolling();
    }

    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        void loadTables();
        void pollWaiterEvents();
        startPolling();
      } else {
        stopPolling();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadTables, pollWaiterEvents, onConnectionChange]);

  const selectedTable =
    selectedTableNumber !== null
      ? tables.find((t) => t.table_number === selectedTableNumber) ?? null
      : null;

  useBackHandler(selectedTable !== null, () => setSelectedTableNumber(null));

  return (
    <div className="space-y-4">
      {selectedTable === null && (
        <div className="pos-card inline-flex flex-wrap items-center gap-1 rounded-xl p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('MAP')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'MAP'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconUtensils width={16} height={16} />
            <span>Mapa de Mesas</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('HISTORY')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'HISTORY'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconHistory width={16} height={16} />
            <span>Historial del turno</span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {selectedTable ? (
        <TableOrderPanel
          key={`${selectedTable.table_number}-${selectedTable.session_id ?? 'free'}`}
          table={selectedTable}
          categories={categories}
          products={products}
          pizzaConfig={pizzaConfig}
          juiceFlavors={juiceFlavors}
          micheladaSurchargeCop={micheladaSurchargeCop}
          onClose={() => setSelectedTableNumber(null)}
          onOrderSubmitted={() => {
            void loadTables();
            void loadMenu();
          }}
          onTableTransferred={(result) => {
            setSelectedTableNumber(result.to_table_number);
            void loadTables();
          }}
        />
      ) : activeTab === 'HISTORY' ? (
        <WaiterHistoryPanel />
      ) : (
        <TableMapGrid
          tables={tables}
          nowMs={nowMs}
          loading={loading}
          onRefresh={() => void loadTables()}
          onSelectTable={(t) => {
            setSelectedTableNumber(t.table_number);
            void loadMenu();
          }}
        />
      )}
    </div>
  );
}
