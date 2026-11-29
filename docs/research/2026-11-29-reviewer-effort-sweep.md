# Reviewer effort sweep (2026-11-29)

Spec: `docs/features/2026-11-29-panel-followups/specs/06-effort-sweep.md`.
Why: Lance Martin (Anthropic, AI Engineer NYC, 2026-10-12): a strong model at
low effort is often as good and cheaper than at high effort; start low, raise
only when a measurement shows a gain. Joycraft's reviewer agent ships with no
effort, so it inherits the session's (high here).

## Rule, written before the first run

- Text: this branch's reviewer text (the four `REVIEWER_FILES`) at the commit
  that holds this file. Model `claude-opus-5-5`. Subjects: the maintainer's
  subjects folder (see `docs/context/institutional-knowledge.md`).
- Runs: `reviewer-bench.mjs --baseline HEAD --reps 3 --effort <level>` at
  `low`, `medium` and `high`. With the same text the bench runs one arm, 3
  runs of r6, controls and vacuous (20 vacuous reviews per run), and replay
  once. Each run's `results.json` is kept under `.joycraft/local/`.
- Comparison: medium is the reference. For low and for high, each judged group
  (r6 defects found, false control findings, vacuous found) is compared with
  medium by the bench's own rule: it holds when its mean is not worse than
  medium's mean by more than the tolerance (medium's spread, or the group's
  floor when the spread is below it).
- Pick: the lowest level whose every judged group holds against medium and
  whose total cost is lower than medium's. If low holds, pick low. If low fails
  and high is better than medium by more than the tolerance in some group, pick
  high. Otherwise keep medium.
- If the levels do not separate (low, medium and high all hold against each
  other with no gain), say so; the pick is then the cheapest level that holds.
- The reviewer agent file then states the picked effort; the record names the
  frontmatter key and how it was confirmed.

## Results

(filled in after the runs)
