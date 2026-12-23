import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import {
  ROLE_LABELS,
  type DeviceRole,
  type SectionPinOverview,
} from '../types';
import { formatColombiaTime } from '../utils/format';
import {
  IconCheck,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconKey,
  IconRefresh,
} from './Icons';

export function SectionPinsPanel() {
  const [pins, setPins] = useState<SectionPinOverview[]>([]);
  const [loading, setLoading] = useState(true);
  // Los PINs revelados solo viven en memoria temporal del componente (nunca en localStorage)
  const [revealedPins, setRevealedPins] = useState<Partial<Record<DeviceRole, string>>>({});
  const [busyRole, setBusyRole] = useState<DeviceRole | null>(null);
  const [copiedRole, setCopiedRole] = useState<DeviceRole | null>(null);
  const [customPinRole, setCustomPinRole] = useState<DeviceRole | null>(null);
  const [customPinValue, setCustomPinValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPins = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getSectionPins();
      setPins(res.pins);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar los PINs de sección.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getSectionPins()
      .then((res) => {
        if (!active) return;
        setPins(res.pins);
        setErrorMsg(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudieron cargar los PINs de sección.'
        );
        setLoading(false);
      });
    return () => {
      active = false;
      setRevealedPins({});
    };
  }, []);

  async function handleToggleReveal(role: DeviceRole): Promise<void> {
    if (revealedPins[role]) {
      setRevealedPins((prev) => {
        const next = { ...prev };
        delete next[role];
        return next;
      });
      return;
    }

    setBusyRole(role);
    setErrorMsg(null);
    try {
      const res = await api.revealSectionPin(role);
      setRevealedPins((prev) => ({ ...prev, [role]: res.pin }));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo revelar el PIN actual.'
      );
    } finally {
      setBusyRole(null);
    }
  }

  async function handleCopyPin(role: DeviceRole): Promise<void> {
    setBusyRole(role);
    setErrorMsg(null);
    try {
      let pinToCopy = revealedPins[role];
      if (!pinToCopy) {
        const res = await api.revealSectionPin(role);
        pinToCopy = res.pin;
        setRevealedPins((prev) => ({ ...prev, [role]: res.pin }));
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(pinToCopy);
      }
      setCopiedRole(role);
      setTimeout(() => {
        setCopiedRole((current) => (current === role ? null : current));
      }, 2000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo copiar el PIN al portapapeles.'
      );
    } finally {
      setBusyRole(null);
    }
  }

  async function handleRotatePin(role: DeviceRole, customPin?: string): Promise<void> {
    setBusyRole(role);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await api.rotateSectionPin(role, customPin);
      setRevealedPins((prev) => ({ ...prev, [role]: res.pin }));
      setCustomPinRole(null);
      setCustomPinValue('');
      setNotice(
        `Nuevo PIN generado para ${ROLE_LABELS[role]}. El PIN anterior quedó invalidado.`
      );
      await loadPins();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo rotar el PIN de la sección.'
      );
    } finally {
      setBusyRole(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="pos-card space-y-4 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              PIN único por sección operativa
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              Cada PIN funciona exclusivamente para su sección y se almacena cifrado
              (AES-256-GCM) en el servidor. Puedes revelarlo si un trabajador lo olvida o
              rotarlo en un toque.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPins()}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-bold text-[#111827] hover:bg-[#E5E7EB]"
          >
            <IconRefresh width={14} height={14} />
            <span>{loading ? '...' : 'Actualizar'}</span>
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

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {pins.map((item) => {
            const revealed = revealedPins[item.section_role];
            const isBusy = busyRole === item.section_role;
            const isCopied = copiedRole === item.section_role;
            const isCustomOpen = customPinRole === item.section_role;

            return (
              <div
                key={item.section_role}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#111827] text-white">
                        <IconKey width={16} height={16} />
                      </span>
                      <div>
                        <h4 className="text-base font-extrabold text-[#111827]">
                          {ROLE_LABELS[item.section_role]}
                        </h4>
                        <p className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                          Actualizado {formatColombiaTime(item.updated_at)}
                          {item.updated_by_name ? ` · ${item.updated_by_name}` : ''}
                        </p>
                      </div>
                    </div>
                  </div>

                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums ${
                      item.active_sessions_count > 0
                        ? 'bg-[#ECF8F2] text-[#1E7E5A]'
                        : 'border border-[#E5E7EB] bg-white text-[#6B7280]'
                    }`}
                  >
                    {item.active_sessions_count} activa(s)
                  </span>
                </div>

                {/* Bloque de PIN actual (oculto por defecto) */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                      PIN vigente (4 dígitos)
                    </span>
                    <span className="font-mono text-2xl font-extrabold tracking-[0.3em] text-[#111827] tabular-nums">
                      {revealed ?? '••••'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleReveal(item.section_role)}
                      aria-label={
                        revealed
                          ? `Ocultar PIN de ${ROLE_LABELS[item.section_role]}`
                          : `Ver PIN de ${ROLE_LABELS[item.section_role]}`
                      }
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827] transition hover:bg-[#E5E7EB] disabled:opacity-50"
                    >
                      {revealed ? (
                        <>
                          <IconEyeOff width={15} height={15} />
                          <span>Ocultar</span>
                        </>
                      ) : (
                        <>
                          <IconEye width={15} height={15} />
                          <span>Ver</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleCopyPin(item.section_role)}
                      aria-label={`Copiar PIN de ${ROLE_LABELS[item.section_role]}`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827] transition hover:bg-[#E5E7EB] disabled:opacity-50"
                    >
                      {isCopied ? (
                        <>
                          <IconCheck width={15} height={15} className="text-[#1E7E5A]" />
                          <span className="text-[#1E7E5A]">Copiado</span>
                        </>
                      ) : (
                        <>
                          <IconCopy width={15} height={15} />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Acciones de rotación */}
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRotatePin(item.section_role)}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C83E2B] px-3.5 text-xs font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
                    >
                      <IconRefresh width={14} height={14} />
                      <span>{isBusy ? 'Generando...' : 'Generar nuevo PIN'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setCustomPinRole(isCustomOpen ? null : item.section_role);
                        setCustomPinValue('');
                      }}
                      className="min-h-11 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-bold text-[#111827] transition hover:bg-[#F3F4F6]"
                    >
                      {isCustomOpen ? 'Cancelar' : 'PIN manual'}
                    </button>
                  </div>

                  {isCustomOpen && (
                    <div className="animate-sheet flex gap-2 rounded-xl border border-[#E5E7EB] bg-white p-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={customPinValue}
                        onChange={(e) =>
                          setCustomPinValue(e.target.value.replace(/[^\d]/g, '').slice(0, 4))
                        }
                        placeholder="4 dígitos (ej. 4829)"
                        className="min-h-10 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-sm font-bold tracking-widest text-[#111827] tabular-nums focus:border-[#111827] focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || customPinValue.length !== 4}
                        onClick={() =>
                          void handleRotatePin(item.section_role, customPinValue)
                        }
                        className="min-h-10 rounded-lg bg-[#111827] px-3.5 text-xs font-bold text-white disabled:opacity-40"
                      >
                        Guardar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
