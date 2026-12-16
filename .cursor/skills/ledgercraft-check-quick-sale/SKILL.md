---
name: ledgercraft-check-quick-sale
description: Quick sale.
---

# Verify quick sale

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

On Expo enable Sell, arrange tiles, charge cart, double-tap/retry, view/share receipt, inspect day summary and offline error.

Start web at `/invoices`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

One invoice/full payment/receipt per persisted cart key; daily gross equals method totals; once-rounded cart total; named customer sale remains in day summary.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/sales
```
