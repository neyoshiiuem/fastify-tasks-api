import { buildApp, type App } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createArgon2Hasher } from '../src/lib/password.js';
import { createMemoryRepositories } from '../src/repositories/memory/index.js';
import type { Repositories } from '../src/repositories/types.js';

export const testConfig = (overrides: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://unused/in-memory',
    JWT_ACCESS_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    AUTH_RATE_LIMIT_MAX: '1000',
    ...overrides,
  });

// Real argon2id, minimal cost: same code path as production, fast tests.
const testHasher = createArgon2Hasher({ memoryCost: 1024, timeCost: 2 });

export async function createTestApp(
  opts: { env?: Record<string, string>; repos?: Repositories } = {},
): Promise<{ app: App; repos: Repositories }> {
  const repos = opts.repos ?? createMemoryRepositories();
  const app = await buildApp({
    config: testConfig(opts.env),
    repos,
    hasher: testHasher,
    logger: false,
  });
  await app.ready();
  return { app, repos };
}

export interface TestUser {
  id: string;
  email: string;
  accessToken: string;
  refreshToken: string;
  auth: { authorization: string };
}

let counter = 0;

export async function registerUser(app: App, email?: string): Promise<TestUser> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email: email ?? `user${++counter}@example.com`, password: 'correct-horse-battery' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const body = res.json();
  return {
    id: body.user.id,
    email: body.user.email,
    accessToken: body.tokens.accessToken,
    refreshToken: body.tokens.refreshToken,
    auth: { authorization: `Bearer ${body.tokens.accessToken}` },
  };
}
