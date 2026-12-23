import type { User } from '../domain/types.js';
import { generateOpaqueToken, sha256 } from '../lib/crypto.js';
import { AppError, unauthorized } from '../lib/errors.js';
import type { PasswordHasher } from '../lib/password.js';
import type { Repositories } from '../repositories/types.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface AuthServiceDeps {
  repos: Repositories;
  hasher: PasswordHasher;
  signAccessToken: (user: User) => string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  now?: () => Date;
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
const invalidRefresh = () => unauthorized('Invalid or expired refresh token');

export function createAuthService(deps: AuthServiceDeps) {
  const { repos, hasher } = deps;
  const now = deps.now ?? (() => new Date());

  // Hash computed once so that logins for unknown emails still pay the cost of a
  // verify call; this keeps response times similar and hides which emails exist.
  const dummyHash = hasher.hash(generateOpaqueToken());

  async function issueTokens(user: User): Promise<TokenPair> {
    const refreshToken = generateOpaqueToken();
    await repos.refreshTokens.create({
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(now().getTime() + deps.refreshTokenTtlDays * 86_400_000),
    });
    return {
      accessToken: deps.signAccessToken(user),
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: deps.accessTokenTtlSeconds,
    };
  }

  return {
    async register(input: { email: string; password: string; name?: string }) {
      const passwordHash = await hasher.hash(input.password);
      const user = await repos.users.create({
        email: input.email,
        passwordHash,
        name: input.name ?? null,
      });
      return { user, tokens: await issueTokens(user) };
    },

    async login(input: { email: string; password: string }) {
      const user = await repos.users.findByEmail(input.email);
      if (!user) {
        await hasher.verify(await dummyHash, input.password);
        throw invalidCredentials();
      }
      if (!(await hasher.verify(user.passwordHash, input.password))) throw invalidCredentials();
      return { user, tokens: await issueTokens(user) };
    },

    /**
     * Rotates a refresh token: the presented token is revoked and a new pair is
     * issued. Presenting an already-revoked token is treated as theft (the token
     * leaked and someone else already rotated it), so every session of that user
     * is revoked and they must log in again.
     */
    async refresh(rawToken: string): Promise<TokenPair> {
      const stored = await repos.refreshTokens.findByHash(sha256(rawToken));
      if (!stored) throw invalidRefresh();

      const at = now();
      if (stored.revokedAt) {
        await repos.refreshTokens.revokeAllForUser(stored.userId, at);
        throw invalidRefresh();
      }
      if (stored.expiresAt <= at) throw invalidRefresh();

      // Lost a race with a concurrent refresh using the same token: same as reuse.
      if (!(await repos.refreshTokens.revokeIfActive(stored.id, at))) {
        await repos.refreshTokens.revokeAllForUser(stored.userId, at);
        throw invalidRefresh();
      }

      const user = await repos.users.findById(stored.userId);
      if (!user) throw invalidRefresh();
      return issueTokens(user);
    },

    /** Idempotent: unknown or already-revoked tokens are ignored. */
    async logout(rawToken: string): Promise<void> {
      const stored = await repos.refreshTokens.findByHash(sha256(rawToken));
      if (stored) await repos.refreshTokens.revokeIfActive(stored.id, now());
    },

    async getUser(id: string) {
      const user = await repos.users.findById(id);
      if (!user) throw unauthorized();
      return user;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
