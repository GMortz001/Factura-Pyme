import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors, { type CorsOptions } from 'cors';
import { resolvePosDb, type DatabaseInput } from './db';
import { createAuthRouter } from './routes/authRoutes';
import { createManagementRouter } from './routes/managementRoutes';
import { createMenuRouter } from './routes/menuRoutes';
import { createTableRouter } from './routes/tableRoutes';
import { createOrderRouter } from './routes/orderRoutes';
import { createKdsRouter } from './routes/kdsRoutes';
import { createSessionRouter } from './routes/sessionRoutes';
import { createReportRouter } from './routes/reportRoutes';
import { createDeviceRouter } from './routes/deviceRoutes';
import { validateSectionSessionToken } from './services/sessionControlService';
import { AppError } from './types';

const DEFAULT_ALLOWED_ORIGIN_PATTERNS: readonly RegExp[] = [
  /^https:\/\/[a-z0-9-]+\.onrender\.com$/i,
  /^capacitor:\/\/localhost$/i,
  /^ionic:\/\/localhost$/i,
  /^https?:\/\/localhost(?::\d+)?$/i,
  /^https?:\/\/127\.0\.0\.1(?::\d+)?$/i,
  /^http:\/\/192\.168\.\d{1,3}\.\d{1,3}(?::\d+)?$/,
  /^http:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d+)?$/,
  /^http:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}(?::\d+)?$/,
];

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  // Peticiones sin Origin (curl, cron-job.org, apps nativas, mismo origen) siempre permitidas
  if (!origin) {
    return true;
  }

  const rawEnv = process.env.CORS_ALLOWED_ORIGINS?.trim();
  if (rawEnv === '*') {
    return true;
  }

  if (rawEnv) {
    const explicit = rawEnv
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (explicit.includes(origin)) {
      return true;
    }
  }

  return DEFAULT_ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
}

export function createApp(customDb?: DatabaseInput): Express {
  const app = express();

  // Detrás del proxy TLS de Render necesitamos confiar en X-Forwarded-For / X-Forwarded-Proto
  app.set('trust proxy', 1);

  const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
      if (isAllowedCorsOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(
        new AppError(
          403,
          'CORS_ORIGIN_FORBIDDEN',
          `Origen no autorizado por CORS: ${origin ?? 'desconocido'}`
        )
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Access-Role',
      'X-Section-Token',
    ],
    exposedHeaders: ['Content-Disposition'],
  };

  app.use(cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));

  // Endpoint liviano y real de salud para Render y pings programados (ej. cron-job.org)
  app.get('/api/health', async (_req, res) => {
    const posDb = resolvePosDb(customDb);
    const startedAt = Date.now();
    try {
      await posDb.ping();
      res.status(200).json({
        status: 'ok',
        database: {
          dialect: posDb.dialect,
          connected: true,
          latency_ms: Date.now() - startedAt,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Error de conexión a base de datos';
      res.status(503).json({
        status: 'degraded',
        database: {
          dialect: posDb.dialect,
          connected: false,
          error: detail,
        },
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.use('/api/auth', createAuthRouter(customDb));
  app.use('/api/management', createManagementRouter(customDb));

  // Si un dispositivo operativo envía X-Section-Token, valida inmediatamente contra la BD
  app.use('/api', async (req, _res, next) => {
    const sectionToken = req.header('x-section-token');
    if (sectionToken && sectionToken.trim().length > 0) {
      const posDb = resolvePosDb(customDb);
      await validateSectionSessionToken(posDb, sectionToken);
    }
    next();
  });

  app.use('/api/menu', createMenuRouter(customDb));
  app.use('/api/tables', createTableRouter(customDb));
  app.use('/api/orders', createOrderRouter(customDb));
  app.use('/api/kds', createKdsRouter(customDb));
  app.use('/api/sessions', createSessionRouter(customDb));
  app.use('/api/reports', createReportRouter(customDb));
  app.use('/api/devices', createDeviceRouter(customDb));

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'La ruta solicitada no existe en la API.',
      },
    });
  });

  // En despliegues integrados, sirve el frontend compilado (client/dist) desde el mismo proceso
  const clientDistDir = path.resolve(__dirname, '..', '..', 'client', 'dist');
  const clientIndexHtml = path.join(clientDistDir, 'index.html');
  if (fs.existsSync(clientIndexHtml)) {
    app.use(express.static(clientDistDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(clientIndexHtml);
    });
  } else {
    app.use((_req, res) => {
      res.status(404).json({
        error: {
          code: 'ROUTE_NOT_FOUND',
          message: 'La ruta solicitada no existe en la API.',
        },
      });
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
      });
      return;
    }

    if (
      err instanceof SyntaxError &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number' &&
      (err as { status: number }).status === 400
    ) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON_PAYLOAD',
          message: 'El cuerpo de la petición contiene JSON malformado.',
        },
      });
      return;
    }

    console.error('Error inesperado en el servidor:', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Ocurrió un error interno procesando la solicitud.',
      },
    });
  });

  return app;
}
