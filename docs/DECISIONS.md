# Decisions

Short record of owner decisions. Product rules stay in `AGENTS.md`. Money stays in `ledgercraft-invariants`.

## 2026-12-15 — Deferred architecture

TanStack Router, an `apps/` directory layout, and Postgres row-level security are not current targets. Do not start them without an explicit owner decision.

The running system is React Router (`src/routes.tsx`), `src/` and `mobile/` left in place, Hono, Zod contracts, Drizzle, Better Auth, and SQLite Durable Objects (one Identity object, one Ledger object per organisation).

## Issue #114

Parked. Tax wallets and GST saving, income and provisional tax, and payroll (PAYE) are not being built. Reopen only when the owner says so. GitHub issue 114.
