import dotenv from 'dotenv';
import { PostgresAdapter } from '../databaseAdapter';
import { applyPostgresSchema } from '../postgresSchema';
import { seedPosDatabase } from '../seed';
import { ensureInitialAdminFromEnv } from '../services/managementAuthService';
import { ensureDefaultSectionPins } from '../services/sectionPinService';

dotenv.config();

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      'Falta la variable DATABASE_URL. Configura la cadena PostgreSQL de Supabase antes de ejecutar db:init:supabase.'
    );
  }

  const pgDb = new PostgresAdapter(databaseUrl);
  try {
    console.log('[initPostgresSchema] Verificando conexión a Supabase/PostgreSQL...');
    await pgDb.ping();

    console.log('[initPostgresSchema] Aplicando esquema server/supabase/schema.sql...');
    await applyPostgresSchema(pgDb);

    console.log('[initPostgresSchema] Sembrando catálogo oficial Buona Pizza...');
    const seedSummary = await seedPosDatabase(pgDb);

    await ensureInitialAdminFromEnv(pgDb);
    await ensureDefaultSectionPins(pgDb);

    console.log(
      `[initPostgresSchema] Listo: ${seedSummary.categoriesCount} categorías, ${seedSummary.productsCount} productos, ${seedSummary.ingredientsCount} ingredientes.`
    );
  } finally {
    await pgDb.close();
  }
}

main().catch((err) => {
  console.error('[initPostgresSchema] Error:', err);
  process.exit(1);
});
