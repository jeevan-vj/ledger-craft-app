---
name: ledgercraft-check-profile
description: Business settings and branding.
---

# Verify business settings and branding

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Save business identity, valid logo and invoice palette, reload, preview an invoice; reject malformed and oversized logos.

Start web at `/settings`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Printed seller identity matches effective GST registration; failed photo reads must not save a broken profile.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/business-profile
```
