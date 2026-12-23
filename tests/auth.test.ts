import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { sha256 } from '../src/lib/crypto.js';
import type { Repositories } from '../src/repositories/types.js';
import { createTestApp, registerUser } from './helpers.js';

let app: App;
let repos: Repositories;

beforeEach(async () => {
  ({ app, repos } = await createTestApp());
});
afterEach(() => app.close());

const post = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url, payload });

describe('POST /auth/register', () => {
  it('creates a user, hashes the password and returns a token pair', async () => {
    const res = await post('/auth/register', {
      email: 'Alice@Example.com',
      password: 'super-secret-pw',
      name: 'Alice',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user).toMatchObject({ email: 'alice@example.com', name: 'Alice' });
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.tokens).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });

    const stored = await repos.users.findByEmail('alice@example.com');
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('rejects a duplicate email (case-insensitive) with 409', async () => {
    await post('/auth/register', { email: 'bob@example.com', password: 'password-123' });
    const res = await post('/auth/register', {
      email: 'BOB@example.com',
      password: 'password-456',
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
  });

  it.each([
    ['email', { email: 'not-an-email', password: 'long-enough-pw' }],
    ['password', { email: 'dave@example.com', password: 'short' }],
  ])('rejects an invalid %s with a field-level validation error', async (field, payload) => {
    const res = await post('/auth/register', payload);

    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details[0].field).toBe(field);
  });
});

describe('POST /auth/login', () => {
  beforeEach(async () => {
    await post('/auth/register', { email: 'carol@example.com', password: 'carol-password' });
  });

  it('returns tokens for valid credentials', async () => {
    const res = await post('/auth/login', {
      email: 'carol@example.com',
      password: 'carol-password',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().tokens.accessToken).toEqual(expect.any(String));
  });

  it.each([
    ['wrong password', 'carol@example.com', 'nope-nope-nope'],
    ['unknown email', 'nobody@example.com', 'carol-password'],
  ])('returns the same 401 for %s', async (_case, email, password) => {
    const res = await post('/auth/login', { email, password });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    });
  });
});

describe('GET /auth/me', () => {
  it('returns the current user for a valid access token', async () => {
    const user = await registerUser(app);
    const res = await app.inject({ method: 'GET', url: '/auth/me', headers: user.auth });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: user.id, email: user.email });
  });

  it.each([
    ['no header', {}],
    ['malformed token', { authorization: 'Bearer not.a.jwt' }],
    ['token signed with another secret', { authorization: `Bearer ${forgedToken()}` }],
  ])('rejects %s with 401', async (_case, headers) => {
    const res = await app.inject({ method: 'GET', url: '/auth/me', headers });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });
});

describe('refresh token rotation', () => {
  it('issues a new pair and revokes the presented refresh token', async () => {
    const user = await registerUser(app);

    const res = await post('/auth/refresh', { refreshToken: user.refreshToken });
    expect(res.statusCode).toBe(200);
    const rotated = res.json();
    expect(rotated.refreshToken).not.toBe(user.refreshToken);

    const me = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${rotated.accessToken}` },
    });
    expect(me.statusCode).toBe(200);

    const old = await repos.refreshTokens.findByHash(sha256(user.refreshToken));
    expect(old?.revokedAt).toBeInstanceOf(Date);
  });

  it('stores only a hash of the refresh token', async () => {
    const user = await registerUser(app);
    const stored = await repos.refreshTokens.findByHash(sha256(user.refreshToken));
    expect(stored).not.toBeNull();
    expect(stored?.tokenHash).not.toBe(user.refreshToken);
  });

  it('treats reuse of a rotated token as theft and revokes the whole family', async () => {
    const user = await registerUser(app);
    const first = (await post('/auth/refresh', { refreshToken: user.refreshToken })).json();

    // Attacker replays the original token.
    const replay = await post('/auth/refresh', { refreshToken: user.refreshToken });
    expect(replay.statusCode).toBe(401);

    // The legitimate client's latest token is now revoked as well.
    const legit = await post('/auth/refresh', { refreshToken: first.refreshToken });
    expect(legit.statusCode).toBe(401);
  });

  it('rejects unknown and expired refresh tokens', async () => {
    expect((await post('/auth/refresh', { refreshToken: 'garbage' })).statusCode).toBe(401);

    const user = await registerUser(app);
    await repos.refreshTokens.create({
      userId: user.id,
      tokenHash: sha256('expired-token'),
      expiresAt: new Date(Date.now() - 1000),
    });
    expect((await post('/auth/refresh', { refreshToken: 'expired-token' })).statusCode).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the refresh token so it can no longer be used', async () => {
    const user = await registerUser(app);

    const res = await post('/auth/logout', { refreshToken: user.refreshToken });
    expect(res.statusCode).toBe(204);

    const refresh = await post('/auth/refresh', { refreshToken: user.refreshToken });
    expect(refresh.statusCode).toBe(401);
  });

  it('is idempotent for unknown tokens', async () => {
    expect((await post('/auth/logout', { refreshToken: 'unknown' })).statusCode).toBe(204);
  });
});

describe('rate limiting', () => {
  it('limits auth endpoints and returns the standard error shape', async () => {
    const limited = await createTestApp({ env: { AUTH_RATE_LIMIT_MAX: '3' } });
    try {
      const attempt = () =>
        limited.app.inject({
          method: 'POST',
          url: '/auth/login',
          payload: { email: 'x@example.com', password: 'whatever' },
        });
      for (let i = 0; i < 3; i++) expect((await attempt()).statusCode).toBe(401);

      const res = await attempt();
      expect(res.statusCode).toBe(429);
      expect(res.headers['retry-after']).toBeDefined();
      expect(res.json().error).toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });

      // Non-auth routes are not limited.
      const health = await limited.app.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).toBe(200);
    } finally {
      await limited.app.close();
    }
  });
});

function forgedToken(): string {
  // A structurally valid HS256 JWT signed with a different key.
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: 'x', email: 'x@example.com' })}.invalidsignature`;
}
