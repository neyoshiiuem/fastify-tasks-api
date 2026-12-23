import { PrismaPg } from '@prisma/adapter-pg';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createPrismaRepositories } from './repositories/prisma/index.js';

async function main() {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: rely on the real environment.
  }

  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: config.databaseUrl }),
  });
  const app = await buildApp({ config, repos: createPrismaRepositories(prisma) });
  app.addHook('onClose', () => prisma.$disconnect());

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, 'shutting down');
      app.close().then(
        () => process.exit(0),
        (err: unknown) => {
          app.log.error({ err }, 'error during shutdown');
          process.exit(1);
        },
      );
    });
  }

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
