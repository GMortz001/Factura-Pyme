import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  MANAGEMENT_ROLES,
  type AdminUserRow,
  type AuthenticatedManager,
  type ManagementRole,
} from '../types';
import {
  generateOpaqueToken,
  hashPasswordScrypt,
  sha256Hex,
  verifyPasswordScrypt,
} from './cryptoUtils';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MANAGER_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

export interface ManagementUserDto {
  id: number;
  email: string;
  full_name: string;
  role: ManagementRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ManagementAuthResult {
  token: string;
  expires_at: string;
  user: ManagementUserDto;
}

export interface BootstrapStatusDto {
  requires_bootstrap: boolean;
}

function mapAdminUserToDto(row: AdminUserRow): ManagementUserDto {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_EMAIL', 'Ingresa un correo electrónico válido.');
  }
  const clean = raw.trim().toLowerCase();
  if (clean.length < 5 || clean.length > 160 || !EMAIL_REGEX.test(clean)) {
    throw new AppError(400, 'INVALID_EMAIL', 'El formato del correo electrónico no es válido.');
  }
  return clean;
}

function normalizeFullName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_NAME', 'Ingresa el nombre completo de la cuenta.');
  }
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 120) {
    throw new AppError(
      400,
      'INVALID_NAME',
      'El nombre debe tener entre 2 y 120 caracteres.'
    );
  }
  return clean;
}

function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128) {
    throw new AppError(
      400,
      'INVALID_PASSWORD',
      'La contraseña debe tener al menos 8 caracteres.'
    );
  }
  return raw;
}

function normalizeRole(raw: unknown): ManagementRole {
  if (
    typeof raw !== 'string' ||
    !(MANAGEMENT_ROLES as readonly string[]).includes(raw.trim().toLowerCase())
  ) {
    throw new AppError(
      400,
      'INVALID_MANAGEMENT_ROLE',
      'El nivel de acceso debe ser "admin" o "manager".'
    );
  }
  return raw.trim().toLowerCase() as ManagementRole;
}

function assertAdminRole(actor: AuthenticatedManager): void {
  if (actor.role !== 'admin') {
    throw new AppError(
      403,
      'ADMIN_ONLY',
      'Solo una cuenta Administrador puede gestionar otros gerentes.'
    );
  }
}

async function createManagerSessionRecord(
  db: DbExecutor,
  user: AdminUserRow,
  userAgent?: string
): Promise<ManagementAuthResult> {
  const token = generateOpaqueToken(32);
  const tokenHash = sha256Hex(token);
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + MANAGER_SESSION_TTL_MS).toISOString();
  const deviceInfo =
    userAgent && userAgent.trim().length > 0 ? userAgent.trim().slice(0, 180) : null;

  await db.run(
    `INSERT INTO manager_sessions (user_id, token_hash, created_at, expires_at, last_seen_at, device_info)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [user.id, tokenHash, nowIso, expiresAtIso, nowIso, deviceInfo]
  );

  return {
    token,
    expires_at: expiresAtIso,
    user: mapAdminUserToDto(user),
  };
}

/**
 * Si existen INITIAL_ADMIN_EMAIL e INITIAL_ADMIN_PASSWORD en variables de entorno
 * y todavía no hay un administrador activo, siembra la cuenta admin inicial de forma idempotente.
 */
export async function ensureInitialAdminFromEnv(db: DbExecutor): Promise<void> {
  const envEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.INITIAL_ADMIN_PASSWORD?.trim();
  if (!envEmail || !envPassword || !EMAIL_REGEX.test(envEmail) || envPassword.length < 8) {
    return;
  }

  const activeAdminRow = await db.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM admin_users WHERE role = 'admin' AND is_active = 1`
  );
  if ((activeAdminRow?.count ?? 0) > 0) {
    return;
  }

  const existingByEmail = await db.get<{ id: number }>(
    `SELECT id FROM admin_users WHERE email = ?`,
    [envEmail]
  );
  if (existingByEmail) {
    return;
  }

  const fullName =
    process.env.INITIAL_ADMIN_NAME?.trim() || 'Administrador Principal';
  const nowIso = new Date().toISOString();
  await db.run(
    `INSERT INTO admin_users (email, full_name, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'admin', 1, ?, ?)
     ON CONFLICT (email) DO NOTHING`,
    [envEmail, fullName, hashPasswordScrypt(envPassword), nowIso, nowIso]
  );
}

export async function getBootstrapStatus(db: DbExecutor): Promise<BootstrapStatusDto> {
  await ensureInitialAdminFromEnv(db);
  const totalRow = await db.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM admin_users`
  );

  return {
    requires_bootstrap: (totalRow?.count ?? 0) === 0,
  };
}

export async function bootstrapFirstAdmin(
  db: PosDatabase,
  input: { email?: unknown; full_name?: unknown; password?: unknown },
  userAgent?: string
): Promise<ManagementAuthResult> {
  await ensureInitialAdminFromEnv(db);

  const email = normalizeEmail(input.email);
  const fullName = normalizeFullName(input.full_name);
  const password = validatePassword(input.password);
  const passwordHash = hashPasswordScrypt(password);
  const nowIso = new Date().toISOString();

  const adminUser = await db.transaction(async (tx): Promise<AdminUserRow> => {
    const existingCountRow = await tx.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM admin_users`
    );

    if ((existingCountRow?.count ?? 0) > 0) {
      throw new AppError(
        409,
        'BOOTSTRAP_ALREADY_COMPLETED',
        'Ya existe una cuenta de administración configurada. Inicia sesión con correo y contraseña.'
      );
    }

    const created = await tx.get<AdminUserRow>(
      `INSERT INTO admin_users (email, full_name, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 1, ?, ?)
       RETURNING id, email, full_name, password_hash, role, is_active, created_at, updated_at`,
      [email, fullName, passwordHash, nowIso, nowIso]
    );

    if (!created) {
      throw new AppError(500, 'ADMIN_CREATE_FAILED', 'No se pudo crear el administrador inicial.');
    }
    return created;
  });

  return createManagerSessionRecord(db, adminUser, userAgent);
}

export async function loginManagementUser(
  db: DbExecutor,
  input: { email?: unknown; password?: unknown },
  userAgent?: string
): Promise<ManagementAuthResult> {
  await ensureInitialAdminFromEnv(db);
  const email = normalizeEmail(input.email);
  if (typeof input.password !== 'string' || input.password.length === 0) {
    throw new AppError(400, 'PASSWORD_REQUIRED', 'Ingresa tu contraseña.');
  }

  const user = await db.get<AdminUserRow>(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
     FROM admin_users
     WHERE email = ?`,
    [email]
  );

  if (!user || !verifyPasswordScrypt(input.password, user.password_hash)) {
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Correo electrónico o contraseña incorrectos.'
    );
  }

  if (user.is_active !== 1) {
    throw new AppError(
      403,
      'ACCOUNT_REVOKED',
      'Esta cuenta fue revocada por un Administrador.'
    );
  }

  return createManagerSessionRecord(db, user, userAgent);
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function authenticateManagerBearer(
  db: DbExecutor,
  authHeader: string | undefined
): Promise<AuthenticatedManager> {
  const rawToken = extractBearerToken(authHeader);
  if (!rawToken) {
    throw new AppError(
      401,
      'MANAGER_AUTH_REQUIRED',
      'Debes iniciar sesión con tu correo de Gerente o Administrador.'
    );
  }

  const tokenHash = sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const row = await db.get<{
    session_id: number;
    user_id: number;
    expires_at: string;
    revoked_at: string | null;
    email: string;
    full_name: string;
    role: ManagementRole;
    is_active: number;
  }>(
    `SELECT ms.id AS session_id, ms.user_id, ms.expires_at, ms.revoked_at,
            au.email, au.full_name, au.role, au.is_active
     FROM manager_sessions ms
     INNER JOIN admin_users au ON au.id = ms.user_id
     WHERE ms.token_hash = ?`,
    [tokenHash]
  );

  if (!row || row.revoked_at !== null || row.is_active !== 1 || row.expires_at <= nowIso) {
    throw new AppError(
      401,
      'MANAGER_SESSION_INVALID',
      'Tu sesión de Gerencia expiró o fue revocada. Inicia sesión nuevamente.'
    );
  }

  await db.run(`UPDATE manager_sessions SET last_seen_at = ? WHERE id = ?`, [
    nowIso,
    row.session_id,
  ]);

  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    sessionId: row.session_id,
  };
}

export async function logoutManagementSession(
  db: DbExecutor,
  authHeader: string | undefined
): Promise<{ logged_out: boolean }> {
  const rawToken = extractBearerToken(authHeader);
  if (!rawToken) {
    return { logged_out: false };
  }
  const tokenHash = sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  await db.run(
    `UPDATE manager_sessions
     SET revoked_at = COALESCE(revoked_at, ?)
     WHERE token_hash = ?`,
    [nowIso, tokenHash]
  );
  return { logged_out: true };
}

export async function listManagementUsers(
  db: DbExecutor,
  actor: AuthenticatedManager
): Promise<ManagementUserDto[]> {
  assertAdminRole(actor);
  const rows = await db.all<AdminUserRow>(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
     FROM admin_users
     ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, id ASC`
  );

  return rows.map(mapAdminUserToDto);
}

export async function createManagementUser(
  db: DbExecutor,
  actor: AuthenticatedManager,
  input: {
    email?: unknown;
    full_name?: unknown;
    password?: unknown;
    role?: unknown;
  }
): Promise<ManagementUserDto> {
  assertAdminRole(actor);
  const email = normalizeEmail(input.email);
  const fullName = normalizeFullName(input.full_name);
  const password = validatePassword(input.password);
  const role = input.role !== undefined ? normalizeRole(input.role) : 'manager';

  const duplicate = await db.get<{ id: number }>(
    `SELECT id FROM admin_users WHERE email = ?`,
    [email]
  );
  if (duplicate) {
    throw new AppError(
      409,
      'EMAIL_ALREADY_EXISTS',
      'Ya existe una cuenta registrada con ese correo electrónico.'
    );
  }

  const nowIso = new Date().toISOString();
  const created = await db.get<AdminUserRow>(
    `INSERT INTO admin_users (email, full_name, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)
     RETURNING id, email, full_name, password_hash, role, is_active, created_at, updated_at`,
    [email, fullName, hashPasswordScrypt(password), role, nowIso, nowIso]
  );

  if (!created) {
    throw new AppError(500, 'USER_CREATE_FAILED', 'No se pudo registrar la cuenta.');
  }
  return mapAdminUserToDto(created);
}

export async function updateManagementUserStatus(
  db: PosDatabase,
  actor: AuthenticatedManager,
  targetUserId: number,
  isActiveRaw: unknown
): Promise<ManagementUserDto> {
  assertAdminRole(actor);
  if (typeof isActiveRaw !== 'boolean') {
    throw new AppError(400, 'INVALID_STATUS', 'is_active debe ser booleano (true/false).');
  }

  return db.transaction(async (tx) => {
    const target = await tx.get<AdminUserRow>(
      `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
       FROM admin_users
       WHERE id = ?`,
      [targetUserId]
    );

    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'La cuenta solicitada no existe.');
    }

    if (!isActiveRaw && target.id === actor.userId) {
      throw new AppError(
        400,
        'CANNOT_REVOKE_SELF',
        'No puedes revocar tu propia cuenta de Administrador mientras estás conectado.'
      );
    }

    if (!isActiveRaw && target.role === 'admin' && target.is_active === 1) {
      const activeAdminsRow = await tx.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM admin_users WHERE role = 'admin' AND is_active = 1`
      );
      if ((activeAdminsRow?.count ?? 0) <= 1) {
        throw new AppError(
          400,
          'LAST_ADMIN_PROTECTED',
          'Debe quedar al menos una cuenta Administrador activa en el sistema.'
        );
      }
    }

    const nowIso = new Date().toISOString();
    await tx.run(
      `UPDATE admin_users
       SET is_active = ?, updated_at = ?
       WHERE id = ?`,
      [isActiveRaw ? 1 : 0, nowIso, targetUserId]
    );

    if (!isActiveRaw) {
      await tx.run(
        `UPDATE manager_sessions
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE user_id = ?`,
        [nowIso, targetUserId]
      );
    }

    const updated = await tx.get<AdminUserRow>(
      `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
       FROM admin_users
       WHERE id = ?`,
      [targetUserId]
    );

    if (!updated) {
      throw new AppError(500, 'USER_READ_FAILED', 'No se pudo leer la cuenta actualizada.');
    }

    return mapAdminUserToDto(updated);
  });
}

export async function resetManagementUserPassword(
  db: PosDatabase,
  actor: AuthenticatedManager,
  targetUserId: number,
  newPasswordRaw: unknown
): Promise<ManagementUserDto> {
  assertAdminRole(actor);
  const newPassword = validatePassword(newPasswordRaw);

  return db.transaction(async (tx) => {
    const target = await tx.get<AdminUserRow>(
      `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
       FROM admin_users
       WHERE id = ?`,
      [targetUserId]
    );

    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'La cuenta solicitada no existe.');
    }

    const nowIso = new Date().toISOString();
    await tx.run(
      `UPDATE admin_users
       SET password_hash = ?, updated_at = ?
       WHERE id = ?`,
      [hashPasswordScrypt(newPassword), nowIso, targetUserId]
    );

    if (targetUserId !== actor.userId) {
      await tx.run(
        `UPDATE manager_sessions
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE user_id = ?`,
        [nowIso, targetUserId]
      );
    }

    const updated = await tx.get<AdminUserRow>(
      `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
       FROM admin_users
       WHERE id = ?`,
      [targetUserId]
    );

    if (!updated) {
      throw new AppError(500, 'USER_READ_FAILED', 'No se pudo leer la cuenta actualizada.');
    }

    return mapAdminUserToDto(updated);
  });
}

export async function deleteManagementUser(
  db: DbExecutor,
  actor: AuthenticatedManager,
  targetUserId: number
): Promise<{ deleted_id: number }> {
  assertAdminRole(actor);

  const target = await db.get<AdminUserRow>(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at, updated_at
     FROM admin_users
     WHERE id = ?`,
    [targetUserId]
  );

  if (!target) {
    throw new AppError(404, 'USER_NOT_FOUND', 'La cuenta solicitada no existe.');
  }

  if (target.id === actor.userId) {
    throw new AppError(
      400,
      'CANNOT_DELETE_SELF',
      'No puedes eliminar tu propia cuenta mientras estás conectado.'
    );
  }

  if (target.role === 'admin' && target.is_active === 1) {
    const activeAdminsRow = await db.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM admin_users WHERE role = 'admin' AND is_active = 1`
    );
    if ((activeAdminsRow?.count ?? 0) <= 1) {
      throw new AppError(
        400,
        'LAST_ADMIN_PROTECTED',
        'Debe quedar al menos una cuenta Administrador activa.'
      );
    }
  }

  await db.run(`DELETE FROM admin_users WHERE id = ?`, [targetUserId]);
  return { deleted_id: targetUserId };
}
