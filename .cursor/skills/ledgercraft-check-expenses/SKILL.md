---
name: ledgercraft-check-expenses
description: Expenses and receipt capture.
---

# Verify expenses and receipt capture

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Create an expense with tax on/off, approve/pay, attach receipt, reload; review duplicate receipt and failed scan.

Start web at `/expenses`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

GST follows reviewed exact amount; failed AI must leave a reviewable draft, never silently post; retained source stays private.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/expenses
```
