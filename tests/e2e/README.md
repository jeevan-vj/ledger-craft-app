# Browser checks

The bookkeeper path is `node scripts/books-flow-check.mjs --run`. It runs `tests/e2e/accountant-books.spec.ts` on Chromium only when the diff touches signup, onboarding, invoices, payments, expenses, or GST.

Scoped unit and API commands are in `docs/agent/TEST_MATRIX.md`. Do not treat an older finance e2e guide as the suite. Those notes were removed.
