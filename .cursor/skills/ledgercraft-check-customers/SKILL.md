---
name: ledgercraft-check-customers
description: Customers and collections.
---

# Verify customers and collections

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create and edit a customer, create an invoice, view balance, archive and check historical documents.

Start web at `/customers`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Customer history remains intact; current outstanding amount agrees with invoice balances, not gross sales.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/customers
```
