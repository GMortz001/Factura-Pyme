import path from 'node:path';
import dotenv from 'dotenv';
import { PostgresAdapter, type PosDatabase } from '../databaseAdapter';
import { createDatabase, wrapSqliteAsPosDb, type SqliteDatabase } from '../db';
import { runDatabaseBackup } from '../services/backupService';
import {
  resetOperationalDataPos,
  type OperationalResetResult,
} from '../services/operationalResetService';

dotenv.config();

type ResetTarget = 'sqlite' | 'supabase';

function parseTarget(argv: readonly string[]): ResetTarget {
  const raw = argv.find((a) => a.startsWith('--target='))?.split('=')[1]?.trim().toLowerCase();
  if (!raw || raw === 'sqlite') return 'sqlite';
  if (raw === 'supabase' || raw === 'postgres') return 'supabase';
  throw new Error(`Destino inválido: ${raw}. Usa --target=sqlite o --target=supabase.`);
}

function printReport(result: OperationalResetResult): void {
  console.log(`\nLimpieza operativa completada (${result.dialect}).`);
  console.log('\nTablas purgadas (antes -> después):');
  for (const [table, before] of Object.entries(result.purgedBefore)) {
    console.log(`  - ${table.padEnd(26)} ${String(before).padStart(5)} -> ${result.purgedAfter[table] ?? 0}`);
  }
  console.log('\nTablas conservadas (antes -> después):');
  for (const [table, before] of Object.entries(result.preservedBefore)) {
    console.log(`  - ${table.padEnd(26)} ${String(before).padStart(5)} -> ${result.preservedAfter[table] ?? 0}`);
  }
  console.log(
    `\nConsecutivo interno de ticket: ${result.ticketSequenceValue} (la próxima factura será ${String(result.ticketSequenceValue + 1).padStart(4, '0')}).`
  );
}

async function main(): Promise<void> {
  const target = parseTarget(process.argv);
  const skipBackup = process.argv.includes('--no-backup');
  let posDb: PosDatabase;
  let rawSqlite: SqliteDatabase | null = null;

  if (target === 'supabase') {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error('Falta DATABASE_URL para limpiar Supabase/PostgreSQL.');
    }
    posDb = new PostgresAdapter(databaseUrl);
    await posDb.ping();
  } else {
    // Siempre SQLite local explícito, aunque exista DATABASE_URL en .env
    const sqlitePath =
      process.env.DB_PATH?.trim() || path.resolve(__dirname, '..', '..', 'data', 'factura-pyme.db');
    console.log(`[reset] SQLite local: ${sqlitePath}`);
    rawSqlite = createDatabase(sqlitePath);
    if (!skipBackup) {
      const backup = await runDatabaseBackup(rawSqlite);
      console.log(`[reset] Respaldo previo creado: ${backup.filename}`);
    }
    posDb = wrapSqliteAsPosDb(rawSqlite);
  }

  try {
    const result = await resetOperationalDataPos(posDb);
    printReport(result);
    if (rawSqlite) {
      // Consolida el WAL en el archivo principal para dejar la base compacta
      rawSqlite.pragma('wal_checkpoint(TRUNCATE)');
    }
  } finally {
    if (rawSqlite) {
      rawSqlite.close();
    } else {
      await posDb.close();
    }
  }
}

main().catch((err) => {
  console.error('[reset] Error en limpieza operativa:', err);
  process.exit(1);
});
