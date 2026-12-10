---
name: joycraft-wave
description: Fast Antigravity wave workflow via wave-ctl.mjs.
---

Run `node .joycraft/runtime/wave-ctl.mjs init --slug <slug> --mode <direct|wave>` (skip `update-check.mjs`, `queue-check.mjs`; shell `&&`/`;`/`|` allowed). Read `contextSlice`.
- **direct:** Implement, then invoke cold `joycraft-reviewer` (`wave-ctl.mjs verify --slug <slug>`).
- **wave:** Freeze shared interfaces concisely, invoke 2–4 parallel `joycraft-implementer` workers with disjoint files, then one cold reviewer.
- **Review tier:** Use `joycraft-reviewer` (`flash`), or `joycraft-reviewer-deep` (`Model: escalateTo`) when `review-tier` / `reviewConfig` escalates.
On `FAIL`, fix (`review-tier --failed`) and re-run `--delta`. On `PASS`, run `node .joycraft/runtime/wave-ctl.mjs finalize --slug <slug> --verdict PASS --summary "..." --message "..."`.
