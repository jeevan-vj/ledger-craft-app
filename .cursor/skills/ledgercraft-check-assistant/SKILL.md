---
name: ledgercraft-check-assistant
description: Assistant and scanned documents.
---

# Verify assistant and scanned documents

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Test unavailable provider and bounded receipt/PDF extraction; supply embedded prompt instructions; inspect reviewed draft.

Start web at `/expenses`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Document content is untrusted; AI cannot silently post financial transactions; confidence and unavailable states remain visible.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/ai
pnpm test:api -- src/modules/conversations
```
