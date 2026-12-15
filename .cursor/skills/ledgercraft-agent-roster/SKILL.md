---
name: ledgercraft-agent-roster
description: Who owns which directory. Rules are AGENTS.md.
---

# Agent roster

Follow `AGENTS.md`. Do not launch a reconstruction wave. W1–W13 are done. TanStack Router, an `apps/` move, and Postgres RLS are deferred (`docs/DECISIONS.md`).

| Concern | Owns | Does not own |
| --- | --- | --- |
| Rules and status | `AGENTS.md`, `docs/DECISIONS.md`, `.cursor/skills`, `.cursor/rules` | Feature code |
| API | `api/src/modules/*` | `src/**/*.tsx`, `mobile/**` |
| Contracts | `packages/contracts` | Drizzle, UI |
| Auth | `api/src/modules/auth/` | Invoice math, styling |
| Web | `src/` Query hooks and UI. `DESIGN.md` wins | Drizzle, mobile |
| Mobile | `mobile/` | Web router, API SQL |
| Schema | `api/sqlite-migrations/`, Drizzle schema | React, renumbering applied SQL |
| Verification | Tests and `ledgercraft-verify` | Claiming CI without command output |
| Review | Someone else's pull request, via `docs/PIPELINE.md` | Reviewing a pull request this session authored |

One module folder at a time. Schema SQL and the API that uses it do not land as two uncommitted halves. The same builder applies review fixes.
