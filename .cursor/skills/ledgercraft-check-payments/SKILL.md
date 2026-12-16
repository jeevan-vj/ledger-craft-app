---
name: ledgercraft-check-payments
description: Payments and receipts.
---

# Verify payments and receipts

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Part-pay an issued invoice, retry the same key, attempt overpayment, settle, inspect receipt, reverse with a dated reason.

Start web at `/payments`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Exactly one receipt/journal per accepted payment; balance cannot go negative; reversal preserves original payment and receipt.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/payments
pnpm test:api -- src/modules/receipts
```
