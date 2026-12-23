import { useEffect, useState, type FormEvent } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import type { ManagerAuthSession } from '../types';
import { IconEye, IconEyeOff, IconMail, IconShield, IconX } from './Icons';

interface ManagerLoginModalProps {
  onSuccess: (session: ManagerAuthSession) => void;
  onClose: () => void;
}

export function ManagerLoginModal({ onSuccess, onClose }: ManagerLoginModalProps) {
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [requiresBootstrap, setRequiresBootstrap] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useBackHandler(true, onClose);

  useEffect(() => {
    let active = true;
    api
      .getManagementBootstrapStatus()
      .then((res) => {
        if (!active) return;
        setRequiresBootstrap(Boolean(res.requires_bootstrap));
        setCheckingSetup(false);
      })
      .catch(() => {
        if (!active) return;
        setRequiresBootstrap(false);
        setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const session = requiresBootstrap
        ? await api.bootstrapFirstAdmin({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
          })
        : await api.loginManager(email.trim(), password);
      onSuccess(session);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/35 p-4"
    >
      <div className="animate-sheet w-full max-w-md rounded-3xl border border-[#E5E7EB] bg-white p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111827] text-white">
              <IconShield width={20} height={20} />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                {requiresBootstrap
                  ? 'Configuración inicial'
                  : 'Acceso con correo y contraseña'}
              </p>
              <h3 className="text-base font-extrabold text-[#111827]">
                {requiresBootstrap
                  ? 'Crear cuenta Administrador'
                  : 'Gerente / Administración'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ingreso de gerencia"
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] transition hover:bg-[#E5E7EB] hover:text-[#111827]"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        {checkingSetup ? (
          <div className="py-8 text-center text-sm font-medium text-[#6B7280]">
            Verificando configuración de cuentas...
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {requiresBootstrap && (
              <div className="rounded-2xl border border-[#1E7E5A]/30 bg-[#ECF8F2] p-3.5 text-xs font-medium text-[#1E7E5A]">
                Aún no hay cuentas de gestión registradas. Crea aquí la cuenta{' '}
                <strong>Administrador</strong> inicial (luego podrás registrar a la
                Gerente principal del negocio desde el panel).
              </div>
            )}

            {requiresBootstrap && (
              <div className="space-y-1.5">
                <label
                  htmlFor="mgmt-fullname"
                  className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]"
                >
                  Nombre completo
                </label>
                <input
                  id="mgmt-fullname"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ej: Desarrollador / Administrador"
                  className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="mgmt-email"
                className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]"
              >
                Correo electrónico
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B7280]">
                  <IconMail width={17} height={17} />
                </span>
                <input
                  id="mgmt-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="correo@gmail.com / @hotmail.com"
                  className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-3.5 text-sm font-semibold text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="mgmt-password"
                className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]"
              >
                Contraseña
              </label>
              <div className="relative">
                <input
                  id="mgmt-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={requiresBootstrap ? 8 : 1}
                  autoComplete={requiresBootstrap ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    requiresBootstrap ? 'Mínimo 8 caracteres' : 'Ingresa tu contraseña'
                  }
                  className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-3.5 pr-12 text-sm font-semibold text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-2 top-1/2 inline-flex min-h-9 min-w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
                >
                  {showPassword ? (
                    <IconEyeOff width={18} height={18} />
                  ) : (
                    <IconEye width={18} height={18} />
                  )}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-12 w-full rounded-xl bg-[#C83E2B] px-4 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
            >
              {submitting
                ? 'Validando...'
                : requiresBootstrap
                  ? 'Crear Administrador e ingresar'
                  : 'Ingresar a Gerencia'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
