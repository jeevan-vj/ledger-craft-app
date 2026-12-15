---
name: ledgercraft-check-quotes
description: Quotes and estimates.
---

# Verify quotes and estimates

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create, revise, share, accept and convert a quote; retry conversion; decline another quote.

Start web at `/quotes`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Quote alone posts no journal; conversion creates one invoice; revoked/expired public links cannot act.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/quotes
```
