---
name: ledgercraft-check-recurring
description: Recurring documents.
---

# Verify recurring documents

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create invoice/bill templates, preview occurrence, pause/resume/end; exercise duplicate/catch-up and revoked permission.

Start web at `/recurring`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

One document per occurrence across retries/restarts; owning-company context and current permissions govern jobs; unavailable mail is not sent.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/recurring
```
