import os from 'node:os';
import dotenv from 'dotenv';
import { createApp } from './app';
import { closePosDb, getPosDb } from './db';
import { applyPostgresSchema } from './postgresSchema';
import { seedPosDatabase } from './seed';
import { startScheduledBackups } from './services/backupService';
import { ensureInitialAdminFromEnv } from './services/managementAuthService';
import { ensureDefaultSectionPins } from './services/sectionPinService';

dotenv.config();

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (
        info.family === 'IPv4' &&
        !info.internal &&
        !info.address.startsWith('169.254.')
      ) {
        addresses.push(info.address);
      }
    }
  }
  return addresses;
}

async function bootstrapServer(): Promise<void> {
  const posDb = getPosDb();

  if (posDb.dialect === 'postgres') {
    await applyPostgresSchema(posDb);
  }
  await seedPosDatabase(posDb);
  await ensureInitialAdminFromEnv(posDb);
  await ensureDefaultSectionPins(posDb);

  const stopBackups = startScheduledBackups(posDb);
  const app = createApp(posDb);

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `Servidor FACTURA-PYME activo en http://localhost:${PORT} (motor BD: ${posDb.dialect})`
    );
    if (posDb.dialect === 'sqlite') {
      for (const ip of getLanIpv4Addresses()) {
        console.log(`Acceso LAN (tablets/celulares): http://${ip}:${PORT}`);
      }
    }
  });

  let shuttingDown = false;
  function handleShutdown(): void {
    if (shuttingDown) return;
    shuttingDown = true;
    stopBackups();
    server.close(() => {
      void closePosDb().finally(() => {
        process.exit(0);
      });
    });
  }

  process.on('SIGINT', handleShutdown);
  process.on('SIGTERM', handleShutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('Promesa rechazada no controlada:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Excepción no controlada en servidor:', err);
});

void bootstrapServer().catch((err) => {
  console.error('Error fatal iniciando el servidor FACTURA-PYME:', err);
  process.exit(1);
});
