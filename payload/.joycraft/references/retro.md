# Retrospective evidence

Use `joycraft-retro` on a requested session worth learning from, including a
successful session with unexpected friction. It proposes environment improvements;
it does not run on every session end or change acceptance.

## Prepare native session evidence

When host context or a cleaned record is enough, read it directly. For a
native Claude or Codex JSONL transcript, run the local helper with the source
and a new private output folder:

```sh
node .joycraft/runtime/retro.mjs prepare --source /absolute/path/session.jsonl --out /absolute/path/new-retro-evidence
```

A line range selects one known episode; check coverage before you trust it:

```sh
node .joycraft/runtime/retro.mjs prepare --source /absolute/path/session.jsonl --out /absolute/path/new-retro-episode --from-line 120 --to-line 380
```

The helper reads the whole file into memory, even with a line range; for a
source too large for that, use an existing episode export and keep its source
references and selection limits.

Read `coverage.json` first, then `conversation.md` and `tools.jsonl`. The source
hash and line references lead back to the raw evidence. The conversation keeps
human and assistant text; tool calls and results stay in the compact ledger,
with partial previews. Reasoning and transport metadata are marked omitted;
unsupported or malformed content is reported as a gap. Read the raw lines
before you conclude that a short preview, missing result or incomplete
transcript proves a failure.

The helper reads only the given file and writes only the new output folder: no
discovery, provider call, classification or edit. Keep raw and prepared
records in a private folder outside tracked documentation. Redaction is a
precaution, not a guarantee: inspect material before sharing it. Read other
harness formats directly; never call them normalized. Keep linked worker
files and review reports as separate sources: one file may not hold every
worker or continuation.

## Judge a candidate

For each supported finding, keep its line reference, observation, owning
source, proposed destination and a concrete validation. Before changing a
skill, find out whether the source was absent, stale, ignored or wrong.

| Observed problem | Smallest useful destination |
|---|---|
| Repeated search for the same responsibility | A pointer in the existing scoped context home |
| Existing lint/test command was broken or unwired | Repair/connect that command |
| Repeated mechanically detectable mistake | A tested repository-native check |
| Reviewer missed a genuine judgment issue | Existing scoped review guidance |
| Tool output or retry behavior wasted work | The tool's output/implementation/configuration |
| Guidance appears ineffective or contradictory | A focused comparison or correction at its source |
| Required logs, fixtures or capability were unavailable | The project's bootstrap or evidence access |
| Intent changed without reaching a worker | Existing brief and source-delivery path |

These are possible remedies, not categories to fill. Missing CI alone is a
lead: look at the task's real feedback path. Add no test that mirrors the
implementation and no guard that rejects ordinary authorized work; test a
control on its motivating failure and on one allowed case. Newer human
authorization may supersede an older scoped instruction.

Show the user only the context each candidate needs; keep full evidence behind
references. A verified repair is a local fact, not proof for other tasks.
Session-end archival is unchanged.

## Attribution

Inspired by Matt Pocock's [retro](https://github.com/mattpocock/skills/blob/4588b32ecab9ecc9fc8cc6b6c5e7d675b6004b0d/skills/engineering/retro/SKILL.md)
and his [v1.3 walkthrough](https://www.youtube.com/watch?v=BsJGo1wFTvQ&t=579s).
Joycraft retains its own source-delivery, authority and evidence contracts.
