---
feature: council-and-tournaments
decisions: [
  {
  "id": "council-release",
  "status": "clarified",
  "answer": "2-0",
  "question": "Does the council and tournament feature ship in 2.0 or right after it?",
  "context": "rc11 already carries the routing hook, the Lean fixes, the joycraft/ layout, the read-only Wiki root and the plugin interface. A council is a new feature: it runs other model CLIs, so it needs its own isolation and trials (our own trial runs leaked a database token once through an unjailed CLI).",
  "options": [
    {
      "value": "2-1",
      "label": "2.1, right after 2.0",
      "recommended": true,
      "description": "Build and trial it on its own branch while the panel reviews rc11; ship as 2.1.",
      "example": "2.0 ships when the panel agrees; 2.1 follows with the council.",
      "tradeoff": "Users wait for it a little longer."
    },
    {
      "value": "2-0",
      "label": "Put it in 2.0",
      "description": "Add it to rc12 and trial it with the rest.",
      "example": "One release with everything.",
      "tradeoff": "2.0 moves out by days; the panel reviews a larger change."
    }
  ],
  "recommendation": "It is additive, needs its own security trials, and should not hold the 2.0 fixes.",
  "affected": [
    "council-release"
  ]
},
  {
  "id": "council-stages",
  "status": "clarified",
  "answer": "all-three",
  "question": "Where can a council run?",
  "context": "David reviews specs with a council of four models BEFORE implementation, because his architecture runs against what models learned in training. You run adversarial panels on decisions and releases, and UI tournaments. Today Joycraft has one independent reviewer after implementation, and a reviewer model setting only for Antigravity waves.",
  "options": [
    {
      "value": "all-three",
      "label": "Three stages, each switchable",
      "recommended": true,
      "description": "Spec review before implementation, code review after it, and UI tournaments. Each stage is off, high-risk only, or always.",
      "example": "`council: { spec: always, code: high-risk, ui: off }` in joycraft.yaml.",
      "tradeoff": "More settings to explain at setup."
    },
    {
      "value": "spec-code",
      "label": "Spec and code review only",
      "description": "Leave UI tournaments for later.",
      "example": "`council: { spec: always, code: high-risk }`.",
      "tradeoff": "Your UI tournament waits."
    },
    {
      "value": "spec-only",
      "label": "Spec review only",
      "description": "The council advises before code is written; the existing reviewer stays as is.",
      "example": "Four models check the spec against the project's design rules.",
      "tradeoff": "No extra check on risky code."
    }
  ],
  "recommendation": "It covers David's advisory pod, your panels and your tournaments with one setting.",
  "affected": [
    "council-stages"
  ],
  "note": "and make it easy to evoke from the user as they desire, i do this by hand all the time now would be nice to have it set in the context map so i can use alot less tokens to evoke it when i want it -- most cases most of the time it's uncessary, but when doing greenfield new features, especially UI, the touranments are super helpful, user should be able to set a default contestants and bracket type, but then can easily change that as they see fit in the prompt -- would be great to tune the adverserial panels for review as a default (our current flash strategy) and when there are say 3 failures in ther eview loop to auto evoke the panel etc... but just make this super dynamic and tuneable to the user"
},
  {
  "id": "council-members",
  "status": "clarified",
  "answer": "pick-at-setup",
  "question": "Who sits on a council?",
  "context": "A cross-model council (Claude, Codex, Gemini/Antigravity, Grok via OpenCode or Orca) gives the most independent views. Each outside CLI must run isolated: a scratch home folder and no connectors, as our trial harness does now.",
  "options": [
    {
      "value": "pick-at-setup",
      "label": "Pick from installed CLIs at setup",
      "recommended": true,
      "description": "Setup finds the model CLIs on this machine and the user picks members and a size. Each runs read-only and isolated.",
      "example": "Setup finds claude, codex and agy; the user picks all three, size 3.",
      "tradeoff": "The isolation code must work on every OS; Windows needs its own path."
    },
    {
      "value": "same-host",
      "label": "Subagents of the current host only",
      "description": "Council members are subagents with different models inside one host.",
      "example": "In Claude Code: Opus, Fable and Sonnet reviewers.",
      "tradeoff": "Less independent: one vendor's models share training data."
    }
  ],
  "recommendation": "Independence across vendors is the point of a council, and the trial harness already shows how to isolate them.",
  "affected": [
    "council-members"
  ],
  "note": "let this be tuneable by the user and defaults they like, for me personally i use gemini, openai, and claude for my council"
},
  {
  "id": "tournament-judge",
  "status": "clarified",
  "answer": "panel-then-user",
  "question": "In a UI tournament, who picks the winner?",
  "context": "A tournament builds several versions of one interface (for example 3, each by a different model) as UI slices, and shows them side by side on one page.",
  "options": [
    {
      "value": "panel-then-user",
      "label": "Council ranks, user decides",
      "recommended": true,
      "description": "The council scores each version against the brief; the page shows the ranking and the user picks.",
      "example": "The page shows A, B, C with scores and reasons; the user picks B.",
      "tradeoff": "One more council round per tournament."
    },
    {
      "value": "user",
      "label": "User picks alone",
      "description": "Show the versions; no scoring.",
      "example": "Three renders side by side, pick one.",
      "tradeoff": "No second opinion on accessibility or fit to the brief."
    },
    {
      "value": "panel",
      "label": "Council decides",
      "description": "The highest score wins without a stop, for unattended runs.",
      "example": "A queue builds 3 versions and continues with the winner.",
      "tradeoff": "The user sees the choice only after it is built."
    }
  ],
  "recommendation": "It keeps the human decision and adds the council's reasons.",
  "affected": [
    "tournament-judge"
  ],
  "note": "but also this should be tuneable, i often let the council pick a winner and then i'll pick based on what iseee as the finalist but. usually it is the winner anyway but good to have that option"
}
]
---
# Feature intent

Request, 2026-12-21 (Max): "i really do want to put my adverserial panels/UI tournament feature as a tuneable thing in setup"

Related feedback (David, 2026-12-21): he reviews specs with an advisory council of four models (Neon, Fable, Astra, Grok) before implementation, because his architecture runs against what models learned in training ("a constant anti-priors battle"). He separates a read-only review pod from a parallel implementation pod. Joycraft's single fast reviewer did not fit, so he rewrote skills to work around it.

## Context and authorization

Today Joycraft has one independent reviewer after implementation. `review.model` in joycraft.yaml applies only to Antigravity waves. Outside model CLIs must run isolated (scratch home folder, no connectors): see the trial harness and the 2026-12 security incidents.

## Goals

- A council setting in joycraft.yaml, offered at setup, off by default.
- Spec review, code review and UI tournaments as council stages.

## council-release
## council-stages
## council-members
## tournament-judge

## Scope and limits

No telemetry. Outside CLIs never get the user's connectors or credentials beyond their own sign-in.
