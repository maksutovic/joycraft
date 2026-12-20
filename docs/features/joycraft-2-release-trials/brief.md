---
feature: joycraft-2-release-trials
decisions: [
  {
  "id": "update-notices",
  "status": "clarified",
  "answer": "block-line",
  "question": "How do 2.0 projects hear about 2.0.1 and later releases?",
  "context": "2.0 removed the update check from the start of each session. Only the joycraft-entry skill runs it now, and the new default tells agents to skip that skill for everyday work. So most sessions will not see 2.0.1. This is the release most likely to need a quick fix. A fix added later reaches users through the same weak channel.",
  "options": [
    {
      "value": "daily-in-workflow",
      "label": "Daily check in the workflow",
      "recommended": true,
      "description": "Run the cached daily check also from joycraft-implement, session end and close.mjs.",
      "example": "A user who runs a queue or closes a recorded job sees 2.0.1 within a day.",
      "tradeoff": "Native-only sessions still see nothing."
    },
    {
      "value": "block-line",
      "label": "One line in the block",
      "description": "Put a short session-start check back in the managed block.",
      "example": "Every session sees 2.0.1 within a day, as in 1.x.",
      "tradeoff": "Adds a startup command to every session, which 2.0 set out to remove."
    },
    {
      "value": "accept",
      "label": "Accept and record it",
      "description": "Keep 2.0 as it is and record the trade-off in the decision log.",
      "example": "Users learn of 2.0.1 only when they start a feature.",
      "tradeoff": "A 2.0.0 defect stays in the field longest."
    }
  ],
  "recommendation": "It keeps the native path clean and reaches everyone who uses the workflow, at almost no cost.",
  "affected": [
    "update-notices"
  ],
  "note": "that was a mistake, we should have the same check as we have been doing for 1.x.x"
},
  {
  "id": "lean-scope",
  "status": "clarified",
  "answer": "experimental",
  "question": "Does the Lean proof check ship in 2.0.0?",
  "context": "The panel showed that a model file could make the check certify a false statement. That is fixed now: such files are refused, and the feature is labeled experimental and planned only on request. The trials measured no benefit from Lean (n=1, about 3 times the tokens). T-L2 is a red-team trial of the fixed check.",
  "options": [
    {
      "value": "experimental",
      "label": "Ship it experimental",
      "recommended": true,
      "description": "Keep the fixed check, labeled experimental and opt-in, only if T-L2 finds no false PASS.",
      "example": "A user who asks for a proof and has Lean gets one; nobody else sees it.",
      "tradeoff": "New code ships without a measured benefit."
    },
    {
      "value": "hold",
      "label": "Hold it for 2.1",
      "description": "Remove proof.mjs and its guidance from 2.0.0 and bring it back with a value study.",
      "example": "2.0.0 ships the native default and the evidence fixes only.",
      "tradeoff": "Removing it touches 15 files and needs its own review round."
    }
  ],
  "recommendation": "The risk is now contained and opt-in; T-L2 decides, and a failed T-L2 switches to hold.",
  "affected": [
    "lean-scope"
  ]
},
  {
  "id": "block-write",
  "status": "clarified",
  "answer": "rewrite",
  "question": "Does update rewrite the Joycraft block in AGENTS.md, or only propose it?",
  "context": "The author's own trial report recommended proposing the new block and letting the owner choose. The PR rewrites it after a backup. The fix now makes an unattended major update stop and show its plan, so the user agrees before the rewrite happens.",
  "options": [
    {
      "value": "rewrite",
      "label": "Rewrite after consent",
      "recommended": true,
      "description": "Keep the rewrite with a backup, behind the major-update stop.",
      "example": "The user says yes once; the block, and only the block, changes.",
      "tradeoff": "A rare misplaced block could change an example; it is backed up."
    },
    {
      "value": "propose",
      "label": "Only propose",
      "description": "Update prints the new block; the agent shows it and edits only on the owner's yes.",
      "example": "Every project needs an agent step to finish the upgrade.",
      "tradeoff": "Projects that skip that step stay on the 1.x block."
    }
  ],
  "recommendation": "Consent now happens before the rewrite, and proposing leaves many projects half upgraded.",
  "affected": [
    "block-write"
  ]
},
  {
  "id": "rc-channel",
  "status": "clarified",
  "answer": "latest",
  "question": "Does 2.0 go to npm next as a release candidate before latest?",
  "context": "publish.yml always publishes to latest, so a merge goes to every user at once. About 900 downloads a week. A release candidate on next would let you upgrade your own 13 projects first. It changes the release process, which needs your explicit approval.",
  "options": [
    {
      "value": "latest",
      "label": "Straight to latest",
      "recommended": true,
      "description": "Merge when the panel agrees; trials run on a local frozen tarball first.",
      "example": "2.0.0 reaches all users at merge.",
      "tradeoff": "No field soak before everyone gets it."
    },
    {
      "value": "next",
      "label": "RC on next first",
      "description": "Add a path to publish 2.0.0-rc.1 under next, soak it for a few days, then promote.",
      "example": "The owner runs rc.1 in local projects for 3 days, then promotes it.",
      "tradeoff": "A second release path to build and keep."
    }
  ],
  "recommendation": "The frozen tarball and the local installs give most of the soak value without a second release path.",
  "affected": [
    "rc-channel"
  ]
},
  {
  "id": "trial-repos",
  "status": "clarified",
  "answer": "plus-clients",
  "question": "Which repositories may agent trials use?",
  "context": "Agent trials run coding agents in disposable copies, with commits kept local. The plan uses the owner's own repositories and open source. The CLI-only upgrade drill uses local copies of every wired install, and no model sees them.",
  "options": [
    {
      "value": "own",
      "label": "Own and open source only",
      "recommended": true,
      "description": "The owner's personal repositories, the local trial projects and open source.",
      "example": "Personal Node and Swift projects plus public open-source repositories.",
      "tradeoff": "No large production-scale repository in the agent trials."
    },
    {
      "value": "plus-org",
      "label": "Also organization repositories",
      "description": "Add one large organization repository for a scale check.",
      "example": "One routing cell runs on a repository with about 28,000 files.",
      "tradeoff": "An organization repository goes into model context."
    },
    {
      "value": "plus-clients",
      "label": "Also client repositories",
      "description": "Add client and organization repositories.",
      "example": "Two client repositories join the routing cells.",
      "tradeoff": "Client code goes into model context."
    }
  ],
  "recommendation": "Own repositories cover the questions; client code adds risk and little signal.",
  "affected": [
    "trial-repos"
  ]
},
  {
  "id": "budget",
  "status": "clarified",
  "answer": "extended",
  "question": "How large is the trial program?",
  "context": "The plan has a minimum ship set and an extended set. Estimates scale from the earlier trials.",
  "options": [
    {
      "value": "minimum",
      "label": "Minimum ship set",
      "recommended": true,
      "description": "All blocking trials and mechanical checks: T-R1, T-U1, T-E1, T-L2, T-L3, T-C2, plus the cost probes.",
      "example": "About 380 agent runs, 45 to 60 million tokens, about 1 day of runs.",
      "tradeoff": "Secondary hosts get one run each; the README says so."
    },
    {
      "value": "extended",
      "label": "Extended set",
      "description": "Add the quality check against 1.14.3 and full routing cells on all 7 hosts.",
      "example": "About 700 runs, 100 million tokens, 2 days.",
      "tradeoff": "Doubles cost and delays the release about a day."
    },
    {
      "value": "lean-only",
      "label": "Mechanical and safety only",
      "description": "Mechanical checks, T-U1, T-L2 and T-C2; no routing or queue runs.",
      "example": "About 120 runs, half a day.",
      "tradeoff": "The release text makes no routing claim."
    }
  ],
  "recommendation": "It answers every blocking question and ships within 2 to 3 days.",
  "affected": [
    "budget"
  ]
}
]
---
# Feature intent

Request, 2026-12-20: "fix the blockers on the branch -- it seems that the panel belives we probalby should run more experiments and gather more data, can you setup a series of more experiments, trials, data gathering? what other questions do we need to answer that could be answered with trial? Lets be exhaustive, i want to submit 2.0 for release asap but i want to do it only until the panel agrees it is ready"

## Context and authorization

The cross-model panel verdict and the trial plan are in `.joycraft/local/panel-2.0/` (VERDICT.md, TRIALS-PLAN.md). The blocker fixes are on `feature/joycraft-2` (f7201228). The owner allowed codex and agy to run with skip-permissions flags.

## Goals

- Answer every release-blocking question in TRIALS-PLAN.md against one frozen release-candidate tarball.
- Re-run the 8-member panel until it agrees 2.0 is ready.

## update-notices
## lean-scope
## block-write
## rc-channel
## trial-repos
## budget

## Scope and limits

Trial data stays in `.joycraft/local/trials-2.0/` (Git ignores it). No telemetry ships.
