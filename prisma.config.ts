import { defineConfig } from 'prisma/config';

// Load .env for local CLI usage (migrate, studio). Missing file is fine: CI and
// containers inject variables directly, and `prisma generate` needs no database.
try {
  process.loadEnvFile();
} catch {
  // no .env file
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
