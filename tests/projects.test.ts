import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { createTestApp, registerUser, type TestUser } from './helpers.js';

let app: App;
let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  ({ app } = await createTestApp());
  alice = await registerUser(app);
  bob = await registerUser(app);
});
afterEach(() => app.close());

const createProject = async (user: TestUser, payload: object) => {
  const res = await app.inject({ method: 'POST', url: '/projects', headers: user.auth, payload });
  expect(res.statusCode).toBe(201);
  return res.json();
};

describe('projects CRUD', () => {
  it('creates, reads, updates and deletes a project', async () => {
    const created = await createProject(alice, { name: 'Website', description: 'Relaunch' });
    expect(created).toMatchObject({ name: 'Website', description: 'Relaunch' });

    const fetched = await app.inject({ url: `/projects/${created.id}`, headers: alice.auth });
    expect(fetched.json()).toEqual(created);

    const updated = await app.inject({
      method: 'PATCH',
      url: `/projects/${created.id}`,
      headers: alice.auth,
      payload: { description: null },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ name: 'Website', description: null });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/projects/${created.id}`,
      headers: alice.auth,
    });
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe('');

    const gone = await app.inject({ url: `/projects/${created.id}`, headers: alice.auth });
    expect(gone.statusCode).toBe(404);
  });

  it('requires authentication', async () => {
    const res = await app.inject({ url: '/projects' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an empty PATCH body and invalid ids', async () => {
    const project = await createProject(alice, { name: 'P' });
    const empty = await app.inject({
      method: 'PATCH',
      url: `/projects/${project.id}`,
      headers: alice.auth,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);

    const badId = await app.inject({ url: '/projects/not-a-uuid', headers: alice.auth });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe('VALIDATION_ERROR');
  });
});

describe('project ownership', () => {
  it("does not let a user read, update or delete another user's project", async () => {
    const project = await createProject(alice, { name: 'Private' });
    const url = `/projects/${project.id}`;

    const read = await app.inject({ url, headers: bob.auth });
    const update = await app.inject({
      method: 'PATCH',
      url,
      headers: bob.auth,
      payload: { name: 'Pwned' },
    });
    const del = await app.inject({ method: 'DELETE', url, headers: bob.auth });

    // 404, not 403: the existence of other users' projects is not disclosed.
    for (const res of [read, update, del]) {
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }

    const stillThere = await app.inject({ url, headers: alice.auth });
    expect(stillThere.json().name).toBe('Private');
  });

  it("only lists the caller's own projects", async () => {
    await createProject(alice, { name: 'A1' });
    await createProject(bob, { name: 'B1' });

    const res = await app.inject({ url: '/projects', headers: bob.auth });
    expect(res.json().data.map((p: { name: string }) => p.name)).toEqual(['B1']);
  });
});

describe('project listing', () => {
  beforeEach(async () => {
    for (const name of ['Charlie', 'Alpha', 'Bravo', 'Delta', 'Echo']) {
      await createProject(alice, { name });
    }
  });

  it('paginates with metadata (newest first by default)', async () => {
    const res = await app.inject({ url: '/projects?page=2&pageSize=2', headers: alice.auth });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toEqual({ page: 2, pageSize: 2, total: 5, totalPages: 3 });
    expect(body.data.map((p: { name: string }) => p.name)).toEqual(['Bravo', 'Alpha']);
  });

  it('sorts by name ascending', async () => {
    const res = await app.inject({ url: '/projects?sortBy=name&order=asc', headers: alice.auth });
    expect(res.json().data.map((p: { name: string }) => p.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      'Echo',
    ]);
  });

  it('rejects out-of-range pagination and unknown sort fields', async () => {
    for (const qs of ['pageSize=101', 'page=0', 'sortBy=password']) {
      const res = await app.inject({ url: `/projects?${qs}`, headers: alice.auth });
      expect(res.statusCode, qs).toBe(400);
    }
  });
});
