import { useState } from 'react';
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
} from '../services/api';
import {
  ROLE_LABELS,
  type AccessRole,
  type AppView,
  type ManagementUser,
} from '../types';
import { isVibrationSupported, unlockAndTestAlerts } from '../utils/alerts';
import {
  IconBell,
  IconFlame,
  IconLock,
  IconPizza,
  IconReceipt,
  IconShield,
  IconUtensils,
  IconVolume,
  IconWifi,
} from './Icons';

interface TopBarProps {
  loggedInRole: AccessRole;
  managerUser?: ManagementUser | null;
  activeView: AppView;
  onChangeManagerView: (view: AppView) => void;
  onExitToHome: () => void;
  isOnline: boolean;
  alertsActive: boolean;
  onAlertsActivated: () => void;
  onApiUrlChanged: () => void;
}

const MANAGER_VIEWS: ReadonlyArray<{
  id: AppView;
  label: string;
  icon: typeof IconUtensils;
}> = [
  { id: 'GERENCIA', label: 'Gerencia', icon: IconShield },
  { id: 'MESERO', label: 'Mesero', icon: IconUtensils },
  { id: 'PIZZERIA', label: 'Pizzería', icon: IconPizza },
  { id: 'COCINA', label: 'Cocina', icon: IconFlame },
  { id: 'CAJERO', label: 'Caja', icon: IconReceipt },
];

export function TopBar({
  loggedInRole,
  managerUser,
  activeView,
  onChangeManagerView,
  onExitToHome,
  isOnline,
  alertsActive,
  onAlertsActivated,
  onApiUrlChanged,
}: TopBarProps) {
  const [testingAlert, setTestingAlert] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlDraft, setServerUrlDraft] = useState(() => getConfiguredApiBaseUrl());

  const isManager = loggedInRole === 'GERENTE';

  async function handleActivateAlerts(): Promise<void> {
    setTestingAlert(true);
    try {
      await unlockAndTestAlerts();
      onAlertsActivated();
    } finally {
      setTimeout(() => setTestingAlert(false), 450);
    }
  }

  function handleSaveServerUrl(): void {
    setConfiguredApiBaseUrl(serverUrlDraft);
    setShowServerConfig(false);
    onApiUrlChanged();
  }

  const roleBadgeLabel = isManager
    ? `${managerUser?.role === 'admin' ? 'Admin' : 'Gerente'}${
        managerUser?.full_name ? ` · ${managerUser.full_name}` : ''
      }`
    : activeView === 'GERENCIA'
      ? 'Gerencia'
      : ROLE_LABELS[activeView];

  return (
    <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl flex-col gap-2.5 px-3 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#111827] text-sm font-extrabold text-white">
              BP
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold tracking-tight text-[#111827]">
                  Buona Pizza
                </span>
                <span
                  className={`rounded-full px-3 py-0.5 text-xs font-bold ${
                    isManager
                      ? 'bg-[#111827] text-white'
                      : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#111827]'
                  }`}
                >
                  {roleBadgeLabel}
                </span>
              </div>

              <div className="mt-0.5 flex items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#6B7280]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isOnline ? 'bg-[#1E7E5A]' : 'bg-[#B91C1C]'
                    }`}
                  />
                  {isOnline ? 'En línea' : 'Sin conexión'}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    setServerUrlDraft(getConfiguredApiBaseUrl());
                    setShowServerConfig((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-[#6B7280] hover:text-[#111827]"
                >
                  <IconWifi width={13} height={13} />
                  <span>Red</span>
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(activeView === 'PIZZERIA' ||
              activeView === 'COCINA' ||
              (!isManager && !alertsActive)) && (
              <button
                type="button"
                onClick={() => void handleActivateAlerts()}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition active:scale-[0.98] sm:text-sm ${
                  alertsActive
                    ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB]'
                    : 'bg-[#C83E2B] text-white hover:bg-[#B03221]'
                }`}
              >
                {alertsActive ? (
                  <IconVolume width={16} height={16} className="text-[#1E7E5A]" />
                ) : (
                  <IconBell width={16} height={16} />
                )}
                <span>
                  {testingAlert
                    ? 'Probando...'
                    : alertsActive
                      ? `Audio${isVibrationSupported() ? ' y vib.' : ''} OK`
                      : 'Activar sonido'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onExitToHome}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-xs font-semibold text-[#111827] transition hover:bg-[#E5E7EB] sm:text-sm"
            >
              <IconLock width={14} height={14} />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>

        {/* Selector de Gerencia + 4 módulos operativos exclusivo para Admin/Gerente */}
        {isManager && (
          <nav
            aria-label="Módulos de Gerente"
            className="grid grid-cols-5 gap-1.5 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-1"
          >
            {MANAGER_VIEWS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeManagerView(item.id)}
                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition sm:text-sm ${
                    active
                      ? 'bg-[#111827] text-white shadow-sm'
                      : 'text-[#6B7280] hover:bg-white hover:text-[#111827]'
                  }`}
                >
                  <Icon width={15} height={15} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {showServerConfig && (
          <div className="animate-sheet rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3 text-xs">
            <p className="mb-2 font-medium text-[#6B7280]">
              URL del servidor local (vacío usa proxy local):
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                value={serverUrlDraft}
                onChange={(e) => setServerUrlDraft(e.target.value)}
                placeholder="http://192.168.1.50:3001"
                className="min-h-11 flex-1 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#111827] focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSaveServerUrl}
                  className="min-h-11 rounded-2xl bg-[#111827] px-4 text-sm font-semibold text-white hover:bg-[#1F2937]"
                >
                  Guardar
                </button>
                <button
                  type="button"
                  onClick={() => setShowServerConfig(false)}
                  className="min-h-11 rounded-2xl border border-[#E5E7EB] bg-white px-3.5 text-sm font-semibold text-[#6B7280] hover:text-[#111827]"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
