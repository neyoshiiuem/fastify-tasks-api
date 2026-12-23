import { notFound } from '../lib/errors.js';
import type { ProjectListQuery, Repositories } from '../repositories/types.js';

export function createProjectService(repos: Repositories) {
  async function getOwned(ownerId: string, id: string) {
    const project = await repos.projects.findOwned(id, ownerId);
    // 404 rather than 403 so we don't reveal that another user's project exists.
    if (!project) throw notFound('Project');
    return project;
  }

  return {
    getOwned,
    list: (ownerId: string, query: ProjectListQuery) => repos.projects.listOwned(ownerId, query),
    create: (ownerId: string, input: { name: string; description?: string | null }) =>
      repos.projects.create({ ownerId, name: input.name, description: input.description ?? null }),
    async update(
      ownerId: string,
      id: string,
      input: { name?: string; description?: string | null },
    ) {
      await getOwned(ownerId, id);
      return repos.projects.update(id, input);
    },
    async remove(ownerId: string, id: string) {
      await getOwned(ownerId, id);
      await repos.projects.delete(id);
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
