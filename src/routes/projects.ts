import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { Project } from '../domain/types.js';
import { IdParams, errorRef, pageMeta } from '../schemas/common.js';
import {
  CreateProjectBody,
  ListProjectsQuery,
  ProjectList,
  UpdateProjectBody,
} from '../schemas/projects.js';
import type { ProjectService } from '../services/project.service.js';

export const toProjectDto = (p: Project) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

const projectRef = Type.Ref('Project');
const security = [{ bearerAuth: [] }];
const tags = ['projects'];

export const projectRoutes: FastifyPluginAsyncTypebox<{ projects: ProjectService }> = async (
  app,
  { projects },
) => {
  app.addHook('onRequest', app.authenticate);

  app.get(
    '/',
    {
      schema: {
        tags,
        security,
        summary: 'List your projects',
        querystring: ListProjectsQuery,
        response: { 200: ProjectList, 400: errorRef, 401: errorRef },
      },
    },
    async (request) => {
      const q = request.query;
      const { items, total } = await projects.list(request.user.sub, q);
      return { data: items.map(toProjectDto), meta: pageMeta(q.page, q.pageSize, total) };
    },
  );

  app.post(
    '/',
    {
      schema: {
        tags,
        security,
        summary: 'Create a project',
        body: CreateProjectBody,
        response: { 201: projectRef, 400: errorRef, 401: errorRef },
      },
    },
    async (request, reply) => {
      const project = await projects.create(request.user.sub, request.body);
      return reply.code(201).send(toProjectDto(project));
    },
  );

  app.get(
    '/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Get a project',
        params: IdParams,
        response: { 200: projectRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request) => toProjectDto(await projects.getOwned(request.user.sub, request.params.id)),
  );

  app.patch(
    '/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Update a project',
        params: IdParams,
        body: UpdateProjectBody,
        response: { 200: projectRef, 400: errorRef, 401: errorRef, 404: errorRef },
      },
    },
    async (request) =>
      toProjectDto(await projects.update(request.user.sub, request.params.id, request.body)),
  );

  app.delete(
    '/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Delete a project and all of its tasks',
        params: IdParams,
        response: { 204: Type.Null(), 401: errorRef, 404: errorRef },
      },
    },
    async (request, reply) => {
      await projects.remove(request.user.sub, request.params.id);
      return reply.code(204).send(null);
    },
  );
};
