import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { conflict } from '../../lib/errors.js';
import type { Repositories } from '../types.js';

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/**
 * PostgreSQL-backed repositories. Prisma model shapes already match the domain
 * types (enums are string unions), so rows are returned as-is.
 */
export function createPrismaRepositories(prisma: PrismaClient): Repositories {
  return {
    users: {
      async create(data) {
        try {
          return await prisma.user.create({ data: { ...data, email: data.email.toLowerCase() } });
        } catch (err) {
          if (isUniqueViolation(err)) throw conflict('Email is already registered');
          throw err;
        }
      },
      findByEmail: (email) => prisma.user.findUnique({ where: { email: email.toLowerCase() } }),
      findById: (id) => prisma.user.findUnique({ where: { id } }),
    },

    refreshTokens: {
      create: (data) => prisma.refreshToken.create({ data }),
      findByHash: (tokenHash) => prisma.refreshToken.findUnique({ where: { tokenHash } }),
      async revokeIfActive(id, at) {
        // Conditional update: only one concurrent caller can flip revokedAt.
        const { count } = await prisma.refreshToken.updateMany({
          where: { id, revokedAt: null },
          data: { revokedAt: at },
        });
        return count === 1;
      },
      async revokeAllForUser(userId, at) {
        await prisma.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: at },
        });
      },
    },

    projects: {
      create: (data) => prisma.project.create({ data }),
      findOwned: (id, ownerId) => prisma.project.findFirst({ where: { id, ownerId } }),
      async listOwned(ownerId, q) {
        const where = { ownerId };
        const [items, total] = await prisma.$transaction([
          prisma.project.findMany({
            where,
            orderBy: [{ [q.sortBy]: q.order }, { id: 'asc' }],
            skip: (q.page - 1) * q.pageSize,
            take: q.pageSize,
          }),
          prisma.project.count({ where }),
        ]);
        return { items, total };
      },
      update: (id, data) => prisma.project.update({ where: { id }, data }),
      async delete(id) {
        await prisma.project.delete({ where: { id } });
      },
    },

    tasks: {
      create: (data) => prisma.task.create({ data }),
      findOwned: (id, ownerId) => prisma.task.findFirst({ where: { id, project: { ownerId } } }),
      async listForProject(projectId, q) {
        const where: Prisma.TaskWhereInput = {
          projectId,
          ...(q.status && { status: q.status }),
          ...(q.priority && { priority: q.priority }),
        };
        // Postgres orders enums by declaration order (low < medium < high).
        const primary: Prisma.TaskOrderByWithRelationInput =
          q.sortBy === 'dueDate'
            ? { dueDate: { sort: q.order, nulls: 'last' } }
            : { [q.sortBy]: q.order };
        const [items, total] = await prisma.$transaction([
          prisma.task.findMany({
            where,
            orderBy: [primary, { id: 'asc' }],
            skip: (q.page - 1) * q.pageSize,
            take: q.pageSize,
          }),
          prisma.task.count({ where }),
        ]);
        return { items, total };
      },
      update: (id, data) => prisma.task.update({ where: { id }, data }),
      async delete(id) {
        await prisma.task.delete({ where: { id } });
      },
    },
  };
}
