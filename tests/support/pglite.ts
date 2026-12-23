import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const MIGRATIONS_DIR = join(import.meta.dirname, '../../prisma/migrations');

/**
 * Starts PGlite (PostgreSQL compiled to WASM, in-process) behind a Unix socket,
 * applies the real migration SQL, and returns a PrismaClient connected to it via
 * the same `pg` driver adapter used in production. No Postgres install needed.
 */
export async function startPrismaOnPglite() {
  const db = await PGlite.create();
  const migrations = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of migrations) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8'));
  }

  // libpq convention: a socket named .s.PGSQL.<port> inside the "host" directory.
  const socketDir = mkdtempSync(join(tmpdir(), 'pglite-'));
  // With the default limit of 1 connection, the next query after a server-side
  // error (e.g. a unique violation) failed with EPIPE; a higher limit avoids it.
  const server = new PGLiteSocketServer({
    db,
    path: join(socketDir, '.s.PGSQL.5432'),
    maxConnections: 10,
  });
  await server.start();

  // PGlite has a single session underneath, so use one pooled connection to
  // avoid interleaving statements from concurrent transactions.
  const adapter = new PrismaPg({
    host: socketDir,
    port: 5432,
    user: 'postgres',
    database: 'postgres',
    max: 1,
  });
  const prisma = new PrismaClient({ adapter });

  return {
    prisma,
    /** Removes all rows between tests. */
    async reset() {
      await db.exec('TRUNCATE users, refresh_tokens, projects, tasks CASCADE');
    },
    async stop() {
      await prisma.$disconnect();
      await server.stop();
      await db.close();
      rmSync(socketDir, { recursive: true, force: true });
    },
  };
}
