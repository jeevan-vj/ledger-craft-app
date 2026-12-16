# LedgerCraft target architecture

Agent sessions start at `AGENTS.md`. This file is the architecture spec. Dated acceptance runs stay in `docs/evidence/` and are not instructions.

## Current architecture

Pages `ledger-craft-app` serves React/Vite. Hono runs in Worker `ledgercraft-api`.
A single Identity SQLite Durable Object owns Better Auth users, unique emails
and sessions. The authenticated gateway routes organisation data to a separate
Ledger SQLite Durable Object per organisation. SQLite-backed Durable Objects
provide interactive accounting transactions and the CPU budget needed for
secure password hashing. D1 is not used.

Unhandled API errors are reported with `@sentry/cloudflare` from the Worker
fetch handler, Identity, Ledger, Hono `onError`, and the Better Auth path.
Events carry the request id, route template, environment, and git SHA release.
The public DSN is a Worker var. The client sends only when a deploy sets
`SENTRY_ENVIRONMENT` to `production`. Share tokens,
request bodies, cookies, query strings, and auth headers are scrubbed.
`sendDefaultPii` stays off. See `deploy/cloudflare.md`.

The request path is **client → Hono → use case → repository → Drizzle → SQLite**.
The gateway derives tenant ownership from authenticated membership. Organisation
predicates and composite tenant foreign keys support the per-object isolation
boundary. Monetary storage uses decimal TEXT and authoritative calculations use
exact server decimal helpers, never floating-point ledger arithmetic.
Attachments are stored in SQLite with a 1 MB limit. Client-side PDF generation
and downloads remain available. Email (Resend) and server-side AI run only when their Worker secrets are set. Without those secrets the API reports them unavailable.

There is no D1, paid Containers, or Postgres in this deployment. Supabase is not a backend. Optional object storage is not required to boot the Worker. Free Cloudflare quotas bound availability; the release
workflow does not subscribe to paid services. Reviewed application migrations
live in `api/sqlite-migrations/*.sql`; bundled checksums detect changes to applied
SQL. Durable Objects record pre-migration recovery bookmarks in
`_migration_recovery`, then apply pending migrations in `storage.transactionSync`
on startup before serving requests. That startup apply is the production migration path. Do not add a separate Postgres migrator.

Run `pnpm deploy:check` for local release validation and `pnpm deploy:cloudflare`
for repeatable deployment and live smoke checks. Use Node 24+ (tested with Node
26) and pinned pnpm. The signing secret in ignored `deploy/secrets.local.json`
is reused; retain a secure backup. If it is missing locally, deployment inspects
remote secret names and preserves an existing remote signing secret. A new key
is generated only for an initial absent secret; failed remote inspection stops
deployment. Never rotate signing keys implicitly during routine deployment. See `deploy/cloudflare.md` for local SQLite development,
Wrangler commands, migration behavior and verification evidence.


## Deferred

TanStack Router, an `apps/` directory layout, and Postgres row-level security are **deferred**. They are not current targets. Do not start them without an explicit owner decision. The record is `docs/DECISIONS.md`.

The running app uses React Router (`src/routes.tsx`), leaves `src/` and `mobile/` where they are, and isolates tenants with one Ledger SQLite Durable Object per organisation plus repository organisation predicates. SQLite has no Postgres RLS.

## Decision

```text
Browser                         Expo
React + Vite                    React Native
React Router                    React Navigation
TanStack Query                  TanStack Query
        │ cookie                         │ mobile session
        └──────────── HTTPS ─────────────┘
                         │
                         ▼
                    Hono API
             Better Auth · Zod · modules
             use case · Drizzle · SQLite
                         │
                         ▼
              Identity Durable Object
              Ledger Durable Object
              (one per organisation)
```

The request path is client → Hono → use case → repository → Drizzle → SQLite.

| Concern | Current choice |
| --- | --- |
| Web | React, Vite, TypeScript, React Router in `src/` |
| Mobile | Expo, React Native, React Navigation in `mobile/` |
| Server state | TanStack Query for new work. Do not copy server entities into Zustand or context |
| Forms | React Hook Form + Zod |
| API | Hono |
| Contract | Zod DTOs in `packages/contracts` |
| Identity | Better Auth. One session system |
| Authorization | Session membership, then repository organisation predicates |
| Data | Drizzle on SQLite. Decimal text for money |
| Production data | Identity SQLite Durable Object and one Ledger object per organisation |
| Files | SQLite objects by default. Optional object storage only when configured |
| Email and AI | Server-side, and only when their secrets are set |
| Workspace | pnpm for web, API, and contracts. Mobile keeps npm |


## Why this shape

The approved runtime is the SQLite Durable Object architecture above. Paragraphs below that still say Postgres, RLS, TanStack Router, or `apps/` describe the earlier plan. Those three are deferred. Do not start them.

### Small scale

LedgerCraft is a dual-client invoicing product, not a platform company. Microservices, event buses, and CQRS add ops without adding customers. Per-organisation SQLite Durable Objects are the tenancy boundary.

One Worker, one Ledger object per organisation, and Better Auth are enough for:

- Invoice CRUD, numbering, line items, journals
- Expenses, payments, bank import, reconciliation
- GST / IRD reports
- Logo and receipt uploads
- Email send (already Resend)

### Supportable

Today the lock-in is not SQL. It is:

- `auth.users` and `auth.uid()` in migrations
- `supabase-js` in web *and* mobile services (different selects, duplicated logic)
- Storage URLs and bucket API
- GoTrue sessions in `StableAuthContext` and Expo SecureStore
- A hardcoded Supabase Edge Function URL in `emailService.ts`

God files (`src/services/supabaseService.ts`, `reconciliationService.ts`) and a unused mock `src/services/api.ts` make the same feature exist three ways.

A single Hono module per domain is something one person can debug, log, and deploy.

### AI-agent friendly

Agents fail on this repo because:

- Files are too large to fit in context
- Web and mobile each implement SQL
- `ServiceContainer`, mock API, and live Supabase are three conventions
- Screens sometimes import the Supabase client directly

The target is **vertical slices**: one folder, one Zod contract, one route, one service, one repo, one Query hook, tests beside the module. File budget ~400 lines. No second implementation on mobile.

### No vendor-locked auth/data API

Supabase Postgres is portable (`pg_dump`). Supabase Auth, RLS dialect (`auth.uid()`), Storage, and PostgREST are not.

Better Auth stores users in our tables, has an Expo plugin, and lives in the API. Drizzle emits SQL we can read. Production is the Cloudflare Worker and SQLite Durable Objects described above, not Fly, Railway, or a hosted Postgres.

---

## Runtime and trust boundaries

```
┌─────────────────────────────────────────┐
│  Clients (untrusted)                    │
│  Vite PWA          Expo                 │
│  React Router       React Navigation   │
│  TanStack Query     TanStack Query      │
└──────────────────┬──────────────────────┘
                   ▼
┌─────────────────────────────────────────┐
│  Hono on the Worker                     │
│  Better Auth · Zod · use cases          │
│  Drizzle                                │
└──────┬──────────────┬───────────────────┘
       ▼              ▼
 Identity DO      Ledger DO per organisation
 (auth, users)    (SQLite books and objects)
```

| Trust zone | What lives there |
| --- | --- |
| Browser / device | UI, Query cache, local drafts; no database or provider secrets |
| API | Authentication, authorization, validation, business rules, transactions |
| Ledger Durable Object | Source of truth for that organisation. Decimal text. No Postgres RLS |
| Email / AI providers | Called by the API only, and only when secrets are set |

**Public exceptions:** `/api/auth/*`, health/readiness endpoints, and token-scoped `GET /api/share/:token`. Every other route requires a session.

For the web application, production should expose the API on the same site:

```text
https://app.example.com/*       → Vite assets
https://app.example.com/api/*   → Hono API
```

This keeps browser cookies first-party and removes most CORS configuration. Local Vite development proxies `/api` to the API process. Expo uses the public HTTPS API URL directly.

---

## Identity, tenancy, and authorization

Better Auth owns `users`, `sessions`, `accounts`, and `verifications` in the Identity Durable Object's SQLite database. The chart-of-accounts table is a different `accounts` table. Better Auth's provider-account table must not reuse that name.

LedgerCraft data is owned by a business/organisation, not directly by one login:

```text
users
  └── organisation_memberships
        └── organisations
              ├── business_profiles
              ├── customers
              ├── invoices
              ├── expenses
              └── accounting data
```

The application owns organisation and membership tables. Better Auth owns identity and sessions. Existing users receive one organisation during migration, and their current data is assigned to it. This supports future collaboration without another ownership-model rewrite.

App tables use `organisation_id` for tenant isolation and may use `created_by_user_id` or `updated_by_user_id` for audit history. They reference `users.id`, not `auth.users(id)`.

Authorization is the API: verify the session, resolve the active membership, check the action, and bind trusted user and organisation ids. Never accept ownership ids from the request body. Postgres RLS is deferred. Do not add `current_setting` policies, a `BYPASSRLS` role, or a second database role for tenancy.

Use separate roles:

```text
ledgercraft_migrator  owns schema objects; used only by migration jobs
ledgercraft_app       owns no tables; receives explicit DML/sequence grants
ledgercraft_readonly  optional operational read access
```

Apply `FORCE ROW LEVEL SECURITY` where owner access could occur accidentally. Integration tests must prove that `ledgercraft_app` cannot read or write another organisation's rows even when repository filters are missing.

### Browser sessions

Use Better Auth's HttpOnly cookie sessions with:

- `Secure` in production
- `SameSite=Lax` where the same-origin deployment permits it
- origin and CSRF checks enabled
- explicit trusted origins
- no access or refresh tokens in `localStorage`

### Expo sessions

Use the Better Auth Expo client/server integration with SecureStore, the application deep-link scheme, explicit trusted origins, and OAuth callbacks configured for development and production. Do not treat browser cookie configuration as sufficient for Expo.

### Identity migration

Preserving existing Supabase user UUIDs is mandatory. Import Better Auth user and provider-account records using the current IDs before switching foreign keys. Import Google provider identifiers so a returning user does not receive a second account.

Do not assume GoTrue password hashes are either compatible or incompatible. Test Better Auth verification against a production-shaped copy:

- If supported and reviewed, migrate credential account hashes and rehash after successful login.
- If unsupported, require a password reset with user communication and tested recovery.

There is one active identity provider at a time. The migration may stage Better Auth tables while Supabase Auth remains authoritative, but clients must not have two competing session systems. The cutover happens only after every protected data path uses Hono.

The current frontend `PermissionGuard` remains presentation only. The API repeats every permission check against the active organisation membership.

**Current SQLite implementation (2026-10-23):** Identity storage owns organisations, active selections, memberships, and hashed invitations. Fixed roles map to a shared server permission catalogue, Hono checks protected domain requests before use cases, and dedicated organisation services guard team administration. Switching changes the trusted active membership used to select the organisation Ledger Durable Object; it never moves or combines ledger data. Custom roles and outbound invitation email are deferred explicitly.

---

## Client architecture

### Web

The current web app uses React Router in `src/routes.tsx`. TanStack Router is deferred. Do not migrate the router in a feature change. Filters that must survive refresh can stay in the URL with React Router search params.

Feature layout today:

```text
src/features/<domain>/
  api/
  components/
  hooks/
src/pages/
src/routes.tsx
```

The deferred `apps/web` sketch is not a task:

```text
apps/web/src/
  routes/
  features/
    invoices/
      api/
      components/
      hooks/
      schemas.ts
    customers/
    expenses/
  components/ui/
  lib/
    api-client.ts
    auth-client.ts
    query-client.ts
```

### Mobile

Expo keeps React Navigation. TanStack Router is not a React Native migration target.

TanStack Query owns API data. Zustand keeps only client state such as in-progress invoice editing, unsaved wizard state, UI preferences, and other values that are not authoritative on the server.

Configure TanStack Query's React Native focus and online managers using AppState and network connectivity so refetch and paused-mutation behaviour is deliberate.

### Query conventions

`@tanstack/react-query` is installed in both clients, but current production data still flows through `useAppData`, `DataManagerSOLID`, `ServiceContainer`, contexts, Zustand slices, and SQL-bearing services.

Migration replaces that orchestration stack domain by domain:

- Query keys are factories: `invoiceKeys.list(filters)`, `invoiceKeys.detail(id)`.
- Query functions call the HTTP client only.
- Mutations invalidate or update the smallest correct keys.
- Auth session state stays in the Better Auth client.
- API responses are not copied into Zustand, AppContext, or another cache.
- Offline mutation support is enabled only for use cases with idempotency and conflict rules.

**Not in scope:** TanStack Start, TanStack Form, TanStack DB, or replacing React Hook Form.

---

## Repository layout

`apps/` is deferred. Do not move directories without an explicit owner decision. The current tree is:

```text
src/                          Vite web app, React Router
mobile/                       Expo app, own npm lockfile
api/                          Hono, Drizzle, Vitest
packages/contracts/           Zod DTOs
api/sqlite-migrations/        reviewed SQLite SQL
deploy/api/wrangler.jsonc     Worker and Durable Objects
```

Do not create `packages/ui`. Web and React Native do not share rendering primitives.

### API layout

New modules live in `api/src/modules/<domain>/` (`*.routes.ts`, `*.service.ts`, `*.repository.ts`). The tree below is the deferred `apps/` sketch. Do not create it.

```text
apps/api/src/
  auth/
    auth.ts
  db/
    client.ts
    roles.ts
    schema/
      auth.ts
      organisations.ts
      invoices.ts
      accounting.ts
  middleware/
    auth.ts
    errors.ts
    request-context.ts
    logging.ts
  modules/
    invoices/
      invoice.routes.ts
      invoice.service.ts
      invoice.repository.ts
      invoice.test.ts
    customers/
    expenses/
    payments/
    reconciliation/
  jobs/
  lib/
  index.ts
drizzle/
```

Use vertical slices. Do not create global `controllers/`, `services/`, and `repositories/` folders that scatter one feature across the repository.

### Layer responsibilities

**Route**

- authenticate and resolve request context
- parse and validate transport input
- call one application use case
- map the result to the standard response/error model

**Application service/use case**

- enforce permission and business rules
- own the transaction boundary
- orchestrate repositories and durable side effects

**Repository**

- issue Drizzle queries
- map database rows to domain values
- assume the transaction context is already established

Repositories do not open hidden transactions. Routes do not contain business calculations or unrelated SQL.

### Contracts

`packages/contracts` contains public Zod request and response schemas. Clients infer DTO types from these schemas. It must not export:

- Drizzle tables or `$inferSelect` types
- internal audit or provider fields
- database connection code
- server-only environment configuration

Hono RPC typing may provide compile-time request/response inference inside the workspace. Zod remains the runtime contract. Both API and client TypeScript configurations use strict mode. If external consumers are added, publish an OpenAPI contract from the same route schemas rather than maintaining a second handwritten specification.

### Standard API errors

Every error response uses:

```json
{
  "error": {
    "code": "INVOICE_NOT_FOUND",
    "message": "Invoice could not be found",
    "requestId": "req_..."
  }
}
```

Global error middleware maps validation, authentication, authorization, not-found, conflict, and unexpected failures consistently. Provider and database errors are not returned verbatim.

After cutover, delete:

- `@supabase/supabase-js`
- `src/integrations/supabase/`
- Mobile services that embed SQL
- Mock `src/services/api.ts` as a data source
- Supabase Edge Function email URL
- Client-side OpenAI calls and public provider keys
- `DataManagerSOLID`, superseded context caches, and obsolete auth contexts

`ServiceContainer` is transitional. Remove it after screens import feature hooks and HTTP services no longer require global location.

---

## Example use case: create invoice

1. UI calls `useCreateInvoice().mutate(payload)`
2. Query sends `POST /api/invoices` with an idempotency key and the appropriate session
3. Hono validates the request DTO with Zod
4. Auth middleware resolves user, active organisation, and `invoice:create` permission
5. The use case starts a SQLite transaction inside the organisation Ledger object. There is no Postgres RLS context
6. The server validates line items and recomputes subtotal, GST, charges, and total
7. The sequence row is locked or atomically updated with `UPDATE ... RETURNING`
8. The use case inserts the invoice, lines, and balanced journal entries
9. The idempotency record stores the successful response
10. The API returns a camelCase response DTO
11. Query invalidates invoice and dashboard keys

Required database constraints include:

```sql
UNIQUE (organisation_id, invoice_number)
CHECK (quantity > 0)
CHECK (rate >= 0)
CHECK (subtotal >= 0)
CHECK (total >= 0)
```

Invoice create is one transaction. A journal failure fails the transaction; it is not logged and ignored.

### Money

PostgreSQL uses `NUMERIC`, never floating-point types, for money and GST. The API contract uses one explicit representation:

- integer minor units for currencies with fixed minor units, or
- canonical decimal strings processed by a server-side decimal library

Do not deserialize authoritative money into JavaScript `number` and perform ledger calculations. Client calculations are previews only; the server returns persisted totals.

Rounding rules are named and tested for tax-inclusive prices, tax-exclusive prices, line-level versus invoice-level rounding, discounts, additional charges, and currency precision.

---

## What we considered and rejected

| Option | Why not |
| --- | --- |
| Keep Supabase Auth + RLS + `supabase-js` in clients | Fast, but the lock-in we are removing |
| Supabase Auth + Hono BFF (JWT forwarded, RLS kept) | Good *bridge*, not the end state if Auth/Storage must go |
| Cloudflare D1 | SQLite, no `DECIMAL`, no portable RLS, Workers-only, write serialization; wrong for money and GST |
| Hyperdrive + service role | API becomes the only authz layer *and* bypasses RLS; easy to leak tenants |
| Better Auth bolted onto live `auth.uid()` | Better Auth is not a Supabase third-party IdP; JWT bridging is a footgun |
| Microservices | ~15 domains, one team |
| Next.js / TanStack Start | Does not help Expo; months of UI churn |
| GraphQL | One web + one mobile, both TypeScript; REST + Zod is enough |
| Prisma | Weaker Workers story if we ever run at the edge; Drizzle stays portable |
| Client talking to Postgres | Untrusted UI + leaked credentials |

**Valid bridge (not the target):** Hono + Drizzle against the *current* Supabase instance using the **Postgres connection string only** (dumb hosted Postgres). Dump to Neon/RDS/Fly when clients no longer import `supabase-js`.

---

## Database schema and migrations

Reviewed SQL lives in `api/sqlite-migrations/`. List that directory and use the next prefix. Do not edit an applied file. Do not replay `supabase/migrations/` or `migrations/*.sql`. Postgres RLS is deferred.

Workflow:

```text
Drizzle schema change
       ↓
drizzle-kit generate
       ↓
reviewed SQL migration in Git
       ↓
CI restore + migration tests
       ↓
controlled production migration job
```

Do not use `drizzle-kit push` against production. Do not edit a migration after it has been applied. Destructive and backfill-heavy changes use expand/migrate/contract deployments so old and new application versions can overlap safely.

## External services

### Object storage

Database rows store provider-neutral object keys and metadata, not full Supabase or S3 URLs. The storage adapter issues short-lived upload/download URLs or streams small objects when appropriate.

- Receipts are private.
- Logos use an explicit public or signed policy.
- Upload authorization scopes the organisation and key prefix.
- Content type, file size, and image processing limits are enforced server-side.
- Existing `business-assets` objects are copied and verified before URL fields are rewritten.
- Shared invoices define whether assets are snapshotted or served through token-scoped access.

### Email

The API calls Resend. Invoice sends use an idempotency key. If a send must survive process failure, the invoice transaction records an outbox job and a worker in the same modular monolith performs the external call. Provider message IDs and safe failure metadata are stored for support.

### AI and receipt extraction

OpenAI or another AI provider is called only by the API. Remove `VITE_OPENAI_API_KEY`, `EXPO_PUBLIC_OPENAI_API_KEY`, `dangerouslyAllowBrowser`, and direct mobile provider calls.

AI routes require:

- authentication and organisation authorization
- request and file-size limits
- rate and spend limits
- redaction-aware structured logs
- explicit retention rules
- typed, validated outputs before accounting data is persisted

AI output is untrusted input. It may propose receipt fields or invoice actions; normal domain validation and permissions still apply.

## Observability and operations

Every request receives a request ID. Structured logs include route, status, duration, deployment version, and safe user/organisation identifiers. Never log passwords, session cookies, authorization headers, provider keys, raw receipt contents, or full financial records.

Minimum operational signals:

- HTTP request count, latency, and error rate
- database pool saturation and query latency
- authentication successes and failures
- job/outbox age and retry count
- email and AI provider failures
- migration version and readiness status

Add OpenTelemetry when cross-service tracing is useful; it is not required to create the first API route.

The web client reports browser errors to Sentry when `VITE_SENTRY_DSN` is set at build time. The SDK loads after first paint and is omitted from the bundle when the DSN is unset. Session Replay, Feedback, and performance tracing are off. `sendDefaultPii` is off (SDK 11 uses `dataCollection`), and the user is identified by id only. Share tokens in public invoice URLs are redacted. API `requestId` values are kept on web API errors and sent as a Sentry tag. Production source maps are uploaded for the git SHA when `SENTRY_AUTH_TOKEN` is present, then removed from `dist` before Cloudflare Pages deploy. Setup and verification live in `docs/sentry-web.md`.

Expose:

```text
GET /healthz   process health only
GET /readyz    database and required dependency readiness
```

Backups, restore tests, migration rollback/roll-forward procedures, and secret rotation are release requirements.

## Testing

Use:

- unit tests for pure domain calculations and permission rules
- component tests for web and mobile behaviour
- API integration tests against a temporary SQLite file with `api/sqlite-migrations/` applied
- contract tests for Zod DTOs and Hono responses
- Playwright for critical browser flows
- mobile integration tests for authentication, deep links, offline recovery, and mutation idempotency

Do not mock Drizzle in the tests intended to validate SQL, constraints, or transactions. Postgres RLS tests are deferred.

Critical scenarios:

1. Cross-organisation reads and writes fail.
2. Retried invoice creation returns the original result.
3. Invoice, lines, sequence, and journal commit or roll back together.
4. Server totals cannot be overridden by client totals.
5. Shared tokens enforce active/expiry state without exposing other rows.
6. Old and new schemas overlap during expand/contract migrations.
7. Web and supported mobile versions work during each feature-flag phase.
8. Source and target row counts, totals, object counts, and sampled hashes reconcile.

## CI/CD

**Current repository web quality gates (2026-11-06):** CI runs raw `pnpm lint`
and explicit `tsc --noEmit` checks for `tsconfig.app.json` and `tsconfig.node.json`.
All three commands require exit 0; web lint and project typechecking have no
allowed error count or non-blocking fallback. The release verification job
requires the same checks before deployment. Existing lint warnings remain
visible and do not fail the job. A built-in Node regression test injects failing
lint/app/Node tools into the actual workflow commands and verifies that each
failure blocks its check. Triggers, permissions, tested-commit selection and
deployment conditions are unchanged.

The target pipeline remains:

Pull requests run:

```text
pnpm install --frozen-lockfile
  → lint
  → typecheck
  → unit/component tests
  → empty-database migration test
  → API integration tests on SQLite
  → web/API/mobile build checks
  → Playwright critical flows
```

Production deploys:

```text
build immutable API artifact
  → backup / pre-migration checks
  → run controlled migrations
  → deploy API
  → deploy web
  → publish mobile separately
  → smoke and reconciliation checks
```

Local Node applies `api/sqlite-migrations/` on startup. Production Durable Objects apply pending migrations inside `storage.transactionSync` before serving. Do not edit an applied file.

## Hosting

Production is Cloudflare Pages plus the Hono Worker. Postgres hosting is deferred.

| Concern | Current |
| --- | --- |
| API | Hono Worker `ledgercraft-api` |
| Data | SQLite Durable Objects |
| Web | Vite on Cloudflare Pages, `/api` proxied to the Worker |
| Mobile | Expo, calling the public HTTPS API |
| Files | SQLite objects unless optional object storage is configured |

The first production host is Cloudflare: **Pages** for the Vite SPA, a **Node container** for Hono (`Dockerfile`, `API_HOST=0.0.0.0`), and Postgres (Neon or equivalent) via `DATABASE_URL`. Same-origin `/api/*` is a Pages Function proxy (`functions/api/[[path]].ts`) so Better Auth cookies stay on the site origin. Object storage is a filesystem adapter locally; R2 is the S3 adapter when `S3_BUCKET` is wired. Operational runbook: `deploy/cloudflare.md`.

D1 is not the database. Workers + Hyperdrive are a later option only if transaction-mode pooling is proven against `set_config('app.organisation_id', …, true)`. They are not the initial runtime.

## Rules for implementation and review

1. New domain work includes contracts, route, use case, repository, Query hook, and tests.
2. Do not add new `supabase.from`, Storage SDK, Edge Function, or direct AI-provider calls in clients.
3. Keep module files near 400 lines; split by use case before extending god files.
4. Zod DTOs are the transport source of truth. Drizzle types stay inside the API.
5. Ownership IDs are derived from the session and active membership, never trusted from request bodies.
6. Use cases own transactions. Repositories accept a transaction/database interface.
7. Server state belongs in Query, not Zustand, AppContext, or duplicate singleton caches.
8. Persist money as exact values and calculate authoritative totals on the server.
9. Every retriable mutation has an idempotency and conflict strategy.
10. UI permission guards never replace API authorization.
11. Production schema changes include reviewed SQL migrations and integration tests.
12. Do not combine UI redesign, router migration, directory moves, and data-plane cutover in one change.

## Current versus leftovers

| Running architecture | Still in the tree, not a pattern |
| --- | --- |
| Web and mobile call Hono | Tombstone Supabase service files. New imports are lint-banned |
| Better Auth | Old auth context and Zustand auth slice |
| Organisation membership | Leftover client caches (`DataManagerSOLID`, `AppContext`) |
| Drizzle repositories | SQL-shaped client services |
| TanStack Query on newer screens | A second toaster and hand-rolled forms on older screens |
| React Router and React Navigation | TanStack Router, deferred |
| `src/`, `mobile/`, `api/` | `apps/`, deferred |
| SQLite Durable Objects | Postgres RLS, deferred |
| Reviewed `api/sqlite-migrations/` | `supabase/migrations/` and `migrations/*.sql`. Do not replay them |

## Trade-offs

- Durable Objects give a transaction boundary per organisation. That is a different operational model than one Postgres.
- Organisation tenancy is membership plus repository predicates. Postgres RLS is deferred, not a second check to add now.
- Exact decimal text is more verbose than JavaScript numbers and is required.
- Per-domain `VITE_*_API` flags still exist so Vitest can force old callers onto the tombstone. Do not add a new flag.
- Leftover client caches remain until a domain is cut over on its own. Do not extend them.

## Success criteria

- New product data goes through Hono, a Zod contract, and a Drizzle repository.
- Better Auth is the only session system that authorizes product data.
- Every business row is organisation-scoped. The scope comes from the membership, not the body.
- Invoice creation commits number, lines, totals, journal, and the idempotency result in one transaction. Quotes do not post.
- New server state uses TanStack Query.
- The SQLite schema can be recreated from `api/sqlite-migrations/`.
- AI and email credentials never appear in browser bundles or mobile releases.
- A new feature is one module, not a new god service, and it does not start a deferred migration.

## References

- [TanStack Router: Vite installation](https://tanstack.com/router/latest/docs/framework/react/routing/installation-with-vite)
- [TanStack Router: search parameters](https://tanstack.com/router/latest/docs/framework/react/guide/search-params)
- [TanStack Query v5: overview](https://tanstack.com/query/latest/docs/framework/react/overview)
- [TanStack Query v5: React Native](https://tanstack.com/query/latest/docs/framework/react/react-native)
- [Hono: validation](https://hono.dev/docs/guides/validation)
- [Hono: RPC](https://hono.dev/docs/guides/rpc)
- [Drizzle ORM: migrations](https://orm.drizzle.team/docs/migrations)
- [Drizzle ORM: transactions](https://orm.drizzle.team/docs/transactions)
- [Better Auth: Drizzle adapter](https://www.better-auth.com/docs/adapters/drizzle)
- [Better Auth: Expo integration](https://www.better-auth.com/docs/integrations/expo)
- [Better Auth: session management](https://www.better-auth.com/docs/concepts/session-management)
- [OWASP: Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

Quote conversion retains an unposted invoice draft. Conversion/replay cannot recognise receivables, revenue or GST; the normal invoice issue transition posts once. Previously recorded journals remain immutable and require reviewed corrections rather than automatic rewriting (issue #167).

Selected accounting report dates remain calendar dates when anchoring browser charts; UTC-noon conversion must not move a month-end to the next local day (issue #168).
