---
name: ledgercraft-check-banking
description: Bank accounts and transactions.
---

# Verify bank accounts and transactions

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create a bank account, record transfer, import a mapped CSV twice, review balances and saved statement.

Start web at `/bank-accounts`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Import changes displayed balance once; transfers net to zero across own accounts; foreign bank statements fail closed.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/bank
```
