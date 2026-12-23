import { useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import type { DeviceRole, LoginPinResponse } from '../types';
import { IconLock, IconX } from './Icons';

interface CashierPinModalProps {
  role?: DeviceRole;
  title?: string;
  subtitle?: string;
  onSuccess: (loginResult: LoginPinResponse) => void;
  onClose: () => void;
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const ROLE_TITLES: Record<DeviceRole, string> = {
  MESERO: 'Acceso Mesero',
  PIZZERIA: 'Acceso Pizzería',
  COCINA: 'Acceso Cocina',
  CAJERO: 'Acceso Caja',
};

export function CashierPinModal({
  role = 'CAJERO',
  title,
  subtitle,
  onSuccess,
  onClose,
}: CashierPinModalProps) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const busyRef = useRef(false);

  useBackHandler(true, onClose);

  async function verifyPinValue(value: string): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const response = await api.loginWithPin(role, value);
      onSuccess(response);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PIN incorrecto.');
      setPin('');
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  }

  function handleDigitPress(digit: string): void {
    if (busyRef.current || submitting || pin.length >= 4) return;
    const next = `${pin}${digit}`;
    setPin(next);
    setErrorMsg(null);
    if (next.length === 4) {
      void verifyPinValue(next);
    }
  }

  function handleBackspace(): void {
    if (busyRef.current || submitting) return;
    setPin((prev) => prev.slice(0, -1));
    setErrorMsg(null);
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/35 p-4"
    >
      <div className="animate-sheet w-full max-w-sm rounded-3xl border border-[#E5E7EB] bg-white p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F3F4F6] text-[#111827]">
              <IconLock width={18} height={18} />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                {subtitle ?? 'PIN exclusivo de sección'}
              </p>
              <h3 className="text-base font-extrabold text-[#111827]">
                {title ?? ROLE_TITLES[role]}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de PIN"
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] transition hover:bg-gray-200 hover:text-[#111827]"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        <div className="space-y-4">
          {/* Indicadores de 4 dígitos */}
          <div className="flex justify-center gap-3 py-1">
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < pin.length;
              return (
                <div
                  key={idx}
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl border transition ${
                    filled
                      ? 'border-[#111827] bg-[#111827]'
                      : 'border-[#E5E7EB] bg-[#F3F4F6]'
                  }`}
                >
                  {filled && <span className="h-2.5 w-2.5 rounded-full bg-white" />}
                </div>
              );
            })}
          </div>

          {errorMsg && (
            <div className="rounded-2xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-center text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {/* Teclado numérico táctil */}
          <div className="grid grid-cols-3 gap-2.5">
            {KEYPAD_DIGITS.map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={submitting}
                onClick={() => handleDigitPress(digit)}
                className="min-h-14 rounded-2xl bg-[#F3F4F6] text-xl font-bold text-[#111827] tabular-nums transition hover:bg-[#E5E7EB] active:scale-95 disabled:opacity-50"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              disabled={submitting || pin.length === 0}
              onClick={() => setPin('')}
              className="min-h-14 rounded-2xl border border-[#E5E7EB] bg-white text-xs font-bold text-[#6B7280] transition hover:bg-[#F3F4F6] active:scale-95 disabled:opacity-40"
            >
              Limpiar
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => handleDigitPress('0')}
              className="min-h-14 rounded-2xl bg-[#F3F4F6] text-xl font-bold text-[#111827] tabular-nums transition hover:bg-[#E5E7EB] active:scale-95 disabled:opacity-50"
            >
              0
            </button>

            <button
              type="button"
              disabled={submitting || pin.length === 0}
              onClick={handleBackspace}
              className="min-h-14 rounded-2xl border border-[#E5E7EB] bg-white text-xs font-bold text-[#111827] transition hover:bg-[#F3F4F6] active:scale-95 disabled:opacity-40"
            >
              Borrar
            </button>
          </div>

          <p className="text-center text-xs font-medium text-[#6B7280]">
            Solicita el PIN vigente de tu sección a Gerencia si lo olvidaste.
          </p>
        </div>
      </div>
    </div>
  );
}
