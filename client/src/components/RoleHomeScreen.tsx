import { useState, type ReactNode } from 'react';
import buonaPizzaLogo from '../assets/buona-pizza-logo.jpg';
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
} from '../services/api';
import type { AccessRole } from '../types';
import { isVibrationSupported, unlockAndTestAlerts } from '../utils/alerts';
import {
  IconBell,
  IconChevronRight,
  IconFlame,
  IconLock,
  IconPizza,
  IconReceipt,
  IconSliders,
  IconUtensils,
  IconVolume,
  IconWifi,
} from './Icons';

interface RoleHomeScreenProps {
  isOnline: boolean;
  alertsActive: boolean;
  lockReason?: string | null;
  onAlertsActivated: () => void;
  onApiUrlChanged: () => void;
  onSelectRole: (role: AccessRole) => void;
}

interface RoleCardConfig {
  role: AccessRole;
  title: string;
  scope: string;
  icon: ReactNode;
  requiresPin: boolean;
}

const STAFF_CARDS: readonly RoleCardConfig[] = [
  {
    role: 'MESERO',
    title: 'Mesero',
    scope: 'Mesas, pedidos y entregas.',
    icon: <IconUtensils width={28} height={28} />,
    requiresPin: true,
  },
  {
    role: 'CAJERO',
    title: 'Caja',
    scope: 'Cobros, arqueo y control.',
    icon: <IconReceipt width={28} height={28} />,
    requiresPin: true,
  },
  {
    role: 'PIZZERIA',
    title: 'Pizzería',
    scope: 'Horno, pizzas y comandas · sin PIN.',
    icon: <IconPizza width={28} height={28} />,
    requiresPin: false,
  },
  {
    role: 'COCINA',
    title: 'Cocina',
    scope: 'Platos calientes y bebidas · sin PIN.',
    icon: <IconFlame width={28} height={28} />,
    requiresPin: false,
  },
];

export function RoleHomeScreen({
  isOnline,
  alertsActive,
  lockReason,
  onAlertsActivated,
  onApiUrlChanged,
  onSelectRole,
}: RoleHomeScreenProps) {
  const [testingAlert, setTestingAlert] = useState(false);
  const [showNetworkConfig, setShowNetworkConfig] = useState(false);
  const [urlDraft, setUrlDraft] = useState(() => getConfiguredApiBaseUrl());

  async function handleTestAlerts(): Promise<void> {
    setTestingAlert(true);
    try {
      await unlockAndTestAlerts();
      onAlertsActivated();
    } finally {
      setTimeout(() => setTestingAlert(false), 450);
    }
  }

  function handleSaveUrl(): void {
    setConfiguredApiBaseUrl(urlDraft);
    setShowNetworkConfig(false);
    onApiUrlChanged();
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F5F7] text-[#111827]">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
        <div className="space-y-5 lg:space-y-6">
          {/* Layout de 2 columnas: Marca + Estado a la izquierda; Grilla 2x2 a la derecha */}
          <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12 lg:gap-6">
            {/* Columna izquierda: Logo oficial de Buona Pizza + estado de conexión y audio */}
            <aside className="franchise-card flex flex-col justify-between rounded-2xl p-6 sm:p-7 lg:col-span-4">
              <div className="flex flex-col items-center text-center">
                <div className="relative flex h-40 w-40 items-center justify-center rounded-full border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_28px_-10px_rgba(17,24,39,0.2)] sm:h-44 sm:w-44">
                  <img
                    src={buonaPizzaLogo}
                    alt="Buona Pizza — Una historia llena de sabor"
                    className="h-full w-full rounded-full object-contain"
                  />
                </div>

                <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#111827]">
                  Buona Pizza
                </h1>
                <p className="mt-1 text-xs font-semibold uppercase tracking-[0.14em] text-[#6B7280]">
                  POS · Salón, Horno y Caja
                </p>
              </div>

              <div className="mt-6 space-y-3 border-t border-[#E5E7EB] pt-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827]">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        isOnline ? 'bg-[#1E7E5A]' : 'bg-[#B91C1C]'
                      }`}
                    />
                    {isOnline ? 'En línea' : 'Sin conexión'}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setUrlDraft(getConfiguredApiBaseUrl());
                      setShowNetworkConfig((prev) => !prev);
                    }}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-xs font-semibold text-[#111827] transition hover:bg-[#E5E7EB]"
                  >
                    <IconWifi width={15} height={15} />
                    <span>Red</span>
                  </button>
                </div>

                {showNetworkConfig && (
                  <div className="animate-sheet space-y-2.5 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
                    <p className="text-[11px] font-medium text-[#6B7280]">
                      Servidor local (ej.{' '}
                      <code className="rounded bg-white px-1.5 py-0.5 font-semibold text-[#111827]">
                        http://192.168.1.50:3001
                      </code>
                      )
                    </p>
                    <input
                      type="url"
                      value={urlDraft}
                      onChange={(e) => setUrlDraft(e.target.value)}
                      placeholder="Vacío = servidor local"
                      className="min-h-11 w-full rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#111827] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSaveUrl}
                        className="min-h-11 flex-1 rounded-2xl bg-[#111827] px-4 text-xs font-bold text-white transition hover:bg-[#1F2937]"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowNetworkConfig(false)}
                        className="min-h-11 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
                      >
                        Cerrar
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleTestAlerts()}
                  className={`inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold transition active:scale-[0.98] ${
                    alertsActive
                      ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB]'
                      : 'bg-[#C83E2B] text-white shadow-[0_6px_18px_-6px_rgba(200,62,43,0.45)] hover:bg-[#B03221]'
                  }`}
                >
                  {alertsActive ? (
                    <IconVolume width={18} height={18} className="text-[#1E7E5A]" />
                  ) : (
                    <IconBell width={18} height={18} />
                  )}
                  <span>
                    {testingAlert
                      ? 'Probando alerta...'
                      : alertsActive
                        ? `Sonido${isVibrationSupported() ? ' y vibración' : ''} activos`
                        : 'Activar sonido y vibración'}
                  </span>
                </button>

                {lockReason && (
                  <div className="rounded-2xl border border-[#D97706]/30 bg-[#FEF6E7] px-3.5 py-2.5 text-xs font-semibold text-[#B45309]">
                    {lockReason}
                  </div>
                )}
              </div>
            </aside>

            {/* Columna derecha: Grilla 2x2 de estaciones en blanco puro y escala neutra */}
            <section
              aria-label="Seleccionar puesto de trabajo"
              className="flex flex-col justify-between gap-4 lg:col-span-8"
            >
              <div className="flex items-center justify-between px-1">
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-[#111827] sm:text-xl">
                    Selecciona tu estación
                  </h2>
                  <p className="text-xs font-medium text-[#6B7280] sm:text-sm">
                    Caja y Mesero usan PIN; Cocina y Pizzería son estaciones fijas
                  </p>
                </div>
              </div>

              <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-5">
                {STAFF_CARDS.map((card) => (
                  <button
                    key={card.role}
                    type="button"
                    onClick={() => onSelectRole(card.role)}
                    className="franchise-tile group flex min-h-42 flex-col justify-between rounded-2xl p-6 text-left"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#F3F4F6] text-[#111827] transition group-hover:bg-[#111827] group-hover:text-white">
                        {card.icon}
                      </div>

                      {card.requiresPin ? (
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] transition group-hover:bg-white group-hover:text-[#111827]">
                          <IconLock width={14} height={14} />
                        </span>
                      ) : (
                        <span className="rounded-full border border-[#1B7A56]/25 bg-[#ECF8F2] px-3 py-1 text-[10px] font-bold uppercase text-[#1B7A56]">
                          Acceso directo
                        </span>
                      )}
                    </div>

                    <div className="mt-5 flex items-end justify-between gap-3">
                      <div>
                        <span className="block text-2xl font-extrabold tracking-tight text-[#111827]">
                          {card.title}
                        </span>
                        <span className="mt-1 block text-sm font-medium text-[#6B7280]">
                          {card.scope}
                        </span>
                      </div>

                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B7280] transition group-hover:bg-[#F3F4F6] group-hover:text-[#111827]">
                        <IconChevronRight width={20} height={20} />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* Barra inferior integrada para Gerente / Administración */}
          <button
            type="button"
            onClick={() => onSelectRole('GERENTE')}
            className="franchise-tile group flex min-h-22 w-full flex-col justify-between gap-4 rounded-2xl p-5 text-left sm:flex-row sm:items-center sm:px-7 sm:py-5"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-[#F3F4F6] text-[#111827] transition group-hover:bg-[#111827] group-hover:text-white">
                <IconSliders width={22} height={22} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-lg font-extrabold tracking-tight text-[#111827] sm:text-xl">
                    Gerente / Administración
                  </span>
                  <span className="rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#111827]">
                    Correo y clave
                  </span>
                </div>
                <span className="mt-0.5 block text-sm font-medium text-[#6B7280]">
                  Control de sesiones remotas, PINs por sección y reportes Excel
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 self-end rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-5 py-2.5 text-sm font-bold text-[#111827] transition group-hover:border-[#111827] group-hover:bg-[#111827] group-hover:text-white sm:self-center">
              <IconLock width={14} height={14} />
              <span>Ingresar</span>
              <IconChevronRight width={18} height={18} />
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
