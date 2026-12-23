---
name: joycraft-wave
description: Fast Antigravity wave workflow via wave-ctl.mjs.
---

Run `node .joycraft/runtime/wave-ctl.mjs init --slug <slug> --mode <direct|wave>` (shell `&&`/`;`/`|` allowed). It refuses a used slug: use the queue. Read `contextSlice`. Run its `preflight`; give the user the message.
- **direct:** Implement, then invoke cold `joycraft-wave-reviewer` (`wave-ctl.mjs verify --slug <slug>`).
- **wave:** Freeze shared interfaces, invoke 2–4 `joycraft-wave-implementer` workers in parallel on disjoint files, then one cold reviewer.
- **Review tier:** Use `joycraft-wave-reviewer` (`flash`), or `joycraft-wave-reviewer-deep` (`Model: escalateTo`) when `review-tier` / `reviewConfig` escalates.
On `FAIL`, fix (`review-tier --failed`) and re-run `--delta`. On `PASS`, change nothing and run `node .joycraft/runtime/wave-ctl.mjs finalize --slug <slug> --verdict PASS --receipt <RECEIPT> --summary "..." --message "..."`. It refuses changes after verify: verify again.

Subagent calls return at once: wait for each reply before the next step or turn end.
