import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { User } from '../domain/types.js';
import {
  AuthResponse,
  LoginBody,
  PublicUser,
  RefreshBody,
  RegisterBody,
  TokenPair,
} from '../schemas/auth.js';
import { errorRef } from '../schemas/common.js';
import type { AuthService } from '../services/auth.service.js';

export interface AuthRoutesOptions {
  auth: AuthService;
  rateLimit: { max: number; timeWindow: number };
}

const toPublicUser = (u: User) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  createdAt: u.createdAt.toISOString(),
});

export const authRoutes: FastifyPluginAsyncTypebox<AuthRoutesOptions> = async (app, opts) => {
  const { auth } = opts;
  // Applied to the credential/token endpoints only; requires @fastify/rate-limit
  // to be registered on the parent instance.
  const rateLimit = { rateLimit: opts.rateLimit };

  app.post(
    '/register',
    {
      config: rateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Create an account and receive a token pair',
        body: RegisterBody,
        response: { 201: AuthResponse, 400: errorRef, 409: errorRef, 429: errorRef },
      },
    },
    async (request, reply) => {
      const { user, tokens } = await auth.register(request.body);
      return reply.code(201).send({ user: toPublicUser(user), tokens });
    },
  );

  app.post(
    '/login',
    {
      config: rateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Exchange credentials for a token pair',
        body: LoginBody,
        response: { 200: AuthResponse, 400: errorRef, 401: errorRef, 429: errorRef },
      },
    },
    async (request) => {
      const { user, tokens } = await auth.login(request.body);
      return { user: toPublicUser(user), tokens };
    },
  );

  app.post(
    '/refresh',
    {
      config: rateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Rotate a refresh token',
        description:
          "Revokes the presented refresh token and returns a new pair. Reusing a revoked token revokes all of the user's refresh tokens.",
        body: RefreshBody,
        response: { 200: TokenPair, 400: errorRef, 401: errorRef, 429: errorRef },
      },
    },
    async (request) => auth.refresh(request.body.refreshToken),
  );

  app.post(
    '/logout',
    {
      config: rateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Revoke a refresh token',
        body: RefreshBody,
        response: { 204: Type.Null(), 400: errorRef, 429: errorRef },
      },
    },
    async (request, reply) => {
      await auth.logout(request.body.refreshToken);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/me',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['auth'],
        summary: 'Current user',
        security: [{ bearerAuth: [] }],
        response: { 200: PublicUser, 401: errorRef },
      },
    },
    async (request) => toPublicUser(await auth.getUser(request.user.sub)),
  );
};
