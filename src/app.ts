import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { AppConfig } from './config/env.js';
import { createArgon2Hasher, type PasswordHasher } from './lib/password.js';
import { authPlugin } from './plugins/auth.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import type { Repositories } from './repositories/types.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { projectRoutes } from './routes/projects.js';
import { taskRoutes } from './routes/tasks.js';
import { ErrorResponse } from './schemas/common.js';
import { ProjectSchema } from './schemas/projects.js';
import { TaskSchema } from './schemas/tasks.js';
import { createAuthService } from './services/auth.service.js';
import { createProjectService } from './services/project.service.js';
import { createTaskService } from './services/task.service.js';

export interface BuildAppOptions {
  config: AppConfig;
  repos: Repositories;
  /** Defaults to argon2id with library-default cost. */
  hasher?: PasswordHasher;
  logger?: FastifyServerOptions['logger'];
}

/**
 * Composition root. All dependencies are passed in, so the same app can be
 * built against Postgres (server.ts) or in-memory repositories (tests).
 */
export async function buildApp({
  config,
  repos,
  hasher = createArgon2Hasher(),
  logger,
}: BuildAppOptions) {
  const app = Fastify({
    logger: logger ?? { level: config.logLevel },
    // Trust X-Forwarded-For only when running behind a proxy you control;
    // the rate limiter keys on request.ip.
    trustProxy: false,
    // Validation uses Fastify's default Ajv setup (ajv-formats, query coercion,
    // defaults); TypeBox only supplies the JSON Schemas and their static types.
  }).withTypeProvider<TypeBoxTypeProvider>();

  registerErrorHandler(app);

  await app.register(helmet, {
    // Swagger UI needs inline scripts/styles; it sets its own CSP on /docs.
    contentSecurityPolicy: false,
  });
  await app.register(cors, { origin: config.corsOrigin });
  // Not global: only routes that opt in via `config.rateLimit` are limited.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: ctx.statusCode,
      message: `Too many requests, retry in ${ctx.after}`,
    }),
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Fastify Tasks API',
        version: '1.0.0',
        description: 'Task-management REST API with JWT access tokens and rotating refresh tokens.',
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
    },
    // Name OpenAPI components after the schema $id ("Task") instead of "def-0".
    refResolver: {
      buildLocalReference: (json, _baseUri, _fragment, i) =>
        typeof json.$id === 'string' ? json.$id : `def-${i}`,
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs', staticCSP: true });

  app.addSchema(ErrorResponse);
  app.addSchema(ProjectSchema);
  app.addSchema(TaskSchema);

  await app.register(authPlugin, {
    secret: config.jwt.accessSecret,
    accessTokenTtlSeconds: config.jwt.accessTokenTtlSeconds,
  });

  const auth = createAuthService({
    repos,
    hasher,
    signAccessToken: (user) => app.jwt.sign({ sub: user.id, email: user.email }),
    accessTokenTtlSeconds: config.jwt.accessTokenTtlSeconds,
    refreshTokenTtlDays: config.refreshTokenTtlDays,
  });
  const projects = createProjectService(repos);
  const tasks = createTaskService(repos, projects);

  await app.register(healthRoutes);
  await app.register(authRoutes, {
    prefix: '/auth',
    auth,
    rateLimit: { max: config.authRateLimit.max, timeWindow: config.authRateLimit.timeWindowMs },
  });
  await app.register(projectRoutes, { prefix: '/projects', projects });
  await app.register(taskRoutes, { tasks });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
