---
name: ledgercraft-knowledge-sync
description: Update docs when commands or status drift.
---

# Knowledge sync

A wave is not done when tests pass if the docs still describe the lost Supabase world or a future that is not true yet.

## When to run

- End of every wave (W0–W9)
- After a domain loses its last `supabase.from`
- After adding/renaming a skill or rule
- When implementation contradicts `TARGET_ARCHITECTURE.md`

## Update map

| Artifact | What to change |
| --- | --- |
| `TARGET_ARCHITECTURE.md` | Current reconstruction status: what exists, what is still Lane A, next gate. Do not silently rewrite the end-state spec. |
| `AGENTS.md` | Short router: stack, safety, commands, and links. Do not paste acceptance diaries back into it |
| `docs/agent/CODEMAP.md` | Module paths when a domain moves. The path test is `scripts/agent-docs.test.mjs` |
| `.cursor/skills/ledgercraft-bootstrap/SKILL.md` | Pointer only. The procedure is `AGENTS.md` |
| `.cursor/skills/*/SKILL.md` | Procedures that drifted; add a skill if the same prompt was pasted twice |
| `.cursor/rules/start.mdc` | The only always-on rule. It points at `AGENTS.md` |
| Reconstruction canvas | Wave todo status if the operating plan changed |

## Status language

Write present tense facts:

- "Hosted public schema is empty"
- "Customers read via Hono"
- "Web invoices still use supabase-js"

Do not write "will" as if it already shipped.

## Skill maintenance

- Keep each `SKILL.md` under 500 lines
- Descriptions: third person, WHAT + WHEN, trigger terms
- Verification before a pull request stays in `ledgercraft-verify`. Do not add a second verify-pr skill.
- If a skill is wrong, patch it in the same PR as the code that proved it wrong
- Delete skills that describe abandoned procedures

## Close-out checklist

- [ ] Current status in `TARGET_ARCHITECTURE.md` matches git
- [ ] `AGENTS.md` commands still run
- [ ] New repeating workflow has a skill or an explicit decision not to
- [ ] No second architecture spec file was added
