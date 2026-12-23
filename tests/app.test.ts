import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { ConfigError, loadConfig } from '../src/config/env.js';
import { createTestApp } from './helpers.js';

let app: App;
beforeAll(async () => {
  ({ app } = await createTestApp());
});
afterAll(() => app.close());

describe('platform', () => {
  it('serves a health check', async () => {
    const res = await app.inject({ url: '/health' });
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('sets security headers via helmet', async () => {
    const res = await app.inject({ url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('answers CORS preflight requests', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/projects',
      headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBeDefined();
  });

  it('returns the standard error shape for unknown routes and malformed JSON', async () => {
    const notFound = await app.inject({ url: '/nope' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json()).toEqual({
      error: { statusCode: 404, code: 'NOT_FOUND', message: 'Route GET /nope not found' },
    });

    const badJson = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"email":',
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json().error).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('serves the OpenAPI document and Swagger UI', async () => {
    const spec = await app.inject({ url: '/docs/json' });
    expect(spec.statusCode).toBe(200);
    const doc = spec.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/auth/login',
        '/projects/{id}',
        '/projects/{projectId}/tasks',
        '/tasks/{id}',
      ]),
    );
    expect(doc.components.schemas).toHaveProperty('Task');

    const ui = await app.inject({ url: '/docs/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
  });
});

describe('loadConfig', () => {
  it('applies defaults and parses numbers and CORS origins', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgresql://localhost/db',
      JWT_ACCESS_SECRET: 'x'.repeat(32),
      PORT: '8080',
      CORS_ORIGIN: 'https://a.example, https://b.example',
    });
    expect(config.port).toBe(8080);
    expect(config.jwt.accessTokenTtlSeconds).toBe(900);
    expect(config.corsOrigin).toEqual(['https://a.example', 'https://b.example']);
  });

  it('reports every invalid variable at once', () => {
    let error: unknown;
    try {
      loadConfig({ JWT_ACCESS_SECRET: 'too-short', PORT: 'abc' });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as ConfigError).message;
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('JWT_ACCESS_SECRET');
    expect(message).toContain('PORT');
  });
});
