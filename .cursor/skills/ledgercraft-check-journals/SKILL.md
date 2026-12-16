---
name: ledgercraft-check-journals
description: Chart of accounts and journals.
---

# Verify chart of accounts and journals

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create accounts, post reviewed opening balances and multiline journal, retry, inspect/export every line; reject imbalance.

Start web at `/journal-entries`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Debits equal credits exactly; posted entries immutable; opening and period turnover are distinct from closing balance.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/journals
pnpm test:api -- src/modules/accounts
```
