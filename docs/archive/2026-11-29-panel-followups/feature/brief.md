---
feature: panel-followups
decisions: [
  {
  "id": "execution-profile",
  "status": "clarified",
  "question": "What happens to the Execution Profile block in this repository's AGENTS.md?",
  "answer": "delete",
  "context": "This repository's AGENTS.md has a block that says, per tool, which model and effort to use (claude: Opus 5.5 at effort high; codex: effort medium; pi: kimi-k3 at effort max). Joycraft 0.7 read this block and passed it to its agents. Joycraft 1.x has no code that reads or writes it. Agents still read it as text, so it can make an agent pick high or max effort. The entry skill, setup.md and the verify skill also tell agents to reuse model and effort choices that nothing records.",
  "why": "The talk's advice is to start a strong model at low effort and raise effort only when a measurement shows a gain. A block that says 'effort max' with no measurement behind it does the opposite. The effort sweep in this feature measures the reviewer at low, medium and high effort.",
  "options": [
    {
      "value": "delete",
      "label": "Delete the block and the dead pointers",
      "recommended": true,
      "description": "Remove the block from this repository's AGENTS.md and remove the 'reuse model, effort' sentences from the entry skill, setup.md and the verify skill. The effort sweep result goes into the reviewer agent file, where Claude Code reads it.",
      "example": "AGENTS.md has no Execution Profile section. The reviewer agent file says `effort: medium` (or the level the sweep picks).",
      "tradeoff": "Codex and Pi get no effort advice from Joycraft. They use the effort that you set in the tool."
    },
    {
      "value": "keep-as-note",
      "label": "Keep it as a plain note",
      "description": "Keep the block, but write it as your own preference, not as a Joycraft setting, and remove the 'effort max' line that no measurement supports. Remove the dead pointers in the skills.",
      "example": "'## Model notes (Max's preference, not read by Joycraft): claude Opus 5.5; codex 5.6 terra; pi kimi-k3.'",
      "tradeoff": "Agents still read it every session. A note that looks like a setting can still steer them."
    },
    {
      "value": "make-real",
      "label": "Make Joycraft read it",
      "description": "Build code that reads the block and passes model and effort to each dispatched agent on every tool.",
      "example": "dispatch-start prints `effort: medium` for a reviewer and the host starts the agent at that effort.",
      "tradeoff": "A new feature across six tools with no measurement yet. Larger than the rest of this work together."
    }
  ],
  "recommendation": "Delete. Nothing reads the block, and the sweep puts a measured effort where Claude Code actually reads it.",
  "affected": [
    "dead-pointers"
  ]
},
  {
  "id": "baseline-arm",
  "status": "clarified",
  "question": "How should the reviewer benchmark decide whether a change to the reviewer text is better?",
  "answer": "default",
  "context": "When someone changes the reviewer agent, the verify skill or testing-review.md, the rules say to re-run the reviewer benchmark (about $30). Today it compares one run against fixed pass marks. The panel found that the unchanged text passes all marks only about half the time, so a PASS or a FAIL is mostly luck. The pass marks were also lowered twice after results were seen.",
  "why": "The talk's method: run the old text and the new text on the same cases on the same day, repeat each run to see the noise, and keep a change only when it beats that noise. That is the only way to know a wording change helped.",
  "options": [
    {
      "value": "default",
      "label": "Always compare with main",
      "recommended": true,
      "description": "Every benchmark run also runs main's reviewer text, three times each, and keeps a change only when it is not worse than main by more than main's own run-to-run spread. The fixed pass marks go away.",
      "example": "'r6: candidate 6/8, 5/8, 6/8; main 5/8, 4/8, 6/8 (spread 2). Keep: candidate is inside main's range.'",
      "tradeoff": "About six times the cost of one run, so about $180 for each reviewer-text change."
    },
    {
      "value": "opt-in",
      "label": "Compare only when asked",
      "description": "Add the comparison as a flag. The default stays one run against fixed pass marks.",
      "example": "`reviewer-bench.mjs --baseline origin/main --reps 3` when you want a real answer.",
      "tradeoff": "The default result stays mostly luck, and someone must remember the flag."
    },
    {
      "value": "hygiene-only",
      "label": "Only fix the records",
      "description": "Do not add the comparison. Fix the false comment, and record the model, the scorer prompt hash and the number of attempts.",
      "example": "reviewer-bench.json gains `model`, `scorerSha256` and `attempts`.",
      "tradeoff": "No cost, but a benchmark result still cannot tell good text from bad."
    }
  ],
  "recommendation": "Always compare with main. You asked to get it right whatever it costs, and reviewer-text changes are rare.",
  "affected": [
    "bench"
  ]
}
]
---
# Feature intent

Max, 2026-11-28, after 1.11.0 merged: "yes lets do all followup items thankyou"

The follow-up items are the open items of the Lance Martin talk panel report
(https://claude.ai/artifact/Gf5eY5F4qXKzLFTrw22pVv): the ask rule, the
small-job Look scope, the dead model and effort pointers, the reviewer
benchmark, and a reviewer effort sweep.

## Context and authorization

Confirmed restatement (2026-11-28), with Max's corrections in his words:

- Goals: clear every open item of the panel report in one feature and one
  release (1.12.0): (1) the ask rule, (2) the small-job Look scope, (3) the dead
  model and effort pointers and the Execution Profile block, (4) benchmark
  hygiene and a baseline comparison, (5) a reviewer effort sweep that sets the
  reviewer's effort to the lowest level that keeps quality.
- Constraints: each rule change is test-pinned and an update rewrites the
  managed block in user projects; the every-spec word cap is full
  (12,192 of 12,192) and the entry skill is at 1,239 of 1,240.
- Subjects folder: "it should be documented in the context map?" It was not.
  It is `/Users/compiler/Developer/ride-trial/loop/checks` (found in an earlier
  session's transcript); this feature documents it.
- Execution Profile block and baseline comparison: "you'll need to explain this
  in an artifact for me to make a judgement" (decisions below).
- Budget: "no budget cap required, rather just get it right with whatever
  budget you need".

## Goals

### ask-rule

Done when:
- The always-loaded managed line says: a choice between options goes through
  the decision artifact; one quick yes/no or an open question with no options
  stays in chat. It no longer says "anything only". `test:` a text test of
  `payload/.joycraft/runtime/wiring.mjs`.
- No reference keeps a second, different copy of the exception. `test:` same.

### look-scope

Done when:
- The small-job Look and the "answers leave no gap" lines apply when the result
  shows a person an answer or a screen; a small job that changes no output a
  person reads (a refactor, a CLI flag with no output change) skips them, and
  `close.mjs` accepts `Look: not needed: <why>` for it. `test:` text test plus
  `tests/runtime-close.test.ts`.
- The managed Work line stays inside its word cap. `test:` the existing cap test.

### dead-pointers

Requirement follows decision `execution-profile`.

Done when:
- No skill or reference tells an agent to reuse model or effort choices that
  nothing records. `test:` a text test over `payload/`.
- This repository's AGENTS.md matches the answer to `execution-profile`.
  `seen:` the file.

### bench

Requirement follows decision `baseline-arm`.

Done when:
- `reviewer-bench.mjs` no longer says the pass bar was "written before any run".
  `test: tests/trial-reviewer-bench.test.ts`
- `reviewer-bench.json` records the model, the scorer prompt hash and the number
  of attempts. `test:` same.
- The benchmark decides as `baseline-arm` says. `test:` same, with the model
  calls stubbed.
- The subjects folder path is in this repository's context pages, and AGENTS.md
  says where to find it. `test:` a text test.

### effort-sweep

Done when:
- The reviewer benchmark ran at effort low, medium and high, three times each,
  on the same subjects and the same reviewer text, and the results with costs
  are recorded in `docs/research/`. `seen:` the record.
- The reviewer agent file states the effort the sweep supports, or the record
  says the levels did not separate and the file is unchanged. `test:` a text
  test.

### release

Done when:
- `package.json` version, `joycraft.release`, summary, `releaseVersion` and the
  `CHANGELOG.md` heading say 1.12.0. `test:` the existing release tests.

## Agent work and pending choices

The ask rule, the Look scope, the benchmark hygiene and the subjects path can
start now. `execution-profile` blocks the dead-pointers spec. `baseline-arm`
blocks the benchmark-decision spec, and the effort sweep runs after it so that
it uses the new comparison.

## Scope and limits

- The effort sweep measures the reviewer on Claude Code only; the implementer
  has no benchmark and stays unchanged.
- No new runtime dependency.
