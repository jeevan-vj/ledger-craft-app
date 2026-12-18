---
name: ledgercraft-check
description: Verify one product feature (invoices, GST, bank, reports and the rest) end to end.
---

# Verify a feature

Shared contract: `docs/feature-verification.md`.

1. Find the feature by `id` in `docs/feature-verification.json`.
2. Run its `flow` from `route` on web, then the matching Expo screen where present. Use fresh synthetic companies on loopback only. Label API setup and provider mocks.
3. Assert its `expectation`. That is the accounting check.
4. Run its `apiTests` from the repository root in the `docs/agent/TEST_MATRIX.md` shape, for example `pnpm test:api -- src/modules/quotes`.
5. Read each `uiDrivers` entry's setup and evidence boundaries before running it.
