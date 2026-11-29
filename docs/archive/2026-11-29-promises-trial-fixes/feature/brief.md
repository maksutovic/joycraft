---
feature: promises-trial-fixes
decisions: [
 {
  "id": "setup-proposal",
  "status": "clarified",
  "answer": "narrow",
  "question": "What should setup propose as promises?",
  "context": "Trial A: 6 promises proposed on private-schools and agent-markets. All were grounded and every working one caught its planted break, but 5 of 6 repeat a check CI already runs, and 1 was proposed without being run and fails on a clean checkout. Only agent-markets' `pnpm check:literals` caught a break before the PR that the local test gate misses. The setup bullet today says: promises \"the project already keeps (a CI check, …)\".",
  "options": [
    {
      "value": "narrow",
      "label": "Only guarantees the local gate does not check, each run first",
      "recommended": true,
      "description": "Setup proposes a promise only when the project states or CI checks a guarantee that the recorded test gate does not cover. It runs each command on the current checkout before proposing it and drops any that fail or need local env files. With none, it proposes none.",
      "example": "agent-markets: `pnpm check:literals` (CI only) is proposed; the host-isolation tests (already in `pnpm test`) are not. private-schools: none from CI; maybe \"AGENTS.md stays under 32 KB\".",
      "tradeoff": "Many well-gated projects get no proposal at setup."
    },
    {
      "value": "no-setup",
      "label": "No setup proposals; feature close and on request only",
      "description": "Remove the setup bullet. Promises come from feature close (a level a feature reached) or when the person asks.",
      "example": "Setup says nothing about promises.",
      "tradeoff": "Projects with a real unchecked guarantee never hear about the page."
    },
    {
      "value": "keep",
      "label": "Keep the bullet as it is",
      "description": "Ship what the trial measured.",
      "example": "private-schools gets 3 rows that repeat CI.",
      "tradeoff": "Session end reruns checks CI already runs, and an unrun command can be proposed."
    }
  ],
  "recommendation": "It keeps the one kind of promise the trial showed is worth having and removes both failure modes it found (duplicates and unrun commands).",
  "affected": [
    "setup-proposal"
  ]
},
 {
  "id": "hold-order",
  "status": "clarified",
  "answer": "check-first",
  "question": "When a promise is broken at feature close, what does close.mjs do?",
  "context": "Trial B: close.mjs printed the right Hold line, and the agent asked instead of pushing. But close.mjs exits 0 when it holds, so a script reading the exit code would push. And it archives and commits the feature before it reports the hold, so if the owner picks \"fix it in one more spec\" the feature is already in docs/archive and nothing says how to continue.",
  "options": [
    {
      "value": "check-first",
      "label": "Check promises first; on a break, stop before archive and exit 3",
      "recommended": true,
      "description": "close.mjs runs the promises before the archive step. On a break it writes records and tidy as today, does not archive, prints the Hold line and exits 3. After the owner's answer, the agent adds a spec (fix) or edits the row, then runs close.mjs again; \"open the PR anyway\" reruns it with `--accept-promise <row>`.",
      "example": "Plain-prices breaks the price promise: close.mjs exits 3, docs/features/plain-prices stays where it is, the agent asks.",
      "tradeoff": "One more flag on close.mjs."
    },
    {
      "value": "exit-only",
      "label": "Keep the order; only exit 3 on a hold",
      "description": "Archive as today, then exit 3. The skill tells the agent how to continue an archived feature.",
      "example": "The fix spec is added to the archived queue.",
      "tradeoff": "Work continues inside docs/archive, which nothing else does today."
    }
  ],
  "recommendation": "A held feature is not finished, so it should not be archived; the exit code makes the hold real for scripts and unattended runners.",
  "affected": [
    "hold-order"
  ]
},
 {
  "id": "timing",
  "status": "clarified",
  "answer": "in-1-13",
  "question": "Ship these fixes in 1.13.0 or after?",
  "context": "The branch is unpushed and the PR is not open. The fixes are about 2 small specs.",
  "options": [
    {
      "value": "in-1-13",
      "label": "Fix now, in 1.13.0",
      "recommended": true,
      "description": "Add the specs to this branch, review, then open one PR.",
      "example": "",
      "tradeoff": "The PR waits for two more specs."
    },
    {
      "value": "after",
      "label": "Ship 1.13.0 now, fix in 1.13.1",
      "description": "Open the PR as it is; the fixes follow.",
      "example": "",
      "tradeoff": "1.13.0 ships a setup step the trial showed mostly adds noise, and an exit code scripts can miss."
    }
  ],
  "recommendation": "The trial found the problems before release; shipping them knowingly costs a release cycle and users' time.",
  "affected": [
    "setup-proposal",
    "hold-order"
  ]
}
]
---
# Feature intent

Fix what the promises trial found (docs/research/2026-11-29-promises-trial.md)
before or after 1.13.0. Owner request, 2026-11-29: "Yes, trial first".

## Context and authorization

- The trial ran on clones of private-schools and agent-markets and a temp project; no real repo was changed.
- Safe default with no question: the hold question also offers "change the promise to the new behaviour" next to fix / open anyway / remove (trial B gap 3).

## Goals

### setup-proposal

**Done when**
- Setup's promise step follows decision `setup-proposal`.

### hold-order

**Done when**
- A broken promise at feature close follows decision `hold-order`, and the question lists fix, change the promise, open anyway, remove.

## Scope and limits

- No change to how tidy runs promises outside feature close.
