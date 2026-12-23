import crypto from 'node:crypto';
import type { DbExecutor, PosDatabase } from '../databaseAdapter';
import {
  AppError,
  DEVICE_ROLES,
  type DeviceRole,
  type SectionPinRow,
} from '../types';
import {
  decryptPinAesGcm,
  encryptPinAesGcm,
  hashPasswordScrypt,
  verifyPasswordScrypt,
} from './cryptoUtils';

const PIN_4_DIGITS_REGEX = /^\d{4}$/;

export interface SectionPinOverviewDto {
  section_role: DeviceRole;
  updated_at: string;
  updated_by_name: string | null;
  active_sessions_count: number;
}

export interface SectionPinRevealDto {
  section_role: DeviceRole;
  pin: string;
  updated_at: string;
}

function getDefaultPinForSection(role: DeviceRole): string {
  const envMap: Record<DeviceRole, { env: string | undefined; fallback: string }> = {
    MESERO: { env: process.env.MESERO_PIN, fallback: '1111' },
    PIZZERIA: { env: process.env.PIZZERIA_PIN, fallback: '2222' },
    COCINA: { env: process.env.COCINA_PIN, fallback: '3333' },
    CAJERO: { env: process.env.CASHIER_PIN, fallback: '1234' },
  };
  const cfg = envMap[role];
  const candidate = cfg.env?.trim();
  return candidate && PIN_4_DIGITS_REGEX.test(candidate) ? candidate : cfg.fallback;
}

export function assertValidSectionRole(raw: unknown): DeviceRole {
  if (
    typeof raw !== 'string' ||
    !(DEVICE_ROLES as readonly string[]).includes(raw.trim().toUpperCase())
  ) {
    throw new AppError(
      400,
      'INVALID_SECTION_ROLE',
      'Sección operativa inválida. Debe ser MESERO, PIZZERIA, COCINA o CAJERO.'
    );
  }
  return raw.trim().toUpperCase() as DeviceRole;
}

/**
 * Inicializa de forma idempotente un PIN único de 4 dígitos por sección en `section_pins`,
 * almacenando tanto el hash scrypt como el cifrado AES-256-GCM para revelado seguro.
 */
export async function ensureDefaultSectionPins(db: PosDatabase): Promise<void> {
  const existingRows = await db.all<{ section_role: DeviceRole }>(
    `SELECT section_role FROM section_pins`
  );
  const existingSet = new Set<DeviceRole>(existingRows.map((r) => r.section_role));

  const missingRoles = DEVICE_ROLES.filter((role) => !existingSet.has(role));
  if (missingRoles.length === 0) {
    return;
  }

  const nowIso = new Date().toISOString();
  await db.transaction(async (tx) => {
    for (const role of missingRoles) {
      const initialPin = getDefaultPinForSection(role);
      const pinHash = hashPasswordScrypt(initialPin);
      const encrypted = encryptPinAesGcm(initialPin);
      await tx.run(
        `INSERT INTO section_pins (
           section_role, pin_hash, pin_ciphertext, pin_iv, pin_auth_tag, updated_at, updated_by_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT (section_role) DO NOTHING`,
        [
          role,
          pinHash,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          nowIso,
        ]
      );
    }
  });
}

/**
 * Verifica que el PIN ingresado corresponda exclusivamente a la sección solicitada.
 */
export async function verifySectionPin(
  db: PosDatabase,
  sectionRole: DeviceRole,
  rawPin: string
): Promise<boolean> {
  await ensureDefaultSectionPins(db);
  const cleanPin = rawPin.trim();
  if (!PIN_4_DIGITS_REGEX.test(cleanPin)) {
    return false;
  }

  const row = await db.get<{ pin_hash: string }>(
    `SELECT pin_hash FROM section_pins WHERE section_role = ?`,
    [sectionRole]
  );

  if (!row) {
    return false;
  }
  return verifyPasswordScrypt(cleanPin, row.pin_hash);
}

/**
 * Lista los metadatos de los 4 PINs operativos sin exponer ningún PIN en texto plano.
 */
export async function listSectionPinsOverview(
  db: PosDatabase
): Promise<SectionPinOverviewDto[]> {
  await ensureDefaultSectionPins(db);

  const rows = await db.all<{
    section_role: DeviceRole;
    updated_at: string;
    updated_by_name: string | null;
  }>(
    `SELECT sp.section_role, sp.updated_at, au.full_name AS updated_by_name
     FROM section_pins sp
     LEFT JOIN admin_users au ON au.id = sp.updated_by_user_id`
  );

  const activeCounts = await db.all<{ section_role: DeviceRole; count: number }>(
    `SELECT section_role, COUNT(*) AS count
     FROM session_logs
     WHERE status = 'active'
     GROUP BY section_role`
  );

  const countByRole = new Map<DeviceRole, number>(
    activeCounts.map((r) => [r.section_role, r.count])
  );
  const rowByRole = new Map(rows.map((r) => [r.section_role, r]));

  return DEVICE_ROLES.map((role) => {
    const found = rowByRole.get(role);
    return {
      section_role: role,
      updated_at: found?.updated_at ?? new Date().toISOString(),
      updated_by_name: found?.updated_by_name ?? null,
      active_sessions_count: countByRole.get(role) ?? 0,
    };
  });
}

/**
 * Descifra y revela el PIN actual de una sección (uso exclusivo detrás de sesión admin/manager).
 */
export async function revealSectionPin(
  db: PosDatabase,
  sectionRole: DeviceRole
): Promise<SectionPinRevealDto> {
  await ensureDefaultSectionPins(db);
  const row = await db.get<SectionPinRow>(
    `SELECT section_role, pin_hash, pin_ciphertext, pin_iv, pin_auth_tag, updated_at, updated_by_user_id
     FROM section_pins
     WHERE section_role = ?`,
    [sectionRole]
  );

  if (!row) {
    throw new AppError(404, 'SECTION_PIN_NOT_FOUND', 'PIN de sección no encontrado.');
  }

  const plainPin = decryptPinAesGcm({
    ciphertext: row.pin_ciphertext,
    iv: row.pin_iv,
    authTag: row.pin_auth_tag,
  });

  return {
    section_role: row.section_role,
    pin: plainPin,
    updated_at: row.updated_at,
  };
}

async function generateUniqueRandomPin(db: DbExecutor): Promise<string> {
  const allRows = await db.all<{ section_role: DeviceRole; pin_hash: string }>(
    `SELECT section_role, pin_hash FROM section_pins`
  );

  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = String(crypto.randomInt(1000, 10000));
    const collides = allRows.some((row) => verifyPasswordScrypt(candidate, row.pin_hash));
    if (!collides) {
      return candidate;
    }
  }

  return String(crypto.randomInt(1000, 10000));
}

/**
 * Genera o actualiza el PIN de una sección (4 dígitos numéricos), invalidando
 * inmediatamente el PIN anterior y evitando colisiones con las otras secciones.
 */
export async function rotateSectionPin(
  db: PosDatabase,
  sectionRole: DeviceRole,
  actorUserId: number,
  customPin?: unknown
): Promise<SectionPinRevealDto> {
  await ensureDefaultSectionPins(db);

  let nextPin: string;
  if (customPin !== undefined && customPin !== null && customPin !== '') {
    if (typeof customPin !== 'string' || !PIN_4_DIGITS_REGEX.test(customPin.trim())) {
      throw new AppError(
        400,
        'INVALID_PIN_FORMAT',
        'El PIN debe tener exactamente 4 dígitos numéricos (ej. 4829).'
      );
    }
    nextPin = customPin.trim();

    const otherRows = await db.all<{ section_role: DeviceRole; pin_hash: string }>(
      `SELECT section_role, pin_hash FROM section_pins WHERE section_role != ?`,
      [sectionRole]
    );

    if (otherRows.some((row) => verifyPasswordScrypt(nextPin, row.pin_hash))) {
      throw new AppError(
        409,
        'PIN_ALREADY_USED_BY_ANOTHER_SECTION',
        'Ese PIN ya está asignado a otra sección. Usa un PIN exclusivo para esta sección.'
      );
    }
  } else {
    nextPin = await generateUniqueRandomPin(db);
  }

  const nowIso = new Date().toISOString();
  const pinHash = hashPasswordScrypt(nextPin);
  const encrypted = encryptPinAesGcm(nextPin);

  await db.run(
    `UPDATE section_pins
     SET pin_hash = ?,
         pin_ciphertext = ?,
         pin_iv = ?,
         pin_auth_tag = ?,
         updated_at = ?,
         updated_by_user_id = ?
     WHERE section_role = ?`,
    [
      pinHash,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      nowIso,
      actorUserId,
      sectionRole,
    ]
  );

  return {
    section_role: sectionRole,
    pin: nextPin,
    updated_at: nowIso,
  };
}
