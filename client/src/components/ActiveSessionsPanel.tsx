import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import {
  ROLE_LABELS,
  type DeviceRole,
  type SectionSessionRecord,
  type SectionSessionsResponse,
} from '../types';
import { formatColombiaTime, formatElapsedDuration } from '../utils/format';
import { IconCheck, IconClock, IconPower, IconRefresh } from './Icons';

const SECTION_ROLES: readonly DeviceRole[] = [
  'MESERO',
  'PIZZERIA',
  'COCINA',
  'CAJERO',
];

export function ActiveSessionsPanel() {
  const [data, setData] = useState<SectionSessionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);
  const [busyRole, setBusyRole] = useState<DeviceRole | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadSessions = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getSectionSessions();
      setData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar las sesiones activas.'
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getSectionSessions()
      .then((res) => {
        if (!active) return;
        setData(res);
        setErrorMsg(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar las sesiones activas.'
        );
        setLoading(false);
      });
    const poll = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadSessions(true);
    }, 5000);
    const clock = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setNowMs(Date.now());
    }, 1000);
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        void loadSessions(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadSessions]);

  async function handleCloseSingle(session: SectionSessionRecord): Promise<void> {
    if (busySessionId !== null) return;
    setBusySessionId(session.id);
    setNotice(null);
    setErrorMsg(null);
    try {
      await api.closeSectionSessionRemotely(session.id);
      setNotice(
        `Sesión de ${ROLE_LABELS[session.section_role]} (${session.device_info}) cerrada remotamente.`
      );
      await loadSessions(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cerrar la sesión remota.'
      );
    } finally {
      setBusySessionId(null);
    }
  }

  async function handleCloseRole(role: DeviceRole): Promise<void> {
    if (busyRole !== null) return;
    setBusyRole(role);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await api.closeAllSectionSessions(role);
      setNotice(
        `Se cerraron ${res.closed_count} sesión(es) activa(s) de ${ROLE_LABELS[role]}.`
      );
      await loadSessions(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron cerrar las sesiones de la sección.'
      );
    } finally {
      setBusyRole(null);
    }
  }

  const activeSessions = data?.active_sessions ?? [];
  const closedSessions = data?.recent_closed_sessions ?? [];
  const countsByRole = data?.active_counts_by_role ?? {
    MESERO: 0,
    PIZZERIA: 0,
    COCINA: 0,
    CAJERO: 0,
  };

  return (
    <div className="space-y-4">
      {/* Resumen por sección con botón de cierre masivo */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {SECTION_ROLES.map((role) => {
          const count = countsByRole[role] ?? 0;
          const isConnected = count > 0;
          return (
            <div
              key={role}
              className={`pos-card flex flex-col justify-between gap-3 rounded-xl p-4 ${
                isConnected ? 'border-[#1E7E5A]/40' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                    {ROLE_LABELS[role]}
                  </span>
                  <p className="mt-1 text-2xl font-extrabold text-[#111827] tabular-nums">
                    {count}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    isConnected
                      ? 'bg-[#ECF8F2] text-[#1E7E5A]'
                      : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isConnected ? 'bg-[#1E7E5A]' : 'bg-[#9CA3AF]'
                    }`}
                  />
                  {isConnected ? 'Conectado' : 'Sin sesión'}
                </span>
              </div>

              {isConnected && (
                <button
                  type="button"
                  disabled={busyRole === role}
                  onClick={() => void handleCloseRole(role)}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 text-xs font-bold text-[#B91C1C] transition hover:bg-[#FEE2E2] disabled:opacity-50"
                >
                  <IconPower width={14} height={14} />
                  <span>
                    {busyRole === role
                      ? 'Cerrando...'
                      : `Cerrar todas (${count})`}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Lista en vivo de sesiones activas */}
      <div className="pos-card space-y-4 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Dispositivos conectados ahora ({activeSessions.length})
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Al pulsar «Cerrar sesión remota», el token se invalida al instante y el
              dispositivo vuelve a la pantalla de PIN.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadSessions(false)}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-bold text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50"
          >
            <IconRefresh width={14} height={14} />
            <span>{loading ? 'Actualizando...' : 'Actualizar'}</span>
          </button>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-[#1E7E5A]/30 bg-[#ECF8F2] px-3.5 py-2 text-xs font-semibold text-[#1E7E5A]">
            <IconCheck width={14} height={14} />
            <span>{notice}</span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        {activeSessions.length === 0 ? (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-8 text-center">
            <p className="text-sm font-bold text-[#111827]">
              No hay sesiones operativas activas en este momento
            </p>
            <p className="mt-1 text-xs font-medium text-[#6B7280]">
              Cuando un trabajador ingrese con el PIN de Mesero, Pizzería, Cocina o Caja
              aparecerá aquí en tiempo real.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeSessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-[#111827] px-2.5 py-1 text-xs font-bold text-white">
                      {ROLE_LABELS[session.section_role]}
                    </span>
                    <span className="text-sm font-bold text-[#111827]">
                      {session.device_info}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ECF8F2] px-2.5 py-0.5 text-[11px] font-bold text-[#1E7E5A]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#1E7E5A]" />
                      Activa
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[#6B7280] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <IconClock width={13} height={13} />
                      Ingreso:{' '}
                      <strong className="text-[#111827]">
                        {formatColombiaTime(session.entered_at)}
                      </strong>
                    </span>
                    <span>
                      Duración activa:{' '}
                      <strong className="text-[#1E7E5A]">
                        {formatElapsedDuration(session.entered_at, nowMs)}
                      </strong>
                    </span>
                    <span>
                      Última actividad: {formatColombiaTime(session.last_seen_at)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busySessionId === session.id}
                  onClick={() => void handleCloseSingle(session)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 text-xs font-bold text-white transition hover:bg-[#991B1B] disabled:opacity-50"
                >
                  <IconPower width={15} height={15} />
                  <span>
                    {busySessionId === session.id
                      ? 'Cerrando...'
                      : 'Cerrar sesión remota'}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Historial reciente de sesiones cerradas */}
      {closedSessions.length > 0 && (
        <div className="pos-card space-y-3 rounded-xl p-4 sm:p-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Últimas sesiones cerradas ({closedSessions.length})
          </h4>
          <div className="divide-y divide-[#E5E7EB]">
            {closedSessions.slice(0, 10).map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 font-bold text-[#111827]">
                    {ROLE_LABELS[session.section_role]}
                  </span>
                  <span className="font-semibold text-[#111827]">
                    {session.device_info}
                  </span>
                  {session.closed_by && (
                    <span className="text-[#6B7280]">
                      ·{' '}
                      {session.closed_by.startsWith('remoto:')
                        ? `Cerrada por ${session.closed_by.replace('remoto:', '')}`
                        : 'Cierre manual del puesto'}
                    </span>
                  )}
                </div>
                <span className="font-medium text-[#6B7280] tabular-nums">
                  {formatColombiaTime(session.entered_at)} →{' '}
                  {formatColombiaTime(session.closed_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
