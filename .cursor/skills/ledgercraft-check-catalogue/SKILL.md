---
name: ledgercraft-check-catalogue
description: Products and services.
---

# Verify products and services

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create an active priced service, edit price, use it on a draft, deactivate, inspect an existing invoice.

Start web at `/items`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Historical invoice values remain unchanged; new selection respects active state and exact quantity/price.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/items
```
