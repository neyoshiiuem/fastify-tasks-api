import type { TaskPriority, TaskStatus } from '../domain/types.js';
import { notFound } from '../lib/errors.js';
import type { Repositories, TaskListQuery, TaskUpdateData } from '../repositories/types.js';
import type { ProjectService } from './project.service.js';

export interface TaskInput {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  /** ISO 8601 string, null to clear. */
  dueDate?: string | null;
}

const parseDueDate = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(value);

export function createTaskService(repos: Repositories, projects: ProjectService) {
  async function getOwned(ownerId: string, id: string) {
    const task = await repos.tasks.findOwned(id, ownerId);
    if (!task) throw notFound('Task');
    return task;
  }

  return {
    getOwned,
    async list(ownerId: string, projectId: string, query: TaskListQuery) {
      await projects.getOwned(ownerId, projectId);
      return repos.tasks.listForProject(projectId, query);
    },
    async create(ownerId: string, projectId: string, input: TaskInput & { title: string }) {
      await projects.getOwned(ownerId, projectId);
      return repos.tasks.create({
        projectId,
        title: input.title,
        description: input.description ?? null,
        status: input.status ?? 'todo',
        priority: input.priority ?? 'medium',
        dueDate: parseDueDate(input.dueDate) ?? null,
      });
    },
    async update(ownerId: string, id: string, input: TaskInput) {
      await getOwned(ownerId, id);
      const data: TaskUpdateData = {
        title: input.title,
        description: input.description,
        status: input.status,
        priority: input.priority,
        dueDate: parseDueDate(input.dueDate),
      };
      return repos.tasks.update(id, data);
    },
    async remove(ownerId: string, id: string) {
      await getOwned(ownerId, id);
      await repos.tasks.delete(id);
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;
