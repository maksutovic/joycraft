---
last_updated: 2026-11-29
last_updated_by: Maximilian Maksutovic
---

# Promises

> Guarantees this repository keeps after every change. `cleanup.mjs tidy` runs
> each Check at session end; a broken one holds the PR until the owner decides.

| Promise | Check | Why |
|---|---|---|
| AGENTS.md stays under 32 KB | `test $(wc -c < AGENTS.md) -lt 32768` | Codex stops reading AGENTS.md at 32,768 bytes |
| payload/PIN matches payload/ | `node scripts/pin-payload.mjs --check` | The install and its hashes come from PIN; a stale PIN ships files that do not match their hashes |
