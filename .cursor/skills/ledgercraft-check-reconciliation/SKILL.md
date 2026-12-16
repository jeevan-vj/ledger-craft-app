---
name: ledgercraft-check-reconciliation
description: Bank reconciliation.
---

# Verify bank reconciliation

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Match bank lines to existing invoice receipts, supplier payment, paid expense and customer refund; undo/rematch and complete.

Start web at `/reconciliation`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

No second income/GST/cash posting; completed cutoff and linked account identity are protected; difference is zero.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/reconciliation
```
