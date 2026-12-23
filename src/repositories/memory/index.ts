import { randomUUID } from 'node:crypto';
import {
  TASK_PRIORITIES,
  type Page,
  type Project,
  type RefreshToken,
  type SortOrder,
  type Task,
  type User,
} from '../../domain/types.js';
import { conflict, notFound } from '../../lib/errors.js';
import type { Repositories } from '../types.js';

/**
 * In-memory implementation of the repository contracts. Used by the test
 * suite so it runs without PostgreSQL; it mirrors the Prisma implementation's
 * semantics (ownership scoping, cascade deletes, sort order, null handling).
 */
export function createMemoryRepositories(): Repositories {
  const users = new Map<string, User>();
  const refreshTokens = new Map<string, RefreshToken>();
  const projects = new Map<string, Project>();
  const tasks = new Map<string, Task>();

  // Monotonic clock so createdAt ordering is deterministic within a test.
  let lastTime = 0;
  const now = () => {
    lastTime = Math.max(Date.now(), lastTime + 1);
    return new Date(lastTime);
  };

  const paginate = <T>(items: T[], page: number, pageSize: number): Page<T> => ({
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
  });

  /** Compares values with nulls always last, ties broken by id (as in SQL). */
  const sortBy = <T extends { id: string }>(
    items: T[],
    key: (item: T) => string | number | null,
    order: SortOrder,
  ): T[] => {
    const dir = order === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      const av = key(a);
      const bv = key(b);
      if (av === null && bv === null) return a.id < b.id ? -1 : 1;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.id < b.id ? -1 : 1;
    });
  };

  return {
    users: {
      async create(data) {
        const email = data.email.toLowerCase();
        if ([...users.values()].some((u) => u.email === email)) {
          throw conflict('Email is already registered');
        }
        const t = now();
        const user: User = { id: randomUUID(), ...data, email, createdAt: t, updatedAt: t };
        users.set(user.id, user);
        return { ...user };
      },
      async findByEmail(email) {
        const found = [...users.values()].find((u) => u.email === email.toLowerCase());
        return found ? { ...found } : null;
      },
      async findById(id) {
        const found = users.get(id);
        return found ? { ...found } : null;
      },
    },

    refreshTokens: {
      async create(data) {
        const token: RefreshToken = {
          id: randomUUID(),
          ...data,
          revokedAt: null,
          createdAt: now(),
        };
        refreshTokens.set(token.id, token);
        return { ...token };
      },
      async findByHash(tokenHash) {
        const found = [...refreshTokens.values()].find((t) => t.tokenHash === tokenHash);
        return found ? { ...found } : null;
      },
      async revokeIfActive(id, at) {
        const token = refreshTokens.get(id);
        if (!token || token.revokedAt) return false;
        token.revokedAt = at;
        return true;
      },
      async revokeAllForUser(userId, at) {
        for (const token of refreshTokens.values()) {
          if (token.userId === userId && !token.revokedAt) token.revokedAt = at;
        }
      },
    },

    projects: {
      async create(data) {
        const t = now();
        const project: Project = { id: randomUUID(), ...data, createdAt: t, updatedAt: t };
        projects.set(project.id, project);
        return { ...project };
      },
      async findOwned(id, ownerId) {
        const found = projects.get(id);
        return found && found.ownerId === ownerId ? { ...found } : null;
      },
      async listOwned(ownerId, q) {
        const owned = [...projects.values()].filter((p) => p.ownerId === ownerId);
        const sorted = sortBy(
          owned,
          (p) => (q.sortBy === 'name' ? p.name : p[q.sortBy].getTime()),
          q.order,
        );
        const page = paginate(sorted, q.page, q.pageSize);
        return { ...page, items: page.items.map((p) => ({ ...p })) };
      },
      async update(id, data) {
        const project = projects.get(id);
        if (!project) throw notFound('Project');
        Object.assign(project, stripUndefined(data), { updatedAt: now() });
        return { ...project };
      },
      async delete(id) {
        projects.delete(id);
        for (const task of tasks.values()) {
          if (task.projectId === id) tasks.delete(task.id);
        }
      },
    },

    tasks: {
      async create(data) {
        const t = now();
        const task: Task = { id: randomUUID(), ...data, createdAt: t, updatedAt: t };
        tasks.set(task.id, task);
        return { ...task };
      },
      async findOwned(id, ownerId) {
        const task = tasks.get(id);
        if (!task) return null;
        const project = projects.get(task.projectId);
        return project?.ownerId === ownerId ? { ...task } : null;
      },
      async listForProject(projectId, q) {
        const filtered = [...tasks.values()].filter(
          (t) =>
            t.projectId === projectId &&
            (q.status === undefined || t.status === q.status) &&
            (q.priority === undefined || t.priority === q.priority),
        );
        const key = (t: Task): string | number | null => {
          switch (q.sortBy) {
            case 'priority':
              return TASK_PRIORITIES.indexOf(t.priority);
            case 'title':
              return t.title;
            case 'dueDate':
              return t.dueDate ? t.dueDate.getTime() : null;
            default:
              return t[q.sortBy].getTime();
          }
        };
        const page = paginate(sortBy(filtered, key, q.order), q.page, q.pageSize);
        return { ...page, items: page.items.map((t) => ({ ...t })) };
      },
      async update(id, data) {
        const task = tasks.get(id);
        if (!task) throw notFound('Task');
        Object.assign(task, stripUndefined(data), { updatedAt: now() });
        return { ...task };
      },
      async delete(id) {
        tasks.delete(id);
      },
    },
  };
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
