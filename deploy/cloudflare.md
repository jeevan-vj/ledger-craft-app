# Cloudflare deployment

The `mobile-app` branch targets Cloudflare's free plan. Pages serves the Vite
frontend (`ledger-craft-app`); the `ledgercraft-api` Worker routes Hono requests
to SQLite-backed Durable Objects. One Identity object owns Better Auth users,
unique emails and sessions. Each organisation has a separate Ledger object for
its accounting records and attachments. The authenticated gateway chooses the
organisation object; client-supplied tenant IDs do not grant access.

This is the approved replacement for the earlier container/PostgreSQL proposal.
Booting the Worker does not require D1, paid Containers, R2, PostgreSQL, or Supabase.
Email (Resend) and server-side AI (OpenAI, xAI, or Workers AI) are part of the product
when their Worker secrets are set. They are not required to boot. Without those secrets
the API reports them unavailable. Do not describe the deploy as having no external email or AI.
Durable Objects provide the transaction boundary and
CPU budget needed by accounting operations and secure password hashing. Money
is stored as decimal TEXT and calculated with exact server decimal helpers.
Attachments are stored in SQLite with a 1 MB size limit; PDFs can be generated
and downloaded by the client. Email delivery and AI features are available only
when their optional Worker secrets are configured; otherwise the API reports
them unavailable and clients show manual/share-link fallbacks.

## Quote PDFs

The `BROWSER` binding (Cloudflare Browser Run) makes the PDF attached to quote emails. It needs no API token or secret.

- If the PDF fails, takes over 15 seconds or is over 1 MB, the email still goes out with the link alone. The Worker logs `quote_pdf_unavailable`.
- Checked 2026-12-25: Workers Free allows 10 browser minutes a day and one PDF every 10 seconds. Workers Paid includes 10 browser hours a month, then $0.09 an hour. Current figures: https://developers.cloudflare.com/browser-run/pricing/ and https://developers.cloudflare.com/browser-run/limits/
- Customer and quote details are sent to Browser Run as HTML for each render. JavaScript is off. A remote logo URL is fetched by that browser.
- The latest PDF for each quote is kept in the organisation's private file storage so a retried email sends identical bytes. It is removed with a deleted draft or a purged account.
- To turn it off, remove the `browser` line from `deploy/api/wrangler.jsonc` and redeploy.

## Web error monitoring

Browser errors go to Sentry only when the production build was given `VITE_SENTRY_DSN`. The SDK is a separate chunk that loads after the first paint. Replay, Feedback, and performance tracing are off. The release workflow uploads hidden source maps for the git SHA when the production environment secret `SENTRY_AUTH_TOKEN` exists, then deletes `dist/**/*.map` before `wrangler pages deploy`. Missing token skips the upload and the site still deploys. The service worker does not precache maps. Details and the setup checklist are in `docs/sentry-web.md`.

**Latest release (2026-10-03): GST return workflow deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://ffe0f1fc.ledger-craft-app.pages.dev
- Frontend: `714caea84c59`, version 0.0.8.
- Worker: `77d9125d-f89c-44fb-9ec2-1d50ad1c7603`.
- Migration: none; readiness remains `0004_purchases-payables.sql`.
- Source commit: `3edffa6` on `mobile-app`; no Git push was requested.
- `pnpm deploy:cloudflare` exited zero: 53 contract and 77 API tests, SQLite
  validation, API/contracts/Worker typechecks, production build, Pages
  Functions compile, and Worker dry run passed.
- Live smoke checks passed readiness, signup/session, tenant isolation, exact
  invoice totals, named-charge save/reopen/remove, concurrent invoices,
  rollback, idempotency, attachments, public sharing, sign-out/sign-in, and
  persistence. The existing signing secret was preserved.
- Authenticated production Chrome verified build `714cae`, Q3 period selection,
  live invoice/expense/reconciliation loading, and the final Review & Save copy
  explaining the myIR filing boundary. The flow was cancelled without saving
  and the disposable account signed out. Local Browser verification covered
  draft persistence, PDF generation, myIR-reference filing, and reload
  persistence. No synthetic GST filing was written to production.

**Earlier release (2026-10-03): purchases/payables deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://eb7d93c7.ledger-craft-app.pages.dev
- Frontend: `2fb57d9d033e`, version 0.0.8.
- Worker: `383a4429-5305-412d-b95b-70ac37cb2bd6`.
- Migration: `0004_purchases-payables.sql`; readiness reports it applied.
  The additive migration creates tenant-scoped vendors, bills, bill lines and
  bill payments with exact-decimal checks and composite tenant foreign keys.
- Source commit: `b97b09e` on `mobile-app`; no Git push was requested.
- `pnpm deploy:cloudflare` exited zero: 50 contract and 77 API tests, SQLite
  validation, API/contracts/Worker typechecks, the production build, Pages
  Functions compile and Worker dry run passed.
- Live smoke checks passed readiness, signup/session, tenant isolation, exact
  invoice totals, named-charge save/reopen/remove, concurrent invoices,
  rollback, idempotency, attachments, public sharing, sign-out/sign-in and
  persistence. The existing signing secret was preserved.
- Local authenticated Browser verification covered vendor create/search/edit/
  reload, bill draft/edit/receive/void, exact GST totals, overpayment rejection,
  partial/final payment, reload persistence, and 390px responsive layouts. The
  production canonical Browser session signed in and out successfully, but its
  installed PWA shell remained on build `1a996c`; Force Refresh was not used
  because it clears browser caches and local storage. Production metadata and
  the freshly published Pages artifact report `2fb57d9d033e`.

**Earlier release (2026-10-03): expense flow repair deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://58800acb.ledger-craft-app.pages.dev
- Frontend: `1a996cac23f2`, version 0.0.8.
- Worker: `6b5c99a4-7df6-4a91-8cfb-493b88708c97`.
- Migration: `0003_expense_gst_treatment.sql`; readiness reports it applied.
  Existing expense rows are preserved with standard/none/100/0 GST defaults.
- `pnpm deploy:cloudflare` exited zero: 46 contract and 75 API tests, SQLite
  validation, API/contracts/Worker typechecks, the production build and Worker
  dry run passed.
- Live smoke checks passed readiness, signup/session, tenant isolation, exact
  invoice totals, named-charge save/reopen/remove, concurrent invoices,
  rollback, idempotency, attachments, public sharing, sign-out/sign-in and
  persistence. The existing signing secret was preserved.
- An isolated production browser session verified build `1a996c`, accessible
  amount/tax inputs, NZD formatting, expense create/edit/reload, Approved status,
  and persisted Partial / Entertainment (50%) / 50% GST fields. The synthetic
  account signed out afterward. The existing Chrome profile still showed the
  prior PWA shell, so its caches and local storage were left untouched.
- Source changes remain uncommitted in the `mobile-app` checkout.

**Earlier release (2026-10-02): web and mobile design systems deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://c2dc7d87.ledger-craft-app.pages.dev
- Frontend: `ad2aaea114f0`, version 0.0.8.
- Worker: `d8bff048-7d26-48e1-8384-18b6d3031ac8`.
- Source commit: `3bfbffb` on `mobile-app`; the GitHub push is pending an
  authorized repository credential after the configured account returned 403.
- No new SQL migration; readiness remains `0002_business_bank_details.sql`.
- `pnpm deploy:cloudflare` exited zero: 45 contract and 75 API tests, SQLite
  validation, API/contracts/Worker typechecks, the production build and Worker
  dry run passed.
- Live smoke checks passed readiness, signup/session, tenant isolation, exact
  invoice totals, named-charge save/reopen/remove, concurrent invoices,
  rollback, idempotency, attachments, public sharing, sign-out/sign-in and
  persistence. The existing signing secret was preserved.
- Chrome verified synthetic signup, the authenticated dashboard, sign-out and
  the fresh Pages artifact at desktop and 390px mobile widths. The canonical
  custom-domain tab retained the previous `934e59` service-worker shell despite
  `/version.json` serving `ad2aaea114f0`; the preview artifact loaded the new
  `index-BCJbg-nm.js` bundle without an update prompt. No customer data changed.

**Earlier release (2026-09-15): invoice sharing deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://6674884d.ledger-craft-app.pages.dev
- Frontend: `934e59362a4f`, version 0.0.8.
- Worker: `26e32c83-ab9f-4eb7-a264-65ecb0d61595`.
- No new SQL migration; readiness remains `0002_business_bank_details.sql`.
- Source commit: `df5508e`; generated version and release evidence are recorded
  in the following metadata commit.
- `pnpm deploy:cloudflare` exited zero: 45 contract and 75 API tests, SQLite
  validation, API/contracts/Worker typechecks, production build and dry run pass.
  The existing standalone web typecheck blocker in
  `src/services/__tests__/aiService.test.ts:21` remains outside this release.
- Live smoke checks pass readiness, authentication, tenant isolation, invoice
  totals/charges, concurrency, rollback, idempotency, attachments, public sharing
  and persistence. The signing secret is preserved.
- Production Chrome verification uses a separate synthetic account: generates
  a link in the invoice list, opens it in a logged-out recipient context, reloads,
  downloads a valid 142,244-byte PDF, checks a 390px mobile viewport, and rejects
  expired/invalid links. The PDF is visually checked against the preview,
  including tax, delivery, bank details, notes and terms. The synthetic owner
  signs out afterward. Customer records are not changed.
- Evidence: `/tmp/ledgercraft-sharing-prod/` and
  `/tmp/ledgercraft-sharing-production-release.log`.

**Earlier release (2026-09-14): invoice bank details deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://75c4989e.ledger-craft-app.pages.dev
- Frontend: `c6c95ec1a8fe`, version 0.0.8.
- Worker: `71f96f39-7989-4f34-a9a3-a093034b19df`.
- Migration: `0002_business_bank_details.sql`; readiness reports it applied.
  The migration adds two nullable text columns. Existing migrations remain
  checksum-tracked; inactive tenant objects migrate on their next startup.
- `pnpm deploy:cloudflare` exited zero. All 45 contract and 75 API tests,
  SQLite validation, API/contracts/Worker typechecks, build and dry run passed.
- Live smoke checks passed authentication, tenant isolation, invoice totals,
  named charges, concurrency, rollback, idempotency, attachments, sharing and
  persistence.
- Chrome on the production custom domain verified bank settings save/reload,
  invoice reload, visible build `c6c95e`, and downloaded PDF with both separate
  account rows. Verification used a synthetic account and signed out afterward.
  Evidence: `/tmp/ledgercraft-bank-prod/`. Customer records were not modified
  by the verification flow.
- Source commits: `527b963` and `ecec12a`; release metadata is recorded afterward.

**Earlier release (2026-09-14): deployed and verified.**

- Website: https://easybiz.iamjeevan.com
- Pages deployment: https://3324259f.ledger-craft-app.pages.dev
- Frontend build: `6849a8db7473` (production, version 0.0.8).
- Worker: `ledgercraft-api`, version `ab83b548-acf0-4c8b-a05b-d8dcdd33dd92`.
- 43 contract tests and 74 API tests passed; web/API/Worker type checks and the
  SQLite schema/constraints checks passed.
- Live checks through the website passed signup, sessions, tenant isolation,
  invoice totals, concurrent numbering, rollback, idempotency, attachments,
  public sharing, sign-out/sign-in and persistence.
- The repeatable script deployed the version-display fix and applied
  `0001_index_session_user.sql`; the live readiness migration header matched.
- Chrome verified existing-account login on the custom domain, the sidebar
  `v0.0.8` / `6849a8`, authenticated refresh and invoice navigation. A tab opened
  during publication briefly referenced an old dashboard chunk; reload loaded
  the current release successfully. The existing update banner can remain visible
  even on the current release; its notification behavior was not changed.
- A pre-deployment session survived Worker redeployment with the local signing
  secret file absent, proving the remote key was preserved.

The CLI's first readiness request needed propagation retries. Pages requires
`CLOUDFLARE_ACCOUNT_ID` in the deployment environment rather than `account_id`
in its TOML configuration; the repeatable script includes both corrections.
Synthetic verification accounts and records remain clearly named as checks.
Email, password-recovery email, Google OAuth and AI services are not configured.

## Setup

The primary website is https://easybiz.iamjeevan.com. Cloudflare Pages associates
this custom domain with `ledger-craft-app`; its DNS CNAME `easybiz` points to
`ledger-craft-app.pages.dev`. The Pages address remains available. Better Auth
uses the custom domain as its base URL and trusts both explicit HTTPS origins.
The deployment script verifies both addresses and runs authenticated smoke
checks using the custom domain as the request Origin. The smoke script derives
its Origin from the supplied URL unless `VERIFY_ORIGIN` is explicitly set.

Use Node.js 24 or newer (Node 26 is the tested local runtime) and the pnpm
version pinned in `package.json`. No Docker or hosted database is required.
Sign in to Cloudflare with `pnpm exec wrangler login`; complete authorization in
the browser. Configuration explicitly targets account
`c611a72b3bacd0c105ab864d7006fca7`.

The Pages project `ledger-craft-app` already exists. Wrangler creates or updates
the Worker and its SQLite Durable Object namespaces from
`deploy/api/wrangler.jsonc`. `wrangler.toml` contains Pages configuration and the
API proxy origin. The Pages production branch label remains `main` when
uploading this `mobile-app` checkout; the script does not merge, commit or push.

If `deploy/secrets.local.json` exists, the script reuses its validated
`BETTER_AUTH_SECRET`. Keep this Git-ignored file backed up securely. If the local
file is missing, the script first inspects the existing Worker's remote secret
names. When `BETTER_AUTH_SECRET` already exists remotely, deployment preserves
that secret without uploading a replacement. A new secret is generated only
when the initial secret is absent; failure to inspect the remote state stops
deployment. Losing a local file must never silently rotate the remote secret.
Do not regenerate a signing secret as part of a routine release: changing it
invalidates existing authentication state. Never place secrets in frontend
build variables.

AI credentials and bindings are server-only. Provider selection is OpenAI,
xAI, then the Cloudflare Workers AI `AI` binding declared in
`deploy/api/wrangler.jsonc`. `INVOICE_IMPORT_AI_PROVIDER` can explicitly select
`openai`, `xai`, `workers-ai`, or `mock`; the named provider must be configured,
and production always refuses `mock`. `WORKERS_AI_MODEL` overrides the default
`@cf/meta/llama-4-scout-17b-16e-instruct` model.

The default model needs no licence step. In a local `wrangler dev` probe against
three synthetic invoices (October 2026) it extracted all 8 scored fields on each,
in about 5-6 seconds, using about 2,000 prompt tokens and roughly 65 neurons per
scan (see `docs/evidence/workers-ai/README.md`). `@cf/meta/llama-3.2-11b-vision-instruct`
can still be selected with `WORKERS_AI_MODEL`, but Cloudflare requires a one-time
Meta licence acceptance first (send one request with `{"prompt":"agree"}` to that
model); until then calls fail with error 5016, which the API returns as 503
`EXTRACTION_PROVIDER_UNAVAILABLE`.

The free allocation is 10,000 neurons per day (about 150 scans at ~65 neurons)
and resets at 00:00 UTC. On Workers Paid, usage beyond that allocation is $0.011
per 1,000 neurons; Llama 4 Scout is priced at $0.27 per million input tokens and
$0.85 per million output tokens (roughly $0.0007 per scan). Quota/rate-limit
responses return 429 `EXTRACTION_PROVIDER_LIMIT` and do not fall back to mock.

Workers AI invoice imports and receipt scans are marked lower confidence for
manual review. Invoice-import confidence is capped at 0.6. Its vision model
accepts PNG/JPEG/WebP images; invoice-import PDFs are rejected with guidance to
upload a photo/screenshot or configure OpenAI/xAI. The local screenshot/demo
hook `WORKERS_AI_FAKE=1` injects a canned Workers binding only outside production.
Migration `0020_workers-ai-extraction-provider.sql` widens the
`import_documents.extraction_provider` CHECK to allow `workers-ai` (existing
values are preserved). It must ship with this provider; without it, saving a
Workers AI extraction fails with a 500.
Never place provider keys in `wrangler.jsonc`, Pages variables, or client
environment files.

Outbound invoice, reminder, and quote email requires both `RESEND_API_KEY` and
`RESEND_FROM`. Use a sending-only Resend key restricted to `jnok.co.nz`; that
domain is already verified in the shared Resend account, so no DNS change is
needed. A suitable sender is `EasyBizInvoice <invoices@jnok.co.nz>`. These four
provider settings remain optional and must not be added to `secrets.required`:

| Secret | Without it |
| --- | --- |
| `RESEND_API_KEY` | Email is unavailable; invoice/reminder/quote endpoints return 503 and clients offer share links. |
| `RESEND_FROM` | Same; both Resend settings must be non-empty. |
| `OPENAI_API_KEY` | OpenAI is skipped; xAI or the `AI` binding may still provide extraction. |
| `XAI_API_KEY` | xAI is skipped; OpenAI or the `AI` binding may still provide extraction. |

Set them against Worker `ledgercraft-api` without writing values to files:

```bash
cd deploy/api
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_FROM
npx wrangler secret put OPENAI_API_KEY
# Optional alternative/fallback:
npx wrangler secret put XAI_API_KEY
```

GST due-date reminder emails carry an unsubscribe link signed with `BETTER_AUTH_SECRET`.
Rotating that secret stops links in emails already sent from working; people can still
turn reminders off in GST settings. Links open at `APP_URL`, or `BETTER_AUTH_URL` when
`APP_URL` is not set.

After deployment, `curl -sS https://easybiz.iamjeevan.com/api/healthz` must show
only `available`/`unavailable` capability states, never provider names or
secret values (`ai` is `available` when the `AI` binding is present). Send one synthetic draft invoice and quote to an authorised test inbox,
open their public links, and confirm the draft invoice changes to `sent` only
after provider acceptance. With email unconfigured, confirm the share fallback
and 503 `EMAIL_UNAVAILABLE`; with AI unconfigured, confirm the receipt UI hides
Scan and explains manual entry. `pnpm deploy:cloudflare` lists remote secret
names only and prints a non-fatal warning when the email provider is incomplete;
OpenAI and xAI remain optional because the Workers AI binding is configured.

## Code and database changes

For application changes only, run `pnpm deploy:cloudflare` from the repository.
It updates the existing resources listed below. Use `pnpm deploy:help` for the
command summary.

For database changes:

1. Edit the Drizzle definitions in `api/src/db/schema/`.
2. Run `pnpm db:generate --name describe_the_change`.
3. Review the new SQL in `api/sqlite-migrations/`. Keep already-deployed SQL
   files unchanged. Include generated metadata with the change.
4. Run `pnpm deploy:cloudflare`. This validates the migrations locally, bundles
   them, deploys the backend, and publishes and verifies the frontend.

`pnpm db:migrate` applies migrations to **local SQLite only**. Production uses
SQLite Durable Objects, so there is no separate D1 migration command. Each
object applies pending migrations transactionally when it next starts, before
serving its request; deployment does not wake every inactive organisation.
Use additive changes compatible with the previous frontend while backend and
frontend deployments roll out. A failed migration rolls back and prevents that
object from serving against a partially changed schema.

## Repeatable release

```bash
pnpm install --frozen-lockfile
pnpm run deploy:check
pnpm run deploy:cloudflare
```

`deploy:check` installs pinned dependencies, regenerates the bundled migration
manifest, runs API/contracts checks and the real SQLite baseline checks, builds
the frontend and Pages Function, typechecks the Worker, and runs Wrangler's
deployment dry run. It makes no production changes.

`deploy:cloudflare` performs those checks, confirms authenticated Cloudflare
access, deploys the Worker while preserving the signing secret, checks API readiness
and anonymous-access rejection, then deploys Pages. It verifies the published
frontend build marker and routes, and runs the authenticated smoke script.
A local lock prevents concurrent releases from the same checkout. If invoking
from multiple machines, coordinate releases outside that local lock. No GitHub
workflow is installed by this script. GitHub production deploys are
`.github/workflows/release.yml`: that workflow runs after CI succeeds on a push
to `main`, and `workflow_dispatch` from `main` remains available.

Production entry points:

- [Website](https://ledger-craft-app.pages.dev)
- [API](https://ledgercraft-api.jeevan90wijerathna.workers.dev)

The Pages Function proxies `/api/*` to the Worker so browser authentication stays
on the Pages origin. Better Auth's URL and trusted origins match that origin.

## Error monitoring (Sentry)

The API Worker reports unhandled errors to Sentry with `@sentry/cloudflare`.
That covers the worker `fetch` handler, the Identity and Ledger Durable Objects,
Hono's `onError` handler, and `/api/auth/*` (Better Auth bypasses Hono). Each
event carries the request id, the route template, the environment, and a release
equal to the git SHA. `sendDefaultPii` stays off. The SDK 11 `dataCollection`
settings match that: no user profile, cookies, request bodies, query strings,
or auth headers. The user attached to an event is the user id only. Share
tokens in `/api/public/invoices/<orgId>_<shareToken>` are redacted from URLs,
transaction names, breadcrumbs, and logs.

The Sentry project is organisation `ledgercraft`, project `ledgercraft-api`,
US region. The DSN is a public client key in `vars.SENTRY_DSN` inside
`deploy/api/wrangler.jsonc`. The Node API, Vitest, and CI do not construct a
Sentry client from that file. The Worker sends events only when
`SENTRY_ENVIRONMENT` is `production`. Local `wrangler dev` loads the DSN but
does not set that variable, so it stays quiet. The release workflow and
`pnpm deploy:cloudflare` set `SENTRY_ENVIRONMENT=production` for the published
Worker, along with `SENTRY_RELEASE` set to the git SHA.

GitHub already has the two values the source-map upload needs:

| Name | Where | Status |
| --- | --- | --- |
| `SENTRY_AUTH_TOKEN` | GitHub Actions secret on the `production` environment | Set. Org token. The upload step skips if it is ever removed. |
| `SENTRY_ORG` | Repository variable, value `ledgercraft` | Set. The upload reads `vars.SENTRY_ORG`. |
| Project slug | Hard-coded in the API release workflow | `ledgercraft-api`. Do not add a `SENTRY_PROJECT` variable; the web workflow uses its own default. |

Optional Worker var: `SENTRY_TRACES_SAMPLE_RATE` (default `0.1`; `0` turns tracing off).

A Worker secret and a plaintext var cannot share a name. If `SENTRY_DSN` was
previously stored with `wrangler secret put`, the next deploy fails until that
secret is removed. The var in `wrangler.jsonc` is the one production should use:

```bash
pnpm exec wrangler secret delete SENTRY_DSN --config deploy/api/wrangler.jsonc
```

The release writes source maps to `.wrangler/api-sourcemaps`. `upload_source_maps`
is on, so Cloudflare receives them too. `scripts/upload-api-sourcemaps.mjs`
uploads them to org `ledgercraft`, project `ledgercraft-api`.

To send one check event, opt in explicitly. Production `NODE_ENV` keeps
`/api/__debug/sentry` unregistered; this command turns the route on and enables
reporting for that local process only:

```bash
pnpm exec wrangler dev --config deploy/api/wrangler.jsonc \
  --var NODE_ENV:development \
  --var SENTRY_ENVIRONMENT:production \
  --var SENTRY_DEBUG_ROUTE:true
curl -i -H 'x-request-id: req_debug_on' http://127.0.0.1:8787/api/__debug/sentry
```

The response is a 503 whose body uses `req_debug_on` and does not include the
internal error text. The Sentry issue should show route `/api/__debug/sentry`,
that request id, and no cookies, Authorization header, `set-auth-token`, or
query string. A normal `wrangler dev` or `pnpm dev:api` session does not send.

## Migrations and local development

Reviewed SQLite SQL lives in `api/sqlite-migrations/*.sql`. The release script
bundles it with checksums. Each Durable Object applies pending migrations
inside `storage.transactionSync` when it starts, before serving requests, and
records the checksum. Before executing schema changes, it records recovery
bookmarks in `_migration_recovery` for migration recovery. A changed previously applied migration fails rather than being
silently replayed. Append new reviewed migration files; never edit an applied
file, replay the old PostgreSQL/Supabase SQL, or use `drizzle-kit push` against
production. Objects created later receive the same checked-in migration history.

Wrangler's `sqlite-v1` migration declares the Identity and Ledger SQLite
classes. It is separate from application table migrations. A successful Worker
upload does not prove that every inactive tenant has already been migrated;
each object applies the current history before serving its next request.
Keep future migrations compatible with rollout and recovery requirements.

For local Node API development, set `DATABASE_URL` to a SQLite filename or file
URL, then migrate and start the API. Use an absolute path to avoid workspace
working-directory ambiguity:

```bash
DATABASE_URL=/absolute/path/ledgercraft.sqlite pnpm db:migrate
DATABASE_URL=/absolute/path/ledgercraft.sqlite pnpm dev:api
pnpm dev
```

The API uses port 3001 and Vite uses 8080 with an `/api` proxy. Local Node SQLite
is useful for API testing; Wrangler local development exercises the production
Worker/Durable Object model:

```bash
pnpm exec wrangler dev --config deploy/api/wrangler.jsonc
```

Provide a development-only Better Auth secret through Wrangler's local secret
configuration. Never use production credentials in tests.

## Verification and free-plan limits

`node scripts/verify-cloudflare.mjs https://easybiz.iamjeevan.com` checks
synthetic signup/login, session rejection, cross-organisation isolation,
invoicing, rollback, concurrent numbering, idempotency, sharing and persistence.
It creates synthetic verification accounts and records; it does not send email.
Browser verification remains necessary to check the actual web flows and PDF
presentation. Record the release build marker, API version and verified flows.

The target is the free plan, not unlimited capacity. Cloudflare enforces free
request, CPU and storage quotas; service can stop at those limits. Do not enable
paid subscriptions or add a paid service as an implicit deployment step.

Platform references: [SQLite-backed Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/),
[Durable Objects free-plan pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

### Additional-charge fix (2026-09-14, published; live mutation verification pending)

Named invoice charges now cross the shared contract, web mapper and SQLite
repository. The server computes fixed/percentage active charges with exact
money helpers; empty lists clear charges. The web form retains legacy unnamed
charges and submits an empty list when charges are disabled. Existing SQLite
columns are reused; no schema migration is required.

Validation: 44 contract tests, 75 API tests, two web mapping tests, API/contracts
and Worker typechecks, real SQLite checks, frontend build and Wrangler dry run
pass (`pnpm deploy:check`). The broader web TypeScript check is blocked by an
existing syntax error at `src/services/__tests__/aiService.test.ts:21`.

Published frontend build `1b3eef9860bf` at
https://aa9f8b7c.ledger-craft-app.pages.dev and Worker version
`1b20615b-343e-4a6f-99e9-38fa157005d3`. The existing signing secret is preserved.
Live readiness returns `0001_index_session_user.sql`; no new migration was needed.
The canonical domain and Pages domain serve the matching build, healthy API,
login and home routes, and reject anonymous `/api/me`. Chrome authenticated
invoice navigation loaded build `1b3eef` after app Force Refresh and reload;
the verification account was signed out afterward. The update banner remains
visible despite the correct build marker.

The full release script was paused before publishing because automatic review
blocked synthetic production test-data creation. After `pnpm deploy:check`
passed and the user explicitly approved Wrangler OAuth, the checked Worker and
Pages artifacts were published directly with the script's Wrangler commands.
Only read-only live HTTP and browser checks ran; the expanded live mutation
smoke script has not run and still needs approval. No customer invoice edits
have occurred: those await the customer's authenticated browser session.
Do not report the requested invoices as corrected.
