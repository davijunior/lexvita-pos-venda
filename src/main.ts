import { buildApp } from './composition.js';
import { loadConfig } from './config.js';
import { createPool, waitForDatabase } from './infra/db/pool.js';
import { migrate } from './infra/db/schema.js';
import { seedDatabase } from './infra/db/seed.js';
import { logger } from './infra/logger.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const pool = createPool(cfg);
  await waitForDatabase(pool);
  await migrate(pool);
  if (cfg.SEED_ON_START) {
    await seedDatabase(pool);
    logger.info('carga inicial aplicada (dados fictícios)');
  }
  const server = buildApp(cfg, pool).listen(cfg.PORT, () => logger.info('serviço no ar', { port: cfg.PORT }));

  const shutdown = () => {
    server.close(() => {
      void pool.end().then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err: unknown) => {
  logger.error('falha ao iniciar', { message: err instanceof Error ? err.message : 'desconhecido' });
  process.exit(1);
});
