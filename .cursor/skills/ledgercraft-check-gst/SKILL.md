---
name: ledgercraft-check-gst
description: GST settings and returns.
---

# Verify gst settings and returns

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Confirm registration date/basis/frequency, prepare each supported basis, retain/revise draft, record synthetic external-filing reference, inspect immutable snapshot.

Start web at `/ird-reports`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

October working paper gives invoice 225, payments 180, hybrid 300. Pre-registration sources stay excluded; unknown mappings block filing. This is preparation and recording, not IRD submission.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/tax
```
