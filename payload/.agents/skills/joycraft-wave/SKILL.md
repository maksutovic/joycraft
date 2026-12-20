---
name: joycraft-wave
description: Fast Antigravity wave workflow via wave-ctl.mjs.
---

Run `node .joycraft/runtime/wave-ctl.mjs init --slug <slug> --mode <direct|wave>` (shell `&&`/`;`/`|` allowed). It refuses a slug whose feature folder, archive or queue exists: then use the Joycraft queue. Read `contextSlice`.
- **direct:** Implement, then invoke cold `joycraft-reviewer` (`wave-ctl.mjs verify --slug <slug>`).
- **wave:** Freeze shared interfaces concisely, invoke 2–4 parallel `joycraft-implementer` workers with disjoint files, then one cold reviewer.
- **Review tier:** Use `joycraft-reviewer` (`flash`), or `joycraft-reviewer-deep` (`Model: escalateTo`) when `review-tier` / `reviewConfig` escalates.
On `FAIL`, fix (`review-tier --failed`) and re-run `--delta`. On `PASS`, change nothing, then run `node .joycraft/runtime/wave-ctl.mjs finalize --slug <slug> --verdict PASS --receipt <RECEIPT> --summary "..." --message "..."` with the reviewer's `RECEIPT`. Finalize commits only the reviewed files and refuses any change made after verify: verify and review again.
