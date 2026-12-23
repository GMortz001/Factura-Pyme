import { Readable } from 'node:stream';
import { google } from 'googleapis';
import type { DbExecutor } from '../databaseAdapter';
import {
  AppError,
  type DriveSyncLogRow,
  type DriveSyncStatus,
} from '../types';
import {
  generateArqueoExcelExport,
  type ExportPeriod,
} from './reportExportService';

export interface DriveSyncLogDto {
  id: number;
  period: ExportPeriod;
  filename: string;
  drive_file_id: string | null;
  drive_web_view_link: string | null;
  triggered_by: string;
  status: DriveSyncStatus;
  error_message: string | null;
  created_at: string;
}

export interface DriveStatusDto {
  configured: boolean;
  status_label: string;
  missing_env_vars: string[];
  folder_id_preview: string | null;
  service_account_email: string | null;
  last_sync: DriveSyncLogDto | null;
  recent_syncs: DriveSyncLogDto[];
}

export interface DriveUploadResultDto {
  uploaded: boolean;
  configured: boolean;
  status: DriveSyncStatus;
  filename: string;
  drive_file_id: string | null;
  drive_web_view_link: string | null;
  synced_at: string;
  message: string;
}

export interface DriveTransportUploadInput {
  folderId: string;
  serviceAccountEmail: string;
  privateKey: string;
  filename: string;
  contentType: string;
  contentBuffer: Buffer;
}

export interface DriveTransportUploadOutput {
  fileId: string;
  webViewLink: string | null;
}

export type DriveTransportFn = (
  input: DriveTransportUploadInput
) => Promise<DriveTransportUploadOutput>;

let testDriveTransport: DriveTransportFn | null = null;

/**
 * Permite inyectar un transporte simulado durante pruebas automatizadas offline
 * sin requerir credenciales reales ni acceso externo a Google APIs.
 */
export function setDriveTransportForTests(transport: DriveTransportFn | null): void {
  testDriveTransport = transport;
}

function normalizePrivateKey(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\n/g, '\n');
}

function readDriveEnvConfig(): {
  configured: boolean;
  missingEnvVars: string[];
  folderId: string;
  serviceAccountEmail: string;
  privateKey: string;
} {
  const folderId = (process.env.GOOGLE_DRIVE_FOLDER_ID ?? '').trim();
  const serviceAccountEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? '').trim();
  const rawKey = (process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? '').trim();
  const privateKey = rawKey.length > 0 ? normalizePrivateKey(rawKey) : '';

  const missingEnvVars: string[] = [];
  if (!folderId) missingEnvVars.push('GOOGLE_DRIVE_FOLDER_ID');
  if (!serviceAccountEmail) missingEnvVars.push('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  if (!privateKey) missingEnvVars.push('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');

  return {
    configured: missingEnvVars.length === 0,
    missingEnvVars,
    folderId,
    serviceAccountEmail,
    privateKey,
  };
}

export function isGoogleDriveConfigured(): boolean {
  return readDriveEnvConfig().configured;
}

function mapDriveLogToDto(row: DriveSyncLogRow): DriveSyncLogDto {
  return {
    id: row.id,
    period: row.period,
    filename: row.filename,
    drive_file_id: row.drive_file_id,
    drive_web_view_link: row.drive_web_view_link,
    triggered_by: row.triggered_by,
    status: row.status,
    error_message: row.error_message,
    created_at: row.created_at,
  };
}

function buildFolderPreview(folderId: string): string {
  if (folderId.length <= 10) return folderId;
  return `${folderId.slice(0, 6)}...${folderId.slice(-4)}`;
}

export async function getDriveSyncStatus(db: DbExecutor): Promise<DriveStatusDto> {
  const cfg = readDriveEnvConfig();
  const recentRows = await db.all<DriveSyncLogRow>(
    `SELECT id, period, filename, drive_file_id, drive_web_view_link,
            triggered_by, status, error_message, created_at
     FROM drive_sync_logs
     ORDER BY created_at DESC, id DESC
     LIMIT 10`
  );

  const recentSyncs = recentRows.map(mapDriveLogToDto);
  const lastSuccessOrAny =
    recentSyncs.find((s) => s.status === 'SUCCESS') ?? recentSyncs[0] ?? null;

  return {
    configured: cfg.configured,
    status_label: cfg.configured ? 'Google Drive conectado' : 'Drive no configurado',
    missing_env_vars: cfg.missingEnvVars,
    folder_id_preview: cfg.configured ? buildFolderPreview(cfg.folderId) : null,
    service_account_email: cfg.configured ? cfg.serviceAccountEmail : null,
    last_sync: lastSuccessOrAny,
    recent_syncs: recentSyncs,
  };
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function uploadWithGoogleApis(
  input: DriveTransportUploadInput
): Promise<DriveTransportUploadOutput> {
  const auth = new google.auth.JWT({
    email: input.serviceAccountEmail,
    key: input.privateKey,
    scopes: ['https://www.googleapis.com/auth/drive'],
  });

  const drive = google.drive({ version: 'v3', auth });
  const safeName = escapeDriveQueryLiteral(input.filename);
  const safeFolder = escapeDriveQueryLiteral(input.folderId);

  const existing = await drive.files.list({
    q: `'${safeFolder}' in parents and name = '${safeName}' and trashed = false`,
    fields: 'files(id, name, webViewLink)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  const existingFile = existing.data.files?.[0];
  const media = {
    mimeType: 'application/vnd.ms-excel',
    body: Readable.from([input.contentBuffer]),
  };

  if (existingFile?.id) {
    const updated = await drive.files.update({
      fileId: existingFile.id,
      media,
      fields: 'id, webViewLink',
      supportsAllDrives: true,
    });
    return {
      fileId: updated.data.id ?? existingFile.id,
      webViewLink: updated.data.webViewLink ?? existingFile.webViewLink ?? null,
    };
  }

  const created = await drive.files.create({
    requestBody: {
      name: input.filename,
      parents: [input.folderId],
    },
    media,
    fields: 'id, webViewLink',
    supportsAllDrives: true,
  });

  if (!created.data.id) {
    throw new Error('Google Drive no devolvió un ID de archivo válido.');
  }

  return {
    fileId: created.data.id,
    webViewLink: created.data.webViewLink ?? null,
  };
}

export async function uploadReportExcelToDrive(
  db: DbExecutor,
  options: {
    period?: string | undefined;
    date?: string | undefined;
    shiftId?: number | undefined;
    month?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
    triggeredBy?: string | undefined;
  }
): Promise<DriveUploadResultDto> {
  const rawPeriod = (options.period ?? 'DAY').trim().toUpperCase();
  const period: ExportPeriod =
    rawPeriod === 'WEEK' || rawPeriod === 'MONTH' ? rawPeriod : 'DAY';

  const exported = await generateArqueoExcelExport(db, {
    period,
    ...(options.date ? { date: options.date } : {}),
    ...(options.shiftId !== undefined ? { shiftId: options.shiftId } : {}),
    ...(options.month ? { month: options.month } : {}),
    ...(options.startDate ? { startDate: options.startDate } : {}),
    ...(options.endDate ? { endDate: options.endDate } : {}),
  });

  const triggeredBy =
    options.triggeredBy && options.triggeredBy.trim().length > 0
      ? options.triggeredBy.trim().slice(0, 80)
      : 'POS';
  const nowIso = new Date().toISOString();
  const cfg = readDriveEnvConfig();

  if (!cfg.configured) {
    await db.run(
      `INSERT INTO drive_sync_logs (
         period, filename, drive_file_id, drive_web_view_link, triggered_by, status, error_message, created_at
       ) VALUES (?, ?, NULL, NULL, ?, 'SKIPPED_UNCONFIGURED', ?, ?)`,
      [
        period,
        exported.filename,
        triggeredBy,
        `Variables pendientes: ${cfg.missingEnvVars.join(', ')}`,
        nowIso,
      ]
    );

    return {
      uploaded: false,
      configured: false,
      status: 'SKIPPED_UNCONFIGURED',
      filename: exported.filename,
      drive_file_id: null,
      drive_web_view_link: null,
      synced_at: nowIso,
      message:
        'Drive no configurado. Puedes descargar el Excel localmente mientras se configuran las variables de entorno en el servidor.',
    };
  }

  const transport = testDriveTransport ?? uploadWithGoogleApis;
  try {
    const uploadResult = await transport({
      folderId: cfg.folderId,
      serviceAccountEmail: cfg.serviceAccountEmail,
      privateKey: cfg.privateKey,
      filename: exported.filename,
      contentType: exported.contentType,
      contentBuffer: Buffer.from(exported.xml, 'utf-8'),
    });

    await db.run(
      `INSERT INTO drive_sync_logs (
         period, filename, drive_file_id, drive_web_view_link, triggered_by, status, error_message, created_at
       ) VALUES (?, ?, ?, ?, ?, 'SUCCESS', NULL, ?)`,
      [
        period,
        exported.filename,
        uploadResult.fileId,
        uploadResult.webViewLink,
        triggeredBy,
        nowIso,
      ]
    );

    return {
      uploaded: true,
      configured: true,
      status: 'SUCCESS',
      filename: exported.filename,
      drive_file_id: uploadResult.fileId,
      drive_web_view_link: uploadResult.webViewLink,
      synced_at: nowIso,
      message: `Reporte ${exported.filename} enviado correctamente a Google Drive.`,
    };
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : 'Error desconocido conectando con Google Drive.';
    await db.run(
      `INSERT INTO drive_sync_logs (
         period, filename, drive_file_id, drive_web_view_link, triggered_by, status, error_message, created_at
       ) VALUES (?, ?, NULL, NULL, ?, 'FAILED', ?, ?)`,
      [period, exported.filename, triggeredBy, detail.slice(0, 300), nowIso]
    );

    throw new AppError(
      502,
      'DRIVE_UPLOAD_FAILED',
      `No se pudo subir el reporte a Google Drive: ${detail}`
    );
  }
}
