import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { createPrismaRepositories } from '../src/repositories/prisma/index.js';
import { createTestApp, registerUser } from './helpers.js';
import { startPrismaOnPglite } from './support/pglite.js';

// The full HTTP stack on top of Prisma + PostgreSQL (PGlite), covering the
// main user journey end to end. Detailed edge cases live in the faster
// in-memory suites.
describe('end to end on PostgreSQL (PGlite)', () => {
  let pg: Awaited<ReturnType<typeof startPrismaOnPglite>>;
  let app: App;

  beforeAll(async () => {
    pg = await startPrismaOnPglite();
    ({ app } = await createTestApp({ repos: createPrismaRepositories(pg.prisma) }));
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await pg.stop();
  });

  it('register -> project -> tasks -> isolation -> refresh rotation -> logout', async () => {
    const alice = await registerUser(app, 'alice.e2e@example.com');
    const bob = await registerUser(app, 'bob.e2e@example.com');

    const duplicate = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'ALICE.e2e@example.com', password: 'another-password' },
    });
    expect(duplicate.statusCode).toBe(409);

    const project = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: alice.auth,
      payload: { name: 'E2E' },
    });
    expect(project.statusCode).toBe(201);
    const projectId: string = project.json().id;

    for (const payload of [
      { title: 'low', priority: 'low' },
      { title: 'high', priority: 'high', dueDate: '2027-01-01T00:00:00.000Z' },
      { title: 'done', status: 'done' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: `/projects/${projectId}/tasks`,
        headers: alice.auth,
        payload,
      });
      expect(res.statusCode).toBe(201);
    }

    const list = await app.inject({
      url: `/projects/${projectId}/tasks?status=todo&sortBy=priority&order=desc`,
      headers: alice.auth,
    });
    expect(list.json().data.map((t: { title: string }) => t.title)).toEqual(['high', 'low']);
    expect(list.json().meta.total).toBe(2);

    expect(
      (await app.inject({ url: `/projects/${projectId}`, headers: bob.auth })).statusCode,
    ).toBe(404);
    const bobTasks = await app.inject({ url: `/projects/${projectId}/tasks`, headers: bob.auth });
    expect(bobTasks.statusCode).toBe(404);

    const refresh = (refreshToken: string) =>
      app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken } });
    const rotated = await refresh(alice.refreshToken);
    expect(rotated.statusCode).toBe(200);
    expect((await refresh(alice.refreshToken)).statusCode).toBe(401);
    expect((await refresh(rotated.json().refreshToken as string)).statusCode).toBe(401);

    const logout = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      payload: { refreshToken: bob.refreshToken },
    });
    expect(logout.statusCode).toBe(204);
    expect((await refresh(bob.refreshToken)).statusCode).toBe(401);

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/projects/${projectId}`,
      headers: alice.auth,
    });
    expect(deleted.statusCode).toBe(204);
    expect(await pg.prisma.task.count()).toBe(0);
  });
});
