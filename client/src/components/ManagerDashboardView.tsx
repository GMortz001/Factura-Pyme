import { useState } from 'react';
import type { ManagementUser } from '../types';
import { ActiveSessionsPanel } from './ActiveSessionsPanel';
import { AdminUsersPanel } from './AdminUsersPanel';
import {
  IconCloudUpload,
  IconKey,
  IconPower,
  IconShield,
  IconUsers,
} from './Icons';
import { ManagerReportsDrivePanel } from './ManagerReportsDrivePanel';
import { SectionPinsPanel } from './SectionPinsPanel';

interface ManagerDashboardViewProps {
  currentUser: ManagementUser;
}

type ManagerTab = 'SESSIONS' | 'PINS' | 'REPORTS' | 'USERS';

export function ManagerDashboardView({ currentUser }: ManagerDashboardViewProps) {
  const [activeTab, setActiveTab] = useState<ManagerTab>('SESSIONS');
  const isAdmin = currentUser.role === 'admin';

  return (
    <section className="space-y-4">
      {/* Encabezado de Gerencia / Administración */}
      <div className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#111827] text-white">
            <IconShield width={20} height={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-extrabold tracking-tight text-[#111827]">
                Panel de Gerencia y Control
              </h2>
              <span className="rounded-full bg-[#111827] px-2.5 py-0.5 text-[11px] font-bold text-white">
                {isAdmin ? 'Administrador' : 'Gerente'}
              </span>
            </div>
            <p className="text-xs font-medium text-[#6B7280]">
              {currentUser.full_name} · {currentUser.email}
            </p>
          </div>
        </div>

        {/* Sub-navegación de módulos de Gerencia */}
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('SESSIONS')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition sm:text-sm ${
              activeTab === 'SESSIONS'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-white hover:text-[#111827]'
            }`}
          >
            <IconPower width={15} height={15} />
            <span>Sesiones activas</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('PINS')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition sm:text-sm ${
              activeTab === 'PINS'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-white hover:text-[#111827]'
            }`}
          >
            <IconKey width={15} height={15} />
            <span>PINs por sección</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('REPORTS')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition sm:text-sm ${
              activeTab === 'REPORTS'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-white hover:text-[#111827]'
            }`}
          >
            <IconCloudUpload width={15} height={15} />
            <span>Reportes y Drive</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('USERS')}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition sm:text-sm ${
                activeTab === 'USERS'
                  ? 'bg-[#111827] text-white'
                  : 'text-[#6B7280] hover:bg-white hover:text-[#111827]'
              }`}
            >
              <IconUsers width={15} height={15} />
              <span>Cuentas</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'SESSIONS' && <ActiveSessionsPanel />}
      {activeTab === 'PINS' && <SectionPinsPanel />}
      {activeTab === 'REPORTS' && <ManagerReportsDrivePanel />}
      {activeTab === 'USERS' && isAdmin && (
        <AdminUsersPanel currentUserId={currentUser.id} />
      )}
    </section>
  );
}
