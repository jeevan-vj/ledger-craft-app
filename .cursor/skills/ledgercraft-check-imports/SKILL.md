---
name: ledgercraft-check-imports
description: Invoice and document imports.
---

# Verify invoice and document imports

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Import PDF/photo, review extracted lines/contact/duplicate, choose sales or purchase, commit draft, inspect locked original; reject over-limit and malicious input.

Start web at `/invoices/import`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Only reviewed drafts are committed; no send/pay/post side effect; exact cents and document prompt boundaries hold; unavailable provider is visible.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/invoice-imports
pnpm test:api -- src/modules/storage
```
