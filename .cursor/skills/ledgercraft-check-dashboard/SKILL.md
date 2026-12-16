---
name: ledgercraft-check-dashboard
description: Dashboard and saved reports.
---

# Verify dashboard and saved reports

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Change layout, save filter, reload/switch company, open linked source and compare summary to posted reports.

Start web at `/`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Operational activity is distinguished from ledger totals; per-user layouts and company-scoped saved filters do not leak.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/dashboard
```
