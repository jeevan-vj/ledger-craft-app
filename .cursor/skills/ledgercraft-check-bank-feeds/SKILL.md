---
name: ledgercraft-check-bank-feeds
description: Bank feed connections.
---

# Verify bank feed connections

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Test disabled capability, internal Personal App gate, mocked import retry and disconnect; verify tenant scoping.

Start web at `/bank-accounts`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Never claim Full App OAuth/accreditation or live bank proof from mocks; credentials remain server-only.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/bank-feeds
```
