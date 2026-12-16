---
name: ledgercraft-check-invoices
description: Invoice lifecycle.
---

# Verify invoice lifecycle

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create a draft with discounts and multiple taxes, reload, issue, duplicate, cancel and restore; inspect audit history.

Start web at `/invoices`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Server totals win; drafts do not post; cancellation/restoration is balanced and immutable; explicit exempt taxes remain empty.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/invoices
```
