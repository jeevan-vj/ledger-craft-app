---
name: ledgercraft-check-identity
description: Account access and recovery.
---

# Verify account access and recovery

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Sign up, sign in, inspect sessions, request reset, reject expired/reused reset, revoke another session.

Start web at `/settings`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Reset revokes old cookie and bearer sessions; neutral unknown-email response; do not expose tokens in screenshots.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/auth
```
