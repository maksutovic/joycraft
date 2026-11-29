# Reviewer effort sweep (2026-11-29)

Spec: `docs/archive/2026-11-29-panel-followups/feature/specs/06-effort-sweep.md`.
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

Run 2026-11-28 21:51 to 2026-11-29 00:59, Claude Code 2.1.332, `claude-opus-5-5`,
reviewer text sha256 `8f7e003d867a`, 114 subject reviews per level. Each
level's `results.json` is under `.joycraft/local/effort-sweep/<level>/`.

| Group (judged unless noted) | low | medium | high |
|---|---|---|---|
| R6 defects found per run, of 8 | 4, 3, 2 (mean 3) | 5, 5, 5 (mean 5) | 5, 5, 5 (mean 5) |
| False blocking control findings per run | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 |
| Vacuous test found per run, of 20 | 0, 0, 0 (mean 0) | 2, 0, 0 (mean 0.67) | 6, 2, 3 (mean 3.67) |
| Replay caught, of 18 (reported, not judged) | 0 | 4 | 5 |
| Cost | $31.51 | $94.04 | $144.62 |
| Median time per review | 24 s | 103.5 s | 195.5 s |
| Wall time | 21 min | 63 min | 104 min |

Tolerance against medium (the bench's rule, `FLOOR` in `reviewer-bench.mjs`):
R6 spread 0, floor 1 defect per arm, so 1/3 on the mean; controls spread 0,
floor 1/3; vacuous spread 2, floor 3 per run, so 3.

- low: R6 is worse than medium by 2, more than 1/3. Low fails.
- high: R6 and controls are equal to medium. Vacuous is better by
  3.67 - 0.67 = 3.0, which is not more than the tolerance of 3. No group gains.

## Pick

Medium. Low does not hold, and high gains in no group by more than the
tolerance, at 1.5 times the cost and 1.9 times the time per review. High's
vacuous result is at the edge of the tolerance: a later sweep with more
vacuous runs could separate it.

The reviewer agent file now states `effort: medium`. The key is `effort` in
the agent's frontmatter, confirmed in Claude Code's subagent docs
(https://code.claude.com/docs/en/sub-agents, read 2026-11-29): it overrides the
session's effort; the Agent tool's own `effort` parameter and the
`CLAUDE_CODE_EFFORT_LEVEL` variable override it. Before, it set no effort
and inherited the session's (high in this repository), so the change lowers
the reviewer's cost in such sessions to the measured level.

The bench is not affected by the key: it gives the reviewer text to `claude -p`
with `--append-system-prompt` and sets `--effort` itself, so the frontmatter is
not read there and the sweep varied the effort the reviewer ran at.
