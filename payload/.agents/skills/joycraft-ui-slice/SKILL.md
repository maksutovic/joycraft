---
name: joycraft-ui-slice
description: Resolve a consequential interface choice with a small working preview, focused feedback, and an answer saved in the feature brief before affected implementation.
compatibility: The optional preview helper requires Node.js 22+ and the installed .joycraft runtime; visual acceptance needs rendering and inspection only for visual criteria.
---

Read the current brief and relevant project context. If the visual choice is
already settled, implement and inspect the authorized refinement without a new
interview. Otherwise show the unanswered consequential choice first in the
existing decision surface. Continue independent work meanwhile.

Reuse a current render or screenshot when it answers the choice. Ask for the
few visual details that change a pixel-level choice when no render answers
them. Otherwise build the smallest runnable slice in the project's stack, or a
self-contained HTML slice for cheap exploration, showing the consequential
state and, when interaction matters, a useful interaction. Put detail behind
disclosure. The slice is exploration, not production approval. Render and
inspect it early with the recorded review tool (`Review loop` in `AGENTS.md`)
or the host's permitted tools; record the route, state, viewport, interactions
and observed outcomes. If blocked, record UNVERIFIED and the reason; respect
denials without alternate access routes.

**Tournament.** When the person asks for one ("tournament: 4 contestants"), or
`council.mjs check --stage ui` says `run`, build several versions and show them
side by side with the council's ranking: follow
[council](../../../.joycraft/references/council.md).

The optional helper below needs the installed runtime; if it is missing, follow
[first-use setup](../../../.joycraft/references/setup.md). For a
self-contained HTML slice and a decision in the brief's JSON flow-array format,
it serves a preview shell that saves the answer to the brief:

```sh
node .agents/skills/joycraft-ui-slice/scripts/serve.mjs --brief joycraft/features/<slug>/brief.md --slice joycraft/features/<slug>/slice.html [--decision <id>]
```

`.joycraft/references/workflow.md#interactive-slices` gives the format and
limits. Make the slice's `choice` query parameter switch the real layout or
behavior compared. Keep an existing project format, with no second decision
store. For several decisions or a screenshot comparison, use the artifact view
in `.joycraft/references/artifacts.md`.

Ask only for the missing material choice. Verify the saved answer from the
brief and on reload, carry it into requirement anchors, and refresh only the
affected specs and evidence. To change a settled choice, reopen that decision,
name the affected specs and evidence, and invalidate affected commitment
first. Browser storage is never the authority.
