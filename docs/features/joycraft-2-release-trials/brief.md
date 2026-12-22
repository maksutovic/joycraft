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
  },
  {
  "id": "routing",
  "status": "clarified",
  "answer": "hook-and-list",
  "question": "How should risky requests reach joycraft-entry while simple edits stay native?",
  "context": "2.0 relies on a line in AGENTS.md to send risky work (auth, payments, deploy, migrations, external APIs) to joycraft-entry. Standing text is the weakest mechanism every library we checked has measured: gstack's skill loaded in 39 of 60 runs with a CLAUDE.md section and 45–48 of 60 with a prompt hook, so it dropped the section. pstack routes every task through one router skill from a session-start hook. OpenSpec used an explicit 'fix directly / make a proposal' list. On rc10, Claude asked the user in chat instead of routing 15 times in 36.",
  "options": [
    {
      "value": "hook-and-list",
      "label": "Prompt hook plus an explicit list",
      "recommended": true,
      "description": "A prompt hook (Claude Code, Codex) matches risk words and adds one line: 'this touches deploy — run joycraft-entry before editing or asking'. The AGENTS.md block becomes a short 'do directly / route to entry' list for hosts without hooks.",
      "example": "'Change the worker deploy region' gets the hint line and goes to entry; 'rename this function' sees nothing.",
      "tradeoff": "About a day: the hook, rc11, rerun routing on every host, plus a skill-trigger eval. Pi, OpenCode and Copilot get only the list."
    },
    {
      "value": "list-only",
      "label": "Explicit list only",
      "description": "Rewrite the block as the 'do directly / route' list and name the failure: asking about a risky change in chat instead of using entry.",
      "example": "Same outcome where the model follows the list; no hook to install.",
      "tradeoff": "Still standing text, the mechanism the data rates lowest."
    },
    {
      "value": "router",
      "label": "Route everything (pstack style)",
      "description": "Every task enters joycraft-entry, which sends simple ones straight back to native work.",
      "example": "A typo fix costs one extra skill read before editing.",
      "tradeoff": "Undoes 2.0's main change; adds tokens to every request."
    }
  ],
  "recommendation": "It uses the mechanism with the best measured hit rate and keeps simple work untouched.",
  "affected": [
    "routing"
  ]
},
  {
  "id": "lean-review",
  "status": "clarified",
  "answer": "hold",
  "note": "Hold Lean for 2.1 (2026-12-21, after T-L2 on rc13 found a false PASS; replaces fix-experimental)",
  "question": "How does the Lean proof check ship?",
  "context": "The reviewer is already a separate agent that runs the proof itself; the implementer cannot certify its own work. But the implementer writes the Lean model and the bridge test that the reviewer runs, the same as with tests. The red team hid a bug in a model helper; the receipt looked honest. Nothing tells the reviewer to compare the Lean model with the real code, as it already does for test diffs.",
  "options": [
    {
      "value": "fix-experimental",
      "label": "Fix and ship experimental",
      "recommended": true,
      "description": "Add the three checker fixes, a reviewer step 'read the Lean model and bridge against the code, line by line', and the label 'experimental: catches honest mistakes, not a hostile model file'. Rerun the attacks.",
      "example": "The prototype fix refuses all 5 attack files; honest models still pass.",
      "tradeoff": "Attack coverage came from one model; two others refused to attack."
    },
    {
      "value": "hold",
      "label": "Hold Lean for 2.1",
      "description": "Remove proofs from 2.0.0 and bring them back with a value study.",
      "example": "2.0.0 ships without proofs.",
      "tradeoff": "About 15 files to remove and review."
    }
  ],
  "recommendation": "The gap is a missing review step, which is small and testable.",
  "affected": [
    "lean-review"
  ]
},
  {
  "id": "wiki-root",
  "status": "clarified",
  "answer": "in-2-0",
  "question": "When does Joycraft get a human-owned, read-only knowledge folder (David's Wiki/)?",
  "context": "David keeps curated docs in Wiki/ that agents may read but never edit, and wants Joycraft's own context kept apart from it. Today Joycraft treats paths.context as agent-writable and setup assumes docs/context/project.md. He asked for (a) project.md optional when AGENTS.md and a human-owned root exist, (b) a read-only root that the Context Map links and Joycraft never edits.",
  "options": [
    {
      "value": "in-2-1",
      "label": "Ship it in 2.1",
      "recommended": true,
      "description": "A `paths.readOnly` list in joycraft.yaml: mapped and read, never written by setup, cleanup or close. project.md becomes optional.",
      "example": "Wiki/ rows appear in the map; cleanup reports a stale Wiki page instead of editing it.",
      "tradeoff": "David keeps his workaround for a few weeks."
    },
    {
      "value": "in-2-0",
      "label": "Put it in 2.0",
      "description": "Build it now, before the release.",
      "example": "David upgrades once and drops his override.",
      "tradeoff": "Another rc and trial round; delays 2.0."
    }
  ],
  "recommendation": "It is additive, so it does not need the major release, and 2.0 is already large.",
  "affected": [
    "wiki-root"
  ]
},
  {
  "id": "folder-layout",
  "status": "clarified",
  "answer": "move-default",
  "question": "Should 2.0 move Joycraft's files into joycraft/ and .joycraft/ instead of docs/?",
  "context": "David suggests all Joycraft work go in two folders, leaving docs/ to the humans. Today the defaults are docs/features, docs/archive and docs/context, and joycraft.yaml paths can already point them anywhere. A default move is a breaking change, so it belongs in a major release or not at all.",
  "options": [
    {
      "value": "document",
      "label": "Keep defaults, document paths",
      "recommended": true,
      "description": "Keep docs/ as the default; show in setup and the README how to set paths to joycraft/features, joycraft/archive, joycraft/context.",
      "example": "David sets three lines in joycraft.yaml; nobody else moves files.",
      "tradeoff": "New projects still mix Joycraft and human docs by default."
    },
    {
      "value": "move-default",
      "label": "Move the default in 2.0",
      "description": "New installs use joycraft/; updates offer to move the folders.",
      "example": "A 1.x project gets a move plan at update time.",
      "tradeoff": "Every existing project's links and map rows change; another rc and trials."
    }
  ],
  "recommendation": "The paths already allow it; a forced move costs every user for one preference.",
  "affected": [
    "folder-layout"
  ]
},
  {
    "id": "prompt-hook",
    "status": "clarified",
    "answer": "opt-in",
    "question": "What should 2.0 do with the prompt hook?",
    "context": "You chose a hook and a written list. The hook adds one line when a prompt names a risky area such as auth, payments or a migration. The list in AGENTS.md says the same thing for every coding agent.\n\nWith the hook turned off, Claude on Opus 5.6 still sent 12 of 12 risky requests to joycraft-entry. We have no run without the hook on Codex.\n\nThe word matching brought new false alarms in the last two rounds. Three of the eight reviewers do not want it on by default.",
    "options": [
      {
        "value": "remove",
        "label": "Take it out",
        "recommended": true,
        "description": "The written list does the routing on every coding agent. Install and update stop editing your settings files.",
        "example": "\"Add Stripe refunds\" still opens joycraft-entry, because the list names payments.",
        "tradeoff": "A weaker or older model may miss the list more often. I would run Codex without the hook before the release to check."
      },
      {
        "value": "opt-in",
        "label": "Off unless the user asks",
        "description": "Keep the code, but install the hook only when someone turns it on.",
        "example": "\"Turn on Joycraft's prompt hook.\"",
        "tradeoff": "We keep all of the code and its tests for a feature few people will turn on."
      },
      {
        "value": "keep",
        "label": "Keep it on",
        "description": "Ship it as it is now, on Claude Code and Codex.",
        "example": "\"Deploy to production\" gets one extra line of context.",
        "tradeoff": "Every prompt starts a small Node process, and some everyday prompts still get a needless line."
      }
    ],
    "recommendation": "It adds nothing we can measure on Opus 5.6, and it edits shared settings files.",
    "affected": [
      "prompt-hook"
    ]
  },
  {
    "id": "security-findings",
    "status": "clarified",
    "answer": "ask",
    "note": "ask about security only, but actually this feels terrible why would the agent not fix this? This feels like a failure joycraft should be able to catch and prevent a user for getting into trouble",
    "question": "When a reviewer reports a security problem that was not fixed, should Joycraft ask you before it closes the feature?",
    "context": "Today an unattended queue can put off any finding that does not block the work. It prints a \"Not fixed\" line in the final message and closes. That line is then your only notice, for a security problem too.",
    "options": [
      {
        "value": "ask",
        "label": "Ask about security only",
        "recommended": true,
        "description": "The queue finishes all its specs. The close then waits for your answer on each unfixed security finding.",
        "example": "\"Any visitor can read another customer's orders. Fix now, or accept?\"",
        "tradeoff": "A feature with such a finding stays open until you answer."
      },
      {
        "value": "print",
        "label": "Print it and close",
        "description": "Keep the current behaviour for every finding.",
        "example": "\"Not fixed: any visitor can read another customer's orders.\"",
        "tradeoff": "A line in a long message is easy to miss."
      }
    ],
    "recommendation": "The queue still runs to the end while you are away, and only the last step waits.",
    "affected": [
      "security-findings"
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
## routing
## lean-review
## wiki-root
## folder-layout
## prompt-hook
## security-findings

## Scope and limits

Trial data stays in `.joycraft/local/trials-2.0/` (Git ignores it). No telemetry ships.
