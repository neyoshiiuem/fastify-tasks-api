import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TaskCreateData } from '../src/repositories/types.js';
import { createMemoryRepositories } from '../src/repositories/memory/index.js';
import { createPrismaRepositories } from '../src/repositories/prisma/index.js';
import type { Repositories } from '../src/repositories/types.js';
import { startPrismaOnPglite } from './support/pglite.js';

/**
 * The same behavioural contract, run against both implementations. This is
 * what justifies using the in-memory repositories for the HTTP tests: if they
 * diverge from the Prisma/PostgreSQL behaviour, this file fails.
 */
interface Harness {
  setup(): Promise<void>;
  reset(): Promise<Repositories>;
  teardown(): Promise<void>;
}

const memoryHarness = (): Harness => ({
  setup: async () => undefined,
  reset: async () => createMemoryRepositories(),
  teardown: async () => undefined,
});

const prismaHarness = (): Harness => {
  let pg: Awaited<ReturnType<typeof startPrismaOnPglite>>;
  return {
    async setup() {
      pg = await startPrismaOnPglite();
    },
    async reset() {
      await pg.reset();
      return createPrismaRepositories(pg.prisma);
    },
    teardown: () => pg.stop(),
  };
};

describe.each([
  ['memory', memoryHarness()],
  ['prisma (PostgreSQL via PGlite)', prismaHarness()],
])('%s repositories', (_name, harness) => {
  let repos: Repositories;

  beforeAll(() => harness.setup(), 30_000);
  afterAll(() => harness.teardown());
  beforeEach(async () => {
    repos = await harness.reset();
  });

  const user = (email = 'owner@example.com') =>
    repos.users.create({ email, passwordHash: 'hash', name: null });

  describe('users', () => {
    it('normalises email case and enforces uniqueness', async () => {
      const created = await user('Mixed@Example.com');
      expect(created.email).toBe('mixed@example.com');
      expect((await repos.users.findByEmail('MIXED@example.com'))?.id).toBe(created.id);
      await expect(user('mixed@EXAMPLE.com')).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  describe('refresh tokens', () => {
    it('revokes a token only once', async () => {
      const u = await user();
      const token = await repos.refreshTokens.create({
        userId: u.id,
        tokenHash: 'abc',
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(await repos.refreshTokens.revokeIfActive(token.id, new Date())).toBe(true);
      expect(await repos.refreshTokens.revokeIfActive(token.id, new Date())).toBe(false);
      expect((await repos.refreshTokens.findByHash('abc'))?.revokedAt).toBeInstanceOf(Date);
    });

    it('revokes all active tokens of one user only', async () => {
      const [a, b] = [await user('a@example.com'), await user('b@example.com')];
      const expiresAt = new Date(Date.now() + 60_000);
      await repos.refreshTokens.create({ userId: a.id, tokenHash: 'a1', expiresAt });
      await repos.refreshTokens.create({ userId: a.id, tokenHash: 'a2', expiresAt });
      await repos.refreshTokens.create({ userId: b.id, tokenHash: 'b1', expiresAt });

      await repos.refreshTokens.revokeAllForUser(a.id, new Date());

      expect((await repos.refreshTokens.findByHash('a1'))?.revokedAt).not.toBeNull();
      expect((await repos.refreshTokens.findByHash('a2'))?.revokedAt).not.toBeNull();
      expect((await repos.refreshTokens.findByHash('b1'))?.revokedAt).toBeNull();
    });
  });

  describe('projects and tasks', () => {
    it('scopes lookups to the owner', async () => {
      const [alice, bob] = [await user('alice@example.com'), await user('bob@example.com')];
      const project = await repos.projects.create({
        ownerId: alice.id,
        name: 'P',
        description: null,
      });
      const task = await repos.tasks.create(taskData(project.id, { title: 'T' }));

      expect(await repos.projects.findOwned(project.id, bob.id)).toBeNull();
      expect(await repos.tasks.findOwned(task.id, bob.id)).toBeNull();
      expect((await repos.projects.findOwned(project.id, alice.id))?.name).toBe('P');
      expect((await repos.tasks.findOwned(task.id, alice.id))?.title).toBe('T');
      expect((await repos.projects.listOwned(bob.id, listProjects())).total).toBe(0);
    });

    it('sorts and paginates projects', async () => {
      const owner = await user();
      for (const name of ['b', 'c', 'a']) {
        await repos.projects.create({ ownerId: owner.id, name, description: null });
      }
      const byName = await repos.projects.listOwned(
        owner.id,
        listProjects({ sortBy: 'name', order: 'asc' }),
      );
      expect(byName.items.map((p) => p.name)).toEqual(['a', 'b', 'c']);

      const page = await repos.projects.listOwned(owner.id, listProjects({ page: 2, pageSize: 2 }));
      expect(page.total).toBe(3);
      expect(page.items.map((p) => p.name)).toEqual(['b']);
    });

    it('filters and sorts tasks consistently', async () => {
      const owner = await user();
      const { id: projectId } = await repos.projects.create({
        ownerId: owner.id,
        name: 'P',
        description: null,
      });
      await repos.tasks.create(
        taskData(projectId, { title: 'B', priority: 'high', dueDate: new Date('2027-03-01') }),
      );
      await repos.tasks.create(
        taskData(projectId, { title: 'A', status: 'done', priority: 'low' }),
      );
      await repos.tasks.create(
        taskData(projectId, { title: 'D', status: 'in_progress', dueDate: new Date('2027-01-01') }),
      );
      await repos.tasks.create(
        taskData(projectId, { title: 'C', priority: 'low', dueDate: new Date('2027-02-01') }),
      );

      const titles = async (q: Partial<Parameters<Repositories['tasks']['listForProject']>[1]>) =>
        (await repos.tasks.listForProject(projectId, listTasks(q))).items.map((t) => t.title);

      expect(await titles({ status: 'todo', sortBy: 'title', order: 'asc' })).toEqual(['B', 'C']);
      expect(await titles({ priority: 'low', sortBy: 'title', order: 'desc' })).toEqual(['C', 'A']);
      expect((await titles({ sortBy: 'priority', order: 'desc' })).slice(0, 2)).toEqual(['B', 'D']);
      expect(await titles({ sortBy: 'dueDate', order: 'asc' })).toEqual(['D', 'C', 'B', 'A']);
      expect(await titles({ sortBy: 'dueDate', order: 'desc' })).toEqual(['B', 'C', 'D', 'A']);
    });

    it('updates partially, clears nullable fields and cascades deletes', async () => {
      const owner = await user();
      const project = await repos.projects.create({
        ownerId: owner.id,
        name: 'P',
        description: 'd',
      });
      const task = await repos.tasks.create(
        taskData(project.id, { title: 'T', dueDate: new Date('2027-01-01') }),
      );

      const updated = await repos.tasks.update(task.id, { status: 'done', dueDate: null });
      expect(updated).toMatchObject({ title: 'T', status: 'done', dueDate: null });
      expect(
        (await repos.projects.update(project.id, { description: null })).description,
      ).toBeNull();

      await repos.projects.delete(project.id);
      expect(await repos.tasks.findOwned(task.id, owner.id)).toBeNull();
    });
  });
});

function taskData(
  projectId: string,
  overrides: Partial<TaskCreateData> & { title: string },
): TaskCreateData {
  return {
    projectId,
    description: null,
    status: 'todo',
    priority: 'medium',
    dueDate: null,
    ...overrides,
  };
}

function listProjects(q: Partial<Parameters<Repositories['projects']['listOwned']>[1]> = {}) {
  return { page: 1, pageSize: 20, sortBy: 'createdAt' as const, order: 'desc' as const, ...q };
}

function listTasks(q: Partial<Parameters<Repositories['tasks']['listForProject']>[1]> = {}) {
  return { page: 1, pageSize: 20, sortBy: 'createdAt' as const, order: 'desc' as const, ...q };
}
