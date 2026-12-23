import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../services/api';
import type { ManagementRole, ManagementUser } from '../types';
import {
  IconCheck,
  IconEye,
  IconEyeOff,
  IconPlus,
  IconRefresh,
  IconShield,
} from './Icons';

interface AdminUsersPanelProps {
  currentUserId: number;
}

export function AdminUsersPanel({ currentUserId }: AdminUsersPanelProps) {
  const [users, setUsers] = useState<ManagementUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<ManagementRole>('manager');
  const [showPassword, setShowPassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPasswordDraft, setResetPasswordDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getManagementUsers();
      setUsers(res.users);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar las cuentas.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getManagementUsers()
      .then((res) => {
        if (!active) return;
        setUsers(res.users);
        setErrorMsg(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudieron cargar las cuentas.'
        );
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateUser(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const { user } = await api.createManagementUser({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        role,
      });
      setFullName('');
      setEmail('');
      setPassword('');
      setRole('manager');
      setNotice(
        `Cuenta creada: ${user.full_name} (${user.email}) como ${
          user.role === 'admin' ? 'Administrador' : 'Gerente'
        }.`
      );
      await loadUsers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo crear la cuenta.'
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleActive(user: ManagementUser): Promise<void> {
    setBusyUserId(user.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      const nextActive = !user.is_active;
      await api.setManagementUserStatus(user.id, nextActive);
      setNotice(
        nextActive
          ? `Acceso reactivado para ${user.email}.`
          : `Acceso revocado para ${user.email}. Sus sesiones activas fueron cerradas.`
      );
      await loadUsers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo actualizar el estado de la cuenta.'
      );
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleResetPassword(user: ManagementUser): Promise<void> {
    if (resetPasswordDraft.length < 8) {
      setErrorMsg('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    setBusyUserId(user.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      await api.resetManagementUserPassword(user.id, resetPasswordDraft);
      setResetUserId(null);
      setResetPasswordDraft('');
      setNotice(`Contraseña actualizada para ${user.email}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.'
      );
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDelete(user: ManagementUser): Promise<void> {
    setBusyUserId(user.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      await api.deleteManagementUser(user.id);
      setNotice(`Cuenta eliminada: ${user.email}.`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo eliminar la cuenta.'
      );
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Formulario de alta de Gerente o Admin */}
      <form
        onSubmit={(e) => void handleCreateUser(e)}
        className="pos-card space-y-4 rounded-xl p-4 sm:p-5"
      >
        <div className="border-b border-[#E5E7EB] pb-3">
          <h3 className="text-base font-bold text-[#111827]">
            Registrar nuevo Gerente o Administrador
          </h3>
          <p className="text-xs font-medium text-[#6B7280]">
            Solo las cuentas <strong>Admin</strong> pueden crear o revocar accesos de
            gerencia (Gmail, Hotmail u otro correo).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              htmlFor="new-mgr-name"
              className="block text-xs font-bold uppercase text-[#6B7280]"
            >
              Nombre completo
            </label>
            <input
              id="new-mgr-name"
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej: Gerente Principal Buona Pizza"
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="new-mgr-email"
              className="block text-xs font-bold uppercase text-[#6B7280]"
            >
              Correo electrónico
            </label>
            <input
              id="new-mgr-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="gerente@gmail.com"
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="new-mgr-pass"
              className="block text-xs font-bold uppercase text-[#6B7280]"
            >
              Contraseña inicial (mín. 8 caracteres)
            </label>
            <div className="relative">
              <input
                id="new-mgr-pass"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Contraseña segura"
                className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-3.5 pr-11 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2 top-1/2 inline-flex min-h-8 min-w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#6B7280] hover:text-[#111827]"
              >
                {showPassword ? (
                  <IconEyeOff width={16} height={16} />
                ) : (
                  <IconEye width={16} height={16} />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="new-mgr-role"
              className="block text-xs font-bold uppercase text-[#6B7280]"
            >
              Nivel de acceso
            </label>
            <select
              id="new-mgr-role"
              value={role}
              onChange={(e) => setRole(e.target.value as ManagementRole)}
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
            >
              <option value="manager">Gerente (Reportes, Sesiones y PINs)</option>
              <option value="admin">Administrador (Acceso total + Gestión de cuentas)</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#C83E2B] px-5 text-xs font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
          >
            <IconPlus width={15} height={15} />
            <span>{creating ? 'Registrando...' : 'Crear cuenta'}</span>
          </button>
        </div>
      </form>

      {/* Lista de cuentas registradas */}
      <div className="pos-card space-y-3 rounded-xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <h4 className="text-sm font-bold text-[#111827]">
            Cuentas autorizadas ({users.length})
          </h4>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadUsers()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827]"
          >
            <IconRefresh width={13} height={13} />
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

        <div className="space-y-2.5">
          {users.map((u) => {
            const isSelf = u.id === currentUserId;
            const isBusy = busyUserId === u.id;
            const isResetting = resetUserId === u.id;
            return (
              <div
                key={u.id}
                className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-[#111827]">
                        {u.full_name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          u.role === 'admin'
                            ? 'bg-[#111827] text-white'
                            : 'border border-[#E5E7EB] bg-white text-[#111827]'
                        }`}
                      >
                        {u.role === 'admin' && <IconShield width={11} height={11} />}
                        {u.role === 'admin' ? 'Admin' : 'Gerente'}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          u.is_active
                            ? 'bg-[#ECF8F2] text-[#1E7E5A]'
                            : 'bg-[#FEF2F2] text-[#B91C1C]'
                        }`}
                      >
                        {u.is_active ? 'Activa' : 'Revocada'}
                      </span>
                      {isSelf && (
                        <span className="text-[11px] font-bold text-[#6B7280]">(Tú)</span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-[#6B7280]">{u.email}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setResetUserId(isResetting ? null : u.id);
                        setResetPasswordDraft('');
                      }}
                      className="min-h-10 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827] hover:bg-[#F3F4F6]"
                    >
                      {isResetting ? 'Cancelar' : 'Cambiar clave'}
                    </button>

                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleActive(u)}
                          className={`min-h-10 rounded-xl px-3 text-xs font-bold transition disabled:opacity-50 ${
                            u.is_active
                              ? 'border border-[#B91C1C]/30 bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                              : 'border border-[#1E7E5A]/30 bg-[#ECF8F2] text-[#1E7E5A] hover:bg-[#DCF3E7]'
                          }`}
                        >
                          {u.is_active ? 'Revocar acceso' : 'Reactivar'}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(u)}
                          className="min-h-10 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#6B7280] hover:border-[#B91C1C]/40 hover:text-[#B91C1C]"
                        >
                          Eliminar
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isResetting && (
                  <div className="animate-sheet flex flex-wrap gap-2 rounded-xl border border-[#E5E7EB] bg-white p-2.5">
                    <input
                      type="password"
                      minLength={8}
                      value={resetPasswordDraft}
                      onChange={(e) => setResetPasswordDraft(e.target.value)}
                      placeholder="Nueva contraseña (mín. 8 caracteres)"
                      className="min-h-10 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-semibold text-[#111827]"
                    />
                    <button
                      type="button"
                      disabled={isBusy || resetPasswordDraft.length < 8}
                      onClick={() => void handleResetPassword(u)}
                      className="min-h-10 rounded-lg bg-[#111827] px-3.5 text-xs font-bold text-white disabled:opacity-40"
                    >
                      Guardar clave
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
