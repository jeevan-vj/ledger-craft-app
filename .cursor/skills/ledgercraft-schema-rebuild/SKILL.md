---
name: ledgercraft-schema-rebuild
description: SQLite migrations only. Do not replay old SQL.
---

# Schema

Current DDL is a numbered file in `api/sqlite-migrations/`. Follow `ledgercraft-invariants` and `api/sqlite-migrations/README.md`.

Do not replay `supabase/migrations/` or `migrations/*.sql`. Do not treat `src/services/supabaseService.ts` or generated Supabase types as a source of truth. Those files are tombstones.

List the migration directory and use the next prefix. Do not edit an applied file.
