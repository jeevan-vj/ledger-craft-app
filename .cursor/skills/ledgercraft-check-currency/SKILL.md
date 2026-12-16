---
name: ledgercraft-check-currency
description: Currency and reviewed FX.
---

# Verify currency and reviewed fx

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Set base currency/dated rate, create foreign source, review carrying settlement, post period-end revaluation and next-day reversal.

Start web at `/settings`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Used rates/snapshots immutable; report base restrictions remain explicit; unsupported foreign bank matching is rejected.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/currency
```
