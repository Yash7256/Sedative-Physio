# Server

Node.js + Express API server for Sedative Physio.

## Commands

- `npm run dev` — start dev server with hot reload (tsx watch)
- `npm run build` — compile TypeScript to `dist/`
- `npm start` — run the compiled server
- `npm run typecheck` — type-check without emitting
- `npm run lint` — run oxlint
- `npm run test` — run the vitest suite
- (Database layer removed 2026-12-31 — see note below; no seed commands.)

## Endpoints

- `GET /api/health` — health check
- `GET /api/health` — health check
- `GET /api/health/ready` — readiness booleans (Clerk, webhook secret,
  Redis, storage, payments-env presence)
- `POST /api/contact` — contact form (SMTP)
- `POST /api/analytics` — anonymous allowlisted telemetry (Redis-backed)
- `GET /api/images` — allowlisted image proxy (SSRF-safe fetch)
- `POST /api/cache/purge` — CDN cache purge (Clerk auth + admin allowlist)

Everything that looks like auth — sign-up, sign-in, session refresh,
password reset, verification, social login — is Clerk's and exercised
through the Clerk SDK. There is intentionally no local profile store
anymore (database layer removed, see last section).


## Caching

Caching is **denied by default and granted per route**. `noStore()` is mounted
globally in `app.ts`, so every response carries `Cache-Control: no-store, private`
unless a route explicitly opts in.

The inversion is the point. The responses that must never be cached are the ones
nobody thinks about while adding a route, and two of them are easy to overlook:

- `GET /api/auth/me` returns one user's identity.
- `GET /api/payments/my-enrollments` returns one user's enrollments — and is
  *optional*-auth, so the same URL answers `[]` for a stranger and a populated
  list for the owner. A shared cache keyed on URL alone would cross those.

`no-store` alone is the directive that matters (RFC 9111 §5.2.2.5). `private` is
redundant against a compliant cache but is kept as a second barrier, because
some CDNs mishandle `no-store` while still honouring `private`.

`app.set("etag", false)` is required for this to hold. Express otherwise
generates its own body-length ETag, and an uncacheable response carrying a
validator is a contradiction — intermediaries key on the ETag.

### Opting in

| Route | Policy |
|---|---|
| `GET /api/courses` | `public, s-maxage=120, max-age=60, stale-while-revalidate=120` |
| `GET /api/notes` | same |
| `GET /api/models` | same |
| `GET /api/images/*` | `public, max-age=31536000, immutable` (content-addressed by the re-encoded bytes) |
| `GET /api/notes/:id/file` | not opted in: stays `no-store, private`, inline, with no ETag or 304 |

Use `cacheControl({ browser, cdn, swr })` for JSON routes; it sets the policy
only on 2xx, so an error from a cached route still inherits `no-store` and never
becomes cacheable.

### The 304 ordering rule

Any route that hand-rolls its headers must set `Cache-Control` **before** an
early `res.end()`. A 304 refreshes the headers of an already-stored entry, so
one carrying `no-store` tells the client to discard the entry it just
revalidated — the endpoint keeps returning correct data while silently losing
its cache. `images/router.ts` and `notes/router.ts` both had this ordering bug;
`notes` still short-circuits before contacting R2, since the header does not
depend on the upstream fetch.

## Configuration

Environment variables are loaded from `.env` (see `.env.example`):

- `PORT` — server port (default `4000`)
- `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` — from the Clerk dashboard
- `CLERK_AUTHORIZED_PARTIES` — exact browser origins Clerk accepts sessions from
- `CORS_ALLOWED_ORIGINS` — comma-separated origins allowed to send
  credentialed requests (Clerk's session cookies are HttpOnly and must be
  sent cross-origin)
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` — shared cache /
  rate-limit store
- `SMTP_*`, `CONTACT_EMAIL` — contact-form mail

There is no database connection string anymore: nothing in this server
talks to a database, and Clerk webhook delivery is not consumed (no
local profile store).


## Database layer removed (2026-12-31)

The Prisma/PostgreSQL layer was removed end to end at the owner's
direction (branch `chore/remove-db-layer`): schema, migrations, generated
client, seeds, and every DB-backed service/route (courses, payments,
batches, learning, assessments, certificates, models, notes,
auth profile sync/webhooks) are deleted. What remains is the
stateless surface: Clerk session verification (`auth/config.ts`,
`auth/middleware/require-auth.ts`, `lib/clerk.ts`), health/readiness
(Clerk, Redis, storage, payments-env presence), contact mail, anonymous
analytics, the image proxy, and Redis-backed CDN cache purge.
Persistence will be rebuilt from scratch in a follow-up design; until
then, catalogue/payment/learning APIs return 404 by design. Historical
LMS docs remain under `implmentation/` for reference.
