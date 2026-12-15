# Golden paths

Open this when adding code. Copy the exemplar. Do not add a second pattern. Rules stay in `AGENTS.md`.

| Layer | Exemplar |
| --- | --- |
| API module | `api/src/modules/customers/customers.routes.ts` and `packages/contracts/src/customer.ts` |
| Web HTTP | `src/lib/api/readApiError.ts`. Do not add another `request()` or `*ApiError` |
| Web data | `src/features/customers/hooks/useCustomers.ts` |
| Web auth | `src/context/StableAuthContext.tsx` and `src/features/auth/api/authApi.ts` |
| Mobile HTTP | `mobile/src/features/auth/api/http.ts` |
| Mobile data | `mobile/src/screens/quotes/QuoteListScreen.tsx` |
| Forms | React Hook Form + Zod, `src/components/customer/CustomerFormDrawer.tsx` |
| Toasts | `sonner` via `src/components/ui/sonner.tsx` |
| API errors | `{ error: { code, message, requestId } }` in `api/src/middleware/errors.ts` |
| Money | `api/src/modules/invoices/money.ts` and `api/src/modules/invoices/totals.ts` |
| Dates | `businessDate` in `api/src/modules/sales/sales.service.ts` |
| Migrations | next prefix in `api/sqlite-migrations/`, then `scripts/generate-sqlite-migrations.mjs` |
| Layout | `src/features/<domain>/`, `src/pages/`, `api/src/modules/<domain>/` |
| Tests | `docs/agent/TEST_MATRIX.md` and `api/src/test/harness.ts` |
| UI | `DESIGN.md` and `mobile/src/theme/tokens.ts` |

Tombstone Supabase services, `DataManagerSOLID`, `AppContext`, a second toaster, and client GST math are leftovers. New imports of the tombstones fail lint. Do not add files under `src/services/` or `mobile/src/services/` for new work.
