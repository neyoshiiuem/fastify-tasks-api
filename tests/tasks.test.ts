import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { createTestApp, registerUser, type TestUser } from './helpers.js';

let app: App;
let alice: TestUser;
let bob: TestUser;
let projectId: string;

beforeEach(async () => {
  ({ app } = await createTestApp());
  alice = await registerUser(app);
  bob = await registerUser(app);
  const res = await app.inject({
    method: 'POST',
    url: '/projects',
    headers: alice.auth,
    payload: { name: 'Launch' },
  });
  projectId = res.json().id;
});
afterEach(() => app.close());

const createTask = async (payload: object, user = alice, pid = projectId) => {
  const res = await app.inject({
    method: 'POST',
    url: `/projects/${pid}/tasks`,
    headers: user.auth,
    payload,
  });
  return res;
};

const titles = (res: { json: () => { data: { title: string }[] } }) =>
  res.json().data.map((t) => t.title);

describe('tasks CRUD', () => {
  it('creates a task with defaults', async () => {
    const res = await createTask({ title: 'Write docs' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      projectId,
      title: 'Write docs',
      description: null,
      status: 'todo',
      priority: 'medium',
      dueDate: null,
    });
  });

  it('reads, updates and deletes a task', async () => {
    const task = (await createTask({ title: 'Ship', dueDate: '2027-01-15T09:00:00.000Z' })).json();
    const url = `/tasks/${task.id}`;

    expect((await app.inject({ url, headers: alice.auth })).json()).toEqual(task);

    const patched = await app.inject({
      method: 'PATCH',
      url,
      headers: alice.auth,
      payload: { status: 'done', dueDate: null },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ title: 'Ship', status: 'done', dueDate: null });

    expect((await app.inject({ method: 'DELETE', url, headers: alice.auth })).statusCode).toBe(204);
    expect((await app.inject({ url, headers: alice.auth })).statusCode).toBe(404);
  });

  it('validates status, priority and dueDate', async () => {
    const res = await createTask({
      title: 'x',
      status: 'blocked',
      priority: 'urgent',
      dueDate: 'tomorrow',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for tasks in a project that does not exist', async () => {
    const res = await createTask({ title: 'x' }, alice, '00000000-0000-4000-8000-000000000000');
    expect(res.statusCode).toBe(404);
  });

  it('deletes tasks together with their project', async () => {
    const task = (await createTask({ title: 'Orphan?' })).json();
    await app.inject({ method: 'DELETE', url: `/projects/${projectId}`, headers: alice.auth });
    expect((await app.inject({ url: `/tasks/${task.id}`, headers: alice.auth })).statusCode).toBe(
      404,
    );
  });
});

describe('task ownership', () => {
  it("does not let a user list or create tasks in another user's project", async () => {
    await createTask({ title: 'Secret' });

    const list = await app.inject({ url: `/projects/${projectId}/tasks`, headers: bob.auth });
    expect(list.statusCode).toBe(404);

    const create = await createTask({ title: 'Injected' }, bob);
    expect(create.statusCode).toBe(404);
  });

  it("does not let a user read, update or delete another user's task", async () => {
    const task = (await createTask({ title: 'Secret' })).json();
    const url = `/tasks/${task.id}`;

    const responses = [
      await app.inject({ url, headers: bob.auth }),
      await app.inject({ method: 'PATCH', url, headers: bob.auth, payload: { title: 'Pwned' } }),
      await app.inject({ method: 'DELETE', url, headers: bob.auth }),
    ];
    for (const res of responses) expect(res.statusCode).toBe(404);

    expect((await app.inject({ url, headers: alice.auth })).json().title).toBe('Secret');
  });
});

describe('task listing', () => {
  beforeEach(async () => {
    const seed = [
      { title: 'B', status: 'todo', priority: 'high', dueDate: '2027-03-01T00:00:00.000Z' },
      { title: 'A', status: 'done', priority: 'low' },
      {
        title: 'D',
        status: 'in_progress',
        priority: 'medium',
        dueDate: '2027-01-01T00:00:00.000Z',
      },
      { title: 'C', status: 'todo', priority: 'low', dueDate: '2027-02-01T00:00:00.000Z' },
    ];
    for (const t of seed) expect((await createTask(t)).statusCode).toBe(201);
  });

  const list = (qs = '') =>
    app.inject({ url: `/projects/${projectId}/tasks?${qs}`, headers: alice.auth });

  it('filters by status', async () => {
    const res = await list('status=todo');
    expect(res.json().meta.total).toBe(2);
    expect(titles(res).sort()).toEqual(['B', 'C']);
  });

  it('filters by status and priority together', async () => {
    expect(titles(await list('status=todo&priority=low'))).toEqual(['C']);
  });

  it('sorts by priority by severity, not alphabetically', async () => {
    const res = await list('sortBy=priority&order=desc');
    const priorities = res.json().data.map((t: { priority: string }) => t.priority);
    expect(priorities).toEqual(['high', 'medium', 'low', 'low']);
  });

  it('sorts by due date with tasks without a due date last', async () => {
    expect(titles(await list('sortBy=dueDate&order=asc'))).toEqual(['D', 'C', 'B', 'A']);
    expect(titles(await list('sortBy=dueDate&order=desc'))).toEqual(['B', 'C', 'D', 'A']);
  });

  it('paginates', async () => {
    const res = await list('sortBy=title&order=asc&page=2&pageSize=3');
    expect(titles(res)).toEqual(['D']);
    expect(res.json().meta).toEqual({ page: 2, pageSize: 3, total: 4, totalPages: 2 });
  });

  it('rejects an invalid status filter', async () => {
    expect((await list('status=archived')).statusCode).toBe(400);
  });
});
