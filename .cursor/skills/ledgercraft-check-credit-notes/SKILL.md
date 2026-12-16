---
name: ledgercraft-check-credit-notes
description: Customer credits and refunds.
---

# Verify customer credits and refunds

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Credit an unpaid invoice, allocate credit, credit a paid invoice and refund the correct receipt; attempt excess refund.

Start web at `/invoices`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Credits and refunds have distinct source identities; remaining refundable value is checked live; originals remain visible.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/credit-notes
```
