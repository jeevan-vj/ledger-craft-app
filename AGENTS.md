# AGENTS.md

The only always-on rules. `CLAUDE.md` and `GEMINI.md` point here.

A small NZ business invoices, takes payment once, records bills and expenses, reconciles the bank, and explains GST. Balanced journals. Not a rewrite. Not an Akaunting clone unless the task is a parity row.

Issue #114 stays parked: tax wallets, GST saving, income and provisional tax, and payroll (PAYE) wait until the owner reopens that issue.

## Stack

Client → Hono → use case → repository → Drizzle → SQLite. Web `src/` :8080, React Router. Mobile Expo `mobile/`, React Navigation. API `api/` :3001, Better Auth. Production: one Identity Durable Object and one Ledger Durable Object per organisation. Contracts: `packages/contracts`. Ownership ids come from the session, never the body. UI: `DESIGN.md`. Exemplars: `docs/agent/GOLDEN_PATHS.md`.

TanStack Router, an `apps/` move, and Postgres RLS are deferred (`docs/DECISIONS.md`). Do not start them.

## Non-negotiables

- No migration, Drizzle schema, money/GST/invoice/quote formula, auth, CI/release, or secret change without a human (`needs-human`, `risk:high`). List `api/sqlite-migrations/` and take the next prefix. Applied SQL stays byte-for-byte. Formulas: `ledgercraft-invariants`.
- Stored totals use `computeInvoiceTotals` and `roundMoney`. Bill lines use `calculateBillLines`. Quotes and drafts do not post journals.
- No new Supabase, Edge Function, client `VITE_OPENAI_*`, second session, TanStack Router, or `apps/` move.
- Do not mock Drizzle in SQL tests. Do not weaken CI, skip independent review, or merge to finish. Do not commit transcripts, secrets, or customer data.
- Never touch git stashes. Never print or log secrets.

## Risk and the seven checks

Paths and the review loop are only in `docs/PIPELINE.md`. `risk:low` matches none of them. `risk:medium` is other behaviour; a person merges it. `risk:high` is migrations, money/GST/invoice/quote math, auth, workflows/release, verification-policy files, secrets, or a major dependency. The author does not apply `review-passed` or `auto-merge-eligible`. Auto-merge is not implemented.

CI fails on the first lint or typecheck error. Node 22: `pnpm lint`, both `tsc` projects, `pnpm test:run`, `pnpm build`, release readiness. Node 24: `pnpm test:api && pnpm test:contracts && pnpm type-check:api`. Node 20, in `mobile/`: lint, tsc, Jest, iOS export. Paste `ledgercraft-verify`. `not run` only for `node-major`, `tool-missing`, or `billing`.

## Tests

Failing test first. Command shape is `docs/agent/TEST_MATRIX.md`:

```bash
pnpm test:api -- src/modules/sales/sales.test.ts
```

Same shape for `pnpm test:contracts`, `pnpm test:run`, and `cd mobile && npm test -- <file>`. Do not add your own `--`. API SQL uses `api/src/test/harness.ts`. Then `node scripts/books-flow-check.mjs --run`. One row in `docs/agent/CODEMAP.md`.

## Open only when the task names it

`docs/agent/CODEMAP.md`, `docs/agent/GOLDEN_PATHS.md`, `docs/DECISIONS.md`, `docs/evidence/README.md`, `deploy/cloudflare.md`, `TARGET_ARCHITECTURE.md`, the Akaunting backlog. Evidence is an archive, not instructions. Ignore other root markdown.
