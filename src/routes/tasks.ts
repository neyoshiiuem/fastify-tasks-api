import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { Task } from '../domain/types.js';
import { IdParams, errorRef, pageMeta } from '../schemas/common.js';
import {
  CreateTaskBody,
  ListTasksQuery,
  ProjectIdParams,
  TaskList,
  UpdateTaskBody,
} from '../schemas/tasks.js';
import type { TaskService } from '../services/task.service.js';

export const toTaskDto = (t: Task) => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  description: t.description,
  status: t.status,
  priority: t.priority,
  dueDate: t.dueDate ? t.dueDate.toISOString() : null,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

const taskRef = Type.Ref('Task');
const security = [{ bearerAuth: [] }];
const tags = ['tasks'];

export const taskRoutes: FastifyPluginAsyncTypebox<{ tasks: TaskService }> = async (
  app,
  { tasks },
) => {
  app.addHook('onRequest', app.authenticate);

  app.get(
    '/projects/:projectId/tasks',
    {
      schema: {
        tags,
        security,
        summary: 'List tasks in a project',
        params: ProjectIdParams,
        querystring: ListTasksQuery,
        response: { 200: TaskList, 400: errorRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request) => {
      const q = request.query;
      const { items, total } = await tasks.list(request.user.sub, request.params.projectId, q);
      return { data: items.map(toTaskDto), meta: pageMeta(q.page, q.pageSize, total) };
    },
  );

  app.post(
    '/projects/:projectId/tasks',
    {
      schema: {
        tags,
        security,
        summary: 'Create a task in a project',
        params: ProjectIdParams,
        body: CreateTaskBody,
        response: { 201: taskRef, 400: errorRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request, reply) => {
      const task = await tasks.create(request.user.sub, request.params.projectId, request.body);
      return reply.code(201).send(toTaskDto(task));
    },
  );

  app.get(
    '/tasks/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Get a task',
        params: IdParams,
        response: { 200: taskRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request) => toTaskDto(await tasks.getOwned(request.user.sub, request.params.id)),
  );

  app.patch(
    '/tasks/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Update a task',
        params: IdParams,
        body: UpdateTaskBody,
        response: { 200: taskRef, 400: errorRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request) =>
      toTaskDto(await tasks.update(request.user.sub, request.params.id, request.body)),
  );

  app.delete(
    '/tasks/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Delete a task',
        params: IdParams,
        response: { 204: Type.Null(), 401: errorRef, 404: errorRef },
      },
    },
    async (request, reply) => {
      await tasks.remove(request.user.sub, request.params.id);
      return reply.code(204).send(null);
    },
  );
};
