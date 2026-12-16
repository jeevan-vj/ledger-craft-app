---
name: ledgercraft-check-companies
description: Companies and permissions.
---

# Verify companies and permissions

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create two synthetic companies, switch, invite a read-only member, attempt a forbidden write and cross-company read.

Start web at `/settings`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Each company retains separate books; revoked membership immediately loses access; invitations do not imply email delivery.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/organisations
```
