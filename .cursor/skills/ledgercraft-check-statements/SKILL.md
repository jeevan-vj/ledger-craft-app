---
name: ledgercraft-check-statements
description: Statements and reminders.
---

# Verify statements and reminders

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Generate a dated customer statement, retain/share snapshot, download PDF, change source, inspect original snapshot, opt out and run reminder contract.

Start web at `/customer-statements`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Snapshot remains unchanged; opt-out is respected; transport acceptance and live delivery are separate evidence.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/customer-statements
```
