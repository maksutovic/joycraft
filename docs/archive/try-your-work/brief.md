# Hand work over so the user can try it

The user's words, 2026-12-27, after a project's build was handed over for hand testing and
two councils had reviewed the ideas: "Build all five".

The five, as the user approved them:

1. The four handover rules, the note that the old version is still in the main folder,
   and the user's real examples in the brief. When the agent hands over something to try, it:
   starts it the user's way, and says so when their usual way opens the old version; tries
   the user's own past examples before rare cases; says what it cannot do yet; asks before a
   fix changes the approach. It just fixes ordinary bugs.
2. The agent states what it thinks each goal is for: its guess, no extra question.
3. Specs name missing devices and data.
4. Tournaments hide the council's ranking until the user has picked.
5. The prompt reminder goes, with clean updates for projects that have it.

Assumed: a settings file that held only the reminder stays as an empty object.
Assumed: no beta wrote the reminder through a linked settings file, so linked files are not looked at.
Assumed: the note prints only at a close; earlier, the handover rule in `AGENTS.md` covers it.

## Done when

**Handover**

- The block in `AGENTS.md` tells the agent to start work the user's way, to say when that opens an old version, to try their examples and say what it cannot do, and has at most 210 words. `test: tests/install-v1.test.ts`
- The block asks before a feature's approach changes. `test: tests/payload-entry-check.test.ts`
- The session-end check gives the fresh agent the user's examples and their way to start it; the brief template has a place for the examples. `test: tests/text-try-your-work.test.ts`
- A close in a linked worktree whose main folder lacks the new commit prints where the work is and that the main folder starts the old version. `test: tests/runtime-old-version-note.test.ts`
- A close in the main folder, a worktree whose work is already in the main folder, and a project with no Git print no note. `test: tests/runtime-old-version-note.test.ts`

**Purpose**

- The entry skill and the brief template open with what the agent thinks the result is for, marked `Assumed:`. `test: tests/text-try-your-work.test.ts`

**Missing devices and data**

- The decompose skill lists devices and data in `tools`, also ones the project lacks. `test: tests/text-try-your-work.test.ts`

**Tournaments**

- With the user as judge, the page data, the suggested question and the command's output name no place, score or recommendation before the pick. `test: tests/runtime-council.test.ts`
- After the pick, and with the council as judge, the ranking shows as before. `test: tests/runtime-council.test.ts`

**Prompt reminder**

- An update takes Joycraft's entry out of `.claude/settings.json` and `.codex/hooks.json`, keeps every other byte, backs the files up and removes the script. `test: tests/route-hook.test.ts`
- A settings file Joycraft cannot edit (comments, a read-only folder) stays as it is, and the update says which entry to delete. `test: tests/route-hook.test.ts`
- An entry left behind prints nothing and exits 0. `test: tests/route-hook.test.ts`
- `--prompt-hook` is gone. `test: tests/install-consent.test.ts`

Look: not needed: no screen changes; the tournament page loses labels and keeps its layout
