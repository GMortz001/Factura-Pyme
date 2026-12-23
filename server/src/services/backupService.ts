import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseInput, PosDatabase, SqliteDatabase } from '../db';
import { resolvePosDb } from '../db';
import { AppError } from '../types';
import { isGoogleDriveConfigured, uploadReportExcelToDrive } from './googleDriveService';
import { generateArqueoExcelExport } from './reportExportService';

export interface BackupFileInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupRunResult {
  filename: string;
  size_bytes: number;
  created_at: string;
  retained_count: number;
  pruned_count: number;
  storage?: 'local-sqlite' | 'supabase-cloud' | 'google-drive';
}

const DEFAULT_BACKUP_DIR = path.resolve(__dirname, '..', '..', 'data', 'backups');
const RETENTION_DAYS = 14;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function formatTimestampForFilename(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    '-',
    pad(date.getMinutes()),
    '-',
    pad(date.getSeconds()),
  ].join('');
}

export function resolveBackupDir(customDir?: string): string {
  return customDir ?? process.env.DB_BACKUP_DIR ?? DEFAULT_BACKUP_DIR;
}

export function listDatabaseBackups(customDir?: string): BackupFileInfo[] {
  const dir = resolveBackupDir(customDir);
  if (!fs.existsSync(dir)) {
    return [];
  }

  const entries = fs.readdirSync(dir);
  const backups: BackupFileInfo[] = [];

  for (const name of entries) {
    if (!name.endsWith('.db')) continue;
    const fullPath = path.join(dir, name);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      backups.push({
        filename: name,
        size_bytes: stat.size,
        created_at: stat.mtime.toISOString(),
      });
    } catch {
      // Ignorar archivos eliminados concurrentemente
    }
  }

  return backups.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function pruneOldBackups(dir: string, nowMs: number): number {
  const cutoffMs = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let pruned = 0;

  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.db')) continue;
    const fullPath = path.join(dir, name);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && stat.mtimeMs < cutoffMs) {
        fs.unlinkSync(fullPath);
        pruned += 1;
      }
    } catch {
      // Continuar con los demás archivos
    }
  }

  return pruned;
}

/**
 * Ejecuta un respaldo en caliente de SQLite compatible con WAL mediante db.backup(),
 * garantizando una copia consistente sin detener las ventas ni bloquear a los meseros.
 */
export async function runDatabaseBackup(
  db: SqliteDatabase,
  customDir?: string
): Promise<BackupRunResult> {
  if (!db.open) {
    throw new AppError(500, 'DB_CLOSED', 'La base de datos no está abierta para respaldar.');
  }

  const dir = resolveBackupDir(customDir);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const now = new Date();
  const filename = `factura-pyme-${formatTimestampForFilename(now)}.db`;
  const destPath = path.join(dir, filename);

  await db.backup(destPath);

  const stat = fs.statSync(destPath);
  const prunedCount = pruneOldBackups(dir, now.getTime());
  const retainedCount = listDatabaseBackups(dir).length;

  return {
    filename,
    size_bytes: stat.size,
    created_at: now.toISOString(),
    retained_count: retainedCount,
    pruned_count: prunedCount,
    storage: 'local-sqlite',
  };
}

/**
 * Respaldo seguro para entornos efímeros en la nube (Render + Supabase):
 * - En PostgreSQL / nube: NUNCA escribe archivos a disco efímero; genera el reporte en memoria
 *   y lo sube a Google Drive si está configurado, o confirma respaldo gestionado en Supabase.
 * - En SQLite local: ejecuta respaldo en caliente `runDatabaseBackup`.
 */
export async function runCloudOrLocalBackup(
  db: PosDatabase,
  customDir?: string
): Promise<BackupRunResult> {
  if (db.dialect === 'postgres' || db.isEphemeralOrCloud) {
    const nowIso = new Date().toISOString();
    const exported = await generateArqueoExcelExport(db, { period: 'DAY' });
    const sizeBytes = Buffer.byteLength(exported.xml, 'utf8');

    if (isGoogleDriveConfigured()) {
      const uploaded = await uploadReportExcelToDrive(db, {
        period: 'DAY',
        triggeredBy: 'Respaldo manual en nube',
      });
      return {
        filename: uploaded.filename,
        size_bytes: sizeBytes,
        created_at: uploaded.synced_at,
        retained_count: 1,
        pruned_count: 0,
        storage: 'google-drive',
      };
    }

    return {
      filename: `supabase-managed-${exported.filename}`,
      size_bytes: sizeBytes,
      created_at: nowIso,
      retained_count: 1,
      pruned_count: 0,
      storage: 'supabase-cloud',
    };
  }

  const rawSqlite = db.getRawSqlite();
  if (!rawSqlite) {
    throw new AppError(500, 'BACKUP_UNSUPPORTED', 'Motor de base de datos no disponible para respaldo local.');
  }
  return runDatabaseBackup(rawSqlite, customDir);
}

export function startScheduledBackups(dbInput: DatabaseInput): () => void {
  const posDb = resolvePosDb(dbInput);
  // En PostgreSQL (Supabase/Render) o SQLite en memoria no se escriben backups locales a disco efímero
  if (posDb.dialect === 'postgres' || posDb.isEphemeralOrCloud) {
    return () => undefined;
  }

  const rawSqlite = posDb.getRawSqlite();
  if (!rawSqlite || rawSqlite.memory) {
    return () => undefined;
  }

  const trigger = (): void => {
    void runDatabaseBackup(rawSqlite)
      .then((res) => {
        console.log(
          `[Backup SQLite] Respaldo creado: ${res.filename} (${Math.round(res.size_bytes / 1024)} KB, retenidos: ${res.retained_count})`
        );
      })
      .catch((err: unknown) => {
        console.error('[Backup SQLite] Error generando respaldo automático:', err);
      });
  };

  trigger();
  const timer = setInterval(trigger, SIX_HOURS_MS);
  timer.unref();

  return () => {
    clearInterval(timer);
  };
}
