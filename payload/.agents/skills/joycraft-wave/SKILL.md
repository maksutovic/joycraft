---
name: joycraft-wave
description: Fast Antigravity wave workflow via wave-ctl.mjs.
---

Run `node .joycraft/runtime/wave-ctl.mjs init --slug <slug> --mode <direct|wave>` (skip `update-check.mjs` and `queue-check.mjs`; shell `&&`/`;`/`|` allowed). Read `contextSlice`.
- **direct:** Implement, then invoke cold `joycraft-reviewer` (`wave-ctl.mjs verify --slug <slug>`).
- **wave:** Freeze shared interfaces concisely, invoke 2–4 parallel `joycraft-implementer` workers with disjoint files, then one cold `joycraft-reviewer`.
On `FAIL`, fix and re-run reviewer with `--delta`. On `PASS`, run `node .joycraft/runtime/wave-ctl.mjs finalize --slug <slug> --verdict PASS --summary "..." --message "..."`.
