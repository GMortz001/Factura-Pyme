import crypto from 'node:crypto';
import { AppError } from '../types';

const SCRYPT_KEY_LENGTH = 64;
const PIN_KEY_SALT = 'factura-pyme-aes-256-gcm-pin-salt-v1';
const FALLBACK_LOCAL_PIN_SECRET = 'factura-pyme-default-local-pin-encryption-key-v1';

/**
 * Genera un hash seguro con scrypt nativo de Node.js y salt aleatorio por contraseña/PIN.
 */
export function hashPasswordScrypt(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifica una contraseña/PIN contra un hash scrypt usando comparación en tiempo constante.
 */
export function verifyPasswordScrypt(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) {
    return false;
  }

  const derivedBuf = crypto.scryptSync(plain, salt, SCRYPT_KEY_LENGTH);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function getPinEncryptionKey(): Buffer {
  const envSecret = process.env.PIN_ENCRYPTION_KEY?.trim();
  const secretSource =
    envSecret && envSecret.length > 0 ? envSecret : FALLBACK_LOCAL_PIN_SECRET;
  return crypto.scryptSync(secretSource, PIN_KEY_SALT, 32);
}

export interface EncryptedPinPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

/**
 * Cifra un PIN operativo con AES-256-GCM para poder revelarlo únicamente
 * a cuentas autenticadas de admin/manager sin guardarlo en texto plano.
 */
export function encryptPinAesGcm(pin: string): EncryptedPinPayload {
  const key = getPinEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  };
}

/**
 * Descifra un PIN operativo almacenado con AES-256-GCM.
 */
export function decryptPinAesGcm(payload: EncryptedPinPayload): string {
  try {
    const key = getPinEncryptionKey();
    const iv = Buffer.from(payload.iv, 'hex');
    const authTag = Buffer.from(payload.authTag, 'hex');
    const ciphertext = Buffer.from(payload.ciphertext, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new AppError(
      409,
      'PIN_KEY_MISMATCH',
      'No se pudo descifrar el PIN actual (la llave PIN_ENCRYPTION_KEY cambió). Genera un nuevo PIN para esta sección.'
    );
  }
}
