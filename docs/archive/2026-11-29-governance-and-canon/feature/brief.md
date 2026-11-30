---
feature: 2026-11-29-governance-and-canon
decisions: [
  {
  "id": "governing-version",
  "status": "clarified",
  "question": "Which Joycraft version governs work in this repository?",
  "answer": "published",
  "context": "Today the rule in AGENTS.md says: before a queue, run `pnpm build && node dist/cli.js update . --yes`, so reviews use the branch's rules (decision log, 2026-11-27). A queue then edits payload/ while the installed .joycraft/ copy holds the rules from the queue's start, and AGENTS.md's managed block changes with each update. Spec 3 of a queue is reviewed under rules that specs 1 and 2 partly changed. A field user saw the same problem in his own tool and now tests new versions only in a separate project.",
  "options": [
    {
      "value": "published",
      "label": "Last published release",
      "recommended": true,
      "description": "This repository runs the newest npm release. Update it right after each release ships, never to the branch build. The branch is tested in a separate fixture project.",
      "example": "While 1.14.0 is built, every review here uses the 1.13.1 rules. After 1.14.0 publishes, `npx joycraft@latest update . --yes` moves the repo to 1.14.0.",
      "tradeoff": "A rule change is first used for real here only after its release. The fixture catches problems before that."
    },
    {
      "value": "branch",
      "label": "Branch build (today)",
      "description": "Keep the 2026-11-27 rule: install the branch build before each queue.",
      "example": "A queue that changes the reviewer prompt is reviewed partly by the old prompt and partly by the new one.",
      "tradeoff": "Mixed rules during a queue; hard to tell a rule bug from a mixing artifact."
    }
  ],
  "recommendation": "One version of the rules per run makes review results mean something. The 2026-11-27 goal (the maintainer always runs the latest) stays true: we update right after every release.",
  "affected": [
    "stable-governance"
  ]
},
  {
  "id": "npx-link",
  "status": "clarified",
  "question": "What happens to the `joycraft: link:` dev dependency added in 1.13.1?",
  "answer": "remove-add-script",
  "context": "1.13.1 (PR #134) added `\"joycraft\": \"link:\"` to devDependencies, so `npx joycraft` inside this repository runs the branch build, not the published one. With the published-release rule, that makes the update command install the wrong version.",
  "options": [
    {
      "value": "remove-add-script",
      "label": "Remove it, add a named script",
      "recommended": true,
      "description": "Delete the link. Add `pnpm jc` (runs `node dist/cli.js`) for the times you want the branch build on purpose.",
      "example": "`npx joycraft update . --yes` installs the npm release; `pnpm jc init /tmp/x --yes` tries the branch build.",
      "tradeoff": "One more script name to know."
    },
    {
      "value": "keep",
      "label": "Keep it",
      "description": "`npx joycraft` keeps running the branch build here. The update rule names `npx joycraft@latest` explicitly.",
      "example": "`npx joycraft@latest update . --yes` for updates, `npx joycraft` for the branch.",
      "tradeoff": "Easy to type the wrong one and install the branch build by accident."
    }
  ],
  "recommendation": "The safe command should be the easy one to type.",
  "affected": [
    "stable-governance"
  ]
},
  {
  "id": "fixture-test",
  "status": "clarified",
  "question": "How is the branch build tested before release?",
  "answer": "script",
  "context": "With the published-release rule, the branch build must be used for real somewhere else before it ships. CI already runs tarball gates and an upgrade from the published release, but nothing runs a real agent session on the branch build.",
  "options": [
    {
      "value": "script",
      "label": "Scripted fixture project",
      "recommended": true,
      "description": "A repo script packs the branch, installs it into a fresh temp project (and upgrades a copy of a project on the last release), then prints the steps for one small job and one short feature queue to run there.",
      "example": "`node scripts/trial/fixture.mjs` → `/tmp/joycraft-fixture-1.14.0/` ready, with a checklist.",
      "tradeoff": "A person or agent still has to run the session in the fixture; the script only sets it up."
    },
    {
      "value": "field-repo",
      "label": "A field repository",
      "description": "Update one real project (for example private-schools) to the branch build before each release and work there.",
      "example": "Before 1.14.0, install the branch build in private-schools and run its next feature.",
      "tradeoff": "A real project carries the mixed-rules problem instead; its users get unreleased rules."
    }
  ],
  "recommendation": "A throwaway fixture has stable state and protects real projects.",
  "affected": [
    "fixture-test"
  ]
},
  {
  "id": "canon-timing",
  "status": "clarified",
  "question": "When do we spec the wiki and canonical-docs changes?",
  "answer": "after-report",
  "context": "Joycraft already has part of what the field user asked for: `paths.*` can move its folders out of docs/, `## A wiki the user keeps` in settings.md offers a map row and an `afterArchive` wiki sync, and `checks:` can run docaudit at session end. We do not know if he tried them. Candidate changes: setup asks about an existing wiki; working material moves out of docs/ by default; close adds anti-entropy rules (edit a page before creating one; a new canonical page needs a removal or a map row).",
  "options": [
    {
      "value": "after-report",
      "label": "After his field report",
      "recommended": true,
      "description": "Send the field report request now. Spec the wiki changes when the report shows what failed.",
      "example": "The report says he did not know about paths.*; the fix is setup asking about a wiki, not a folder migration.",
      "tradeoff": "The wiki work waits days."
    },
    {
      "value": "now",
      "label": "Spec now",
      "description": "Spec all three candidate changes now from what we know.",
      "example": "A spec moves docs/features to .joycraft/work by default for new installs.",
      "tradeoff": "We may build a migration nobody needs."
    }
  ],
  "recommendation": "Most of the ask may already exist; the report tells us which gap is real.",
  "affected": [
    "canonical-docs"
  ]
},
  {
  "id": "update-mid-queue",
  "status": "clarified",
  "question": "Should `update` warn when a feature queue is in progress in a user's project?",
  "answer": "warn",
  "context": "The same mixing can happen in user projects: someone updates Joycraft while a queue is half done, and later specs follow different rules from earlier ones. We have no report of this yet.",
  "options": [
    {
      "value": "warn",
      "label": "Warn and offer to wait",
      "recommended": true,
      "description": "When a queue has specs not done, update says so in one line and asks: update now, or after the queue.",
      "example": "\"2 specs in 2026-12-01-search are not done. Update now (they will follow 1.14 rules) or after the queue?\"",
      "tradeoff": "One more question on update."
    },
    {
      "value": "nothing",
      "label": "No change",
      "description": "Update runs as today.",
      "example": "Update mid-queue applies the new rules to the remaining specs silently.",
      "tradeoff": "Silent mixed rules in user projects."
    }
  ],
  "recommendation": "One plain question fixes it without guard machinery.",
  "affected": [
    "update-mid-queue"
  ]
}
]
---
# Feature intent

Max, 2026-11-29, after a field user's feedback: "can you make a detailed request
for a field report to his agent so we can get the actual data you need, just as
markdown he can pass his agent, then let's spec out the recommendations you have".

The recommendations come from two field findings:

1. **Governance mixing.** A tool that governs its own development applies version X
   rules to X+1 changes. The field user saw it in his own doc-governance tool and now
   tests new versions only in a separate project with stable state. This repository
   does the same thing on purpose (rule from 2026-11-27, and 1.13.1's `joycraft: link:`).
2. **Canonical vs working docs.** His wiki is human-focused, canonical only, with
   anti-entropy rules (edit before create; no new content without removing stale
   content; drift anchors). Joycraft's `docs/` mixes working material and canonical
   pages, so he keeps the wiki at the project root.

## Context and authorization

- The field report request is written (private, gitignored):
  `docs/max-discussion-transcripts/2026-11-29-field-report-request-david.md`.
- Superseded if `governing-version` = published: decision log row 2026-11-27 and the
  last Rules line in AGENTS.md. The 2026-11-27 goal stays: the maintainer runs the
  latest release.
- Existing seams: `paths.*`, `hooks.afterArchive`, `checks:` (1.1.0 and 1.9.0) and
  `.joycraft/references/settings.md#a-wiki-the-user-keeps`.
- Assumed: payload text in `payload/` that agents edit is product, not instructions
  for the agent working here. AGENTS.md should say so.

## Goals

### stable-governance

Done when:
- `package.json` has no self-link (`npx-link` = remove-add-script; `pnpm jc` runs
  the branch build), and updates here use `npx joycraft@latest`. A bare
  `npx joycraft` in this repo still runs the branch build: npm resolves the
  project's own package name to the project (found in review-1; the decision's
  example assumed otherwise). test: `tests/repo-governance.test.ts`.
- AGENTS.md Rules say: run the published release here, update right after each
  release, never install the branch build here, and `payload/` is the product being
  edited, not instructions. seen: AGENTS.md diff.
- The decision log has a new row that supersedes 2026-11-27 with the reason.
  seen: decision-log.md diff.

### fixture-test

Done when:
- One command sets up a fixture project from the branch build (fresh init, and an
  upgrade of a project on the last release) and prints the session checklist.
  test: `tests/<fixture>.test.ts` runs it on a temp dir with the network stubbed.
- `docs/guides/releasing.md` names the fixture step before a release PR.
  seen: releasing.md diff.

### update-mid-queue

Done when (only if `update-mid-queue` = warn):
- Update in a project with a queue spec not done prints one line naming the feature
  and the count, and asks update now or later. test: update test with a fixture queue.
- Update with no open queue prints nothing new. test: same file.

### canonical-docs

Waits on `canon-timing` and the field report. No specs until then.

## Agent work and pending choices

- Field report request: done.
- Specs 01–03 cover `stable-governance` (governing-version = published, npx-link =
  remove-add-script), `fixture-test` (fixture-test = script) and `update-mid-queue`
  (update-mid-queue = warn).
- `canonical-docs` waits for the field report (canon-timing = after-report).

## Scope and limits

- No change to CI's tarball or upgrade gates.
- No change to how users install Joycraft, except the optional update warning.
- The private-schools and agent-markets projects are not touched.
