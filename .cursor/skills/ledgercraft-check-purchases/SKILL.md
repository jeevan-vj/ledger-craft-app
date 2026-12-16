---
name: ledgercraft-check-purchases
description: Vendors and bills.
---

# Verify vendors and bills

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create vendor and draft bill, receive, split-pay, retry, cancel/restore where permitted; export vendors.

Start web at `/bills`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Draft bill posts nothing; AP equals unpaid received bills; duplicate payment cannot reduce AP twice; CSV neutralises formulas.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/purchases
```
