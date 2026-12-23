# fastify-tasks-api

A REST API for managing projects and tasks, with user accounts and JWT authentication.
Built with TypeScript (strict), Fastify 5, Prisma 7 and PostgreSQL.

It is a portfolio project. The scope is small on purpose, so the focus is on the parts
that matter in a real backend: auth done correctly, ownership checks, validation,
consistent errors, and tests that run without any external services.

## Features

- Register / login with **argon2id** password hashing
- Short-lived **JWT access tokens** plus opaque **refresh tokens** that are **rotated** on
  every use and **stored only as SHA-256 hashes**
- **Reuse detection**: presenting a refresh token that was already rotated revokes all of
  that user's refresh tokens (a likely sign that the token was stolen)
- Logout revokes the refresh token
- Projects and tasks owned by a user, with full CRUD. Users can never see or modify other
  users' data. Such requests return `404`, not `403`, so the API does not reveal whether a
  resource exists.
- Pagination, filtering (`status`, `priority`) and sorting on list endpoints
- Request/response validation with TypeBox schemas, which also generate the
  **OpenAPI 3 docs served at `/docs`**
- One error format for every failure, rate limiting on auth routes, `helmet`, CORS
- Environment config validated at startup; every invalid variable is reported at once
- Dockerfile and docker-compose (API + PostgreSQL), GitHub Actions CI

## Architecture

```
src/
  app.ts                 composition root: buildApp({ config, repos, hasher })
  server.ts              entry point: loads env, creates PrismaClient, starts listening
  config/env.ts          env schema + validation
  routes/                HTTP layer: schemas, status codes, DTO mapping
  services/              business rules: auth flow, ownership checks
  repositories/
    types.ts             repository interfaces (the persistence contract)
    prisma/              PostgreSQL implementation (Prisma + pg driver adapter)
    memory/              in-memory implementation, used by tests
  schemas/               TypeBox schemas (validation + OpenAPI + static types)
  plugins/               JWT auth decorator, error handler
  domain/types.ts        plain domain types, independent of Prisma
prisma/
  schema.prisma          data model
  migrations/            SQL migrations
tests/                   Vitest suites using fastify.inject()
```

**Key decisions**

- **Repository interfaces with two implementations.** Services depend on
  `Repositories`, not on Prisma. `server.ts` wires in the Prisma implementation; tests
  wire in the in-memory one, so the HTTP suites need no database and run in about 2
  seconds. An in-memory fake is only useful if it behaves like the real thing, so
  `tests/repositories.contract.test.ts` runs **the same behavioural tests against both
  implementations**. The Prisma side runs against [PGlite](https://pglite.dev) (PostgreSQL
  compiled to WebAssembly, running in-process) with the real migration SQL applied, so
  `npm test` also exercises the actual Prisma queries without a Postgres install.
  `tests/e2e.prisma.test.ts` runs the main HTTP flow on that stack too.
- **Ownership is enforced in the query**, not after loading:
  `findOwned(id, ownerId)` uses `WHERE id = $1 AND owner_id = $2` (for tasks, a join
  through the project). Another user's resource is therefore indistinguishable from a
  missing one.
- **Refresh tokens are opaque random values, not JWTs.** That makes them revocable and
  easy to rotate. Each one has 256 bits of entropy, so a plain SHA-256 is enough to store
  them safely (there is no dictionary to brute-force), and the hash can be looked up by
  index. Rotation uses a conditional `UPDATE ... WHERE revoked_at IS NULL`, so two
  concurrent refreshes with the same token cannot both succeed. The loser is treated as
  reuse.
- **Login does not reveal whether an email exists.** Unknown emails still run an argon2
  verify against a dummy hash, and both failure cases return the same `401` body.
- **TypeBox** instead of Zod: Fastify validates requests and serializes responses from
  JSON Schema natively (Ajv / fast-json-stringify), so one schema gives runtime
  validation, response serialization (which also strips unexpected fields such as
  `passwordHash`), OpenAPI docs and TypeScript types.

## API

Interactive docs: `GET /docs` (Swagger UI); raw spec: `GET /docs/json`.

| Method | Path                         | Auth   | Description                                       |
| ------ | ---------------------------- | ------ | ------------------------------------------------- |
| GET    | `/health`                    | –      | Liveness probe                                    |
| POST   | `/auth/register`             | –      | Create an account, returns user + token pair      |
| POST   | `/auth/login`                | –      | Exchange email/password for a token pair          |
| POST   | `/auth/refresh`              | –      | Rotate a refresh token, returns a new pair        |
| POST   | `/auth/logout`               | –      | Revoke a refresh token (`204`, idempotent)        |
| GET    | `/auth/me`                   | Bearer | Current user                                      |
| GET    | `/projects`                  | Bearer | List your projects (paginated, sortable)          |
| POST   | `/projects`                  | Bearer | Create a project                                  |
| GET    | `/projects/:id`              | Bearer | Get a project                                     |
| PATCH  | `/projects/:id`              | Bearer | Update name / description                         |
| DELETE | `/projects/:id`              | Bearer | Delete a project and its tasks                    |
| GET    | `/projects/:projectId/tasks` | Bearer | List tasks in a project (paginated, filter, sort) |
| POST   | `/projects/:projectId/tasks` | Bearer | Create a task                                     |
| GET    | `/tasks/:id`                 | Bearer | Get a task                                        |
| PATCH  | `/tasks/:id`                 | Bearer | Update a task                                     |
| DELETE | `/tasks/:id`                 | Bearer | Delete a task                                     |

The four `POST /auth/*` routes are rate limited per IP (default 10 requests per minute).

**List query parameters**

- All lists: `page` (default 1), `pageSize` (1–100, default 20), `order` (`asc` | `desc`, default `desc`)
- `/projects`: `sortBy` = `createdAt` (default) | `updatedAt` | `name`
- `/projects/:projectId/tasks`: `status` = `todo` | `in_progress` | `done`,
  `priority` = `low` | `medium` | `high`,
  `sortBy` = `createdAt` (default) | `updatedAt` | `dueDate` | `priority` | `title`.
  Priority sorts by severity (low < medium < high), not alphabetically. Tasks without a
  `dueDate` always come last.

List responses look like `{ "data": [...], "meta": { "page", "pageSize", "total", "totalPages" } }`.

**Error format**: every error, including validation errors, unknown routes, malformed JSON
and rate limiting, has this shape:

```json
{
  "error": {
    "statusCode": 400,
    "code": "VALIDATION_ERROR",
    "message": "Invalid request body",
    "details": [{ "field": "email", "message": "must match format \"email\"" }]
  }
}
```

Unexpected errors are logged and returned as a generic `500 INTERNAL_ERROR`, with no
internal details.

## Auth flow

```
POST /auth/register | /auth/login
  -> { user, tokens: { accessToken, refreshToken, tokenType: "Bearer", expiresIn } }

Authorization: Bearer <accessToken>      # HS256 JWT, 15 min by default

POST /auth/refresh { refreshToken }       # when the access token expires
  -> old refresh token revoked, new { accessToken, refreshToken } returned
  -> reusing an old refresh token => 401 and all of the user's refresh tokens revoked

POST /auth/logout { refreshToken }        # revokes that refresh token
```

Access tokens are stateless, so an access token stays valid until it expires (15 minutes by
default), even after logout. This is the usual trade-off of short-lived JWTs.

## Running locally

Requirements: Node.js 22+ and npm. For a real database you need Docker or a PostgreSQL
server.

```bash
npm install                 # also runs `prisma generate`
cp .env.example .env        # then set JWT_ACCESS_SECRET
```

**With Docker Compose** (API + PostgreSQL; migrations run automatically):

```bash
docker compose up --build
# API on http://localhost:3000, docs on http://localhost:3000/docs
```

**With a local PostgreSQL** (adjust `DATABASE_URL` in `.env`):

```bash
npx prisma migrate deploy   # apply migrations
npm run dev                 # tsx watch mode
# or: npm run build && npm start
```

Example:

```bash
curl -s -X POST localhost:3000/auth/register \
  -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-password"}'
```

## Testing and quality checks

```bash
npm test            # Vitest: HTTP tests via fastify.inject(), plus repository contract
                    # and end-to-end tests on PostgreSQL via PGlite. No setup needed.
npm run lint        # ESLint (flat config, typescript-eslint strict type-checked)
npm run format:check
npm run typecheck
npm run build
```

CI (`.github/workflows/ci.yml`) runs the same steps on Node 22 for every push and pull
request.

## Limitations

- PGlite is real PostgreSQL, but it runs in a single process. Tests do not cover
  behaviour that depends on concurrent connections, and they do not use a full Postgres
  server. The Docker Compose setup has not been run as part of this repository's
  automated checks.
- `sortBy=name` / `title` uses the database collation. The in-memory repository compares
  by code point, so ordering of mixed-case names may differ between the two.
- No email verification, password reset or account deletion.
- Expired and revoked refresh tokens are not purged; a periodic cleanup job would be
  needed in production.
- `trustProxy` is off. Behind a reverse proxy it must be configured, otherwise every
  client shares the proxy's IP for rate limiting.

## License

[MIT](LICENSE)
