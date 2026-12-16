---
name: ledgercraft-check-stripe
description: Stripe payment operations.
---

# Verify stripe payment operations

Shared contract: `docs/feature-verification.md`. This skill is only the domain delta.

## Flow

Use local mock onboarding/Checkout, deliver signed duplicate events, inspect settlement/refund and read-only daily verification; test unavailable capability.

Start web at `/settings`; check `src/routes.tsx` for current routes. Use the corresponding Expo screen where present. Run with fresh synthetic companies on loopback only. Label API setup and provider mocks explicitly.

## Accounting check

Verified event creates one payment/clearing posting; paid capture is not bank payout; payout/dispute/excess-capture gaps remain explicit.

## Test

From the repository root, one command in the `docs/agent/TEST_MATRIX.md` shape:

```bash
pnpm test:api -- src/modules/stripe
```
