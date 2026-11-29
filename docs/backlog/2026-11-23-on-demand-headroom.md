---
status: backlog
created: 2026-11-23
priority: later
---

> Saved 2026-11-29 from an uncommitted draft in the removed `joycraft-drift-research` worktree. The decision below was never answered. Check the word counts against `tests/payload-guard.test.ts` before you use them: later releases changed the on-demand text.

# On-demand word headroom

## Draft brief (verbatim, with its decision and options)

````markdown
---
feature: on-demand-headroom
decisions: [
  {
    "id": "on-demand-headroom",
    "status": "open",
    "answer": null,
    "question": "How do we get back room for on-demand text?",
    "context": "On-demand text (setup, update, cleanup, archive, the test review and similar files) has a cap of 21,163 words. It now has 20,561 words, so 602 words are spare. The guard test [AC:spec-1-3] adds 600 words to testing-review.md and expects the total to stay under the cap. Thus each on-demand edit can add only 2 words net. 1.9.2 had to make every text edit net zero.",
    "why": "The 600-word check proves one thing: words in testing-review.md count as on-demand, not every-spec. The check after it (spare + 1 words breaks only the on-demand cap) already proves that the cap works. The fixed 600 words also keep 600 words of the budget unused.",
    "options": [
      {
        "value": "relative-probe",
        "label": "Stop the probe from using the budget",
        "description": "Keep the 600-word check that the words count as on-demand. Remove only its 'still under the cap' line. The spare + 1 check stays.",
        "example": "Real room goes from 2 words to 602 words. The cap stays at 21,163. One test edit in payload-guard.test.ts, no payload change.",
        "tradeoff": "No new budget. The 602 words are the same budget you set on 2026-11-21 (plus-1500), now usable.",
        "recommended": true
      },
      {
        "value": "raise-cap",
        "label": "Raise the on-demand cap",
        "description": "Add 1,000 words to the on-demand cap (4,500 over the 17,663 base). The probe stays as it is.",
        "example": "Cap 22,163. Real room is 1,002 words after the probe.",
        "tradeoff": "On-demand text can grow by 1,000 more words. Agents read more when they load these files."
      },
      {
        "value": "cut-text",
        "label": "Cut on-demand text",
        "description": "Make one spec that cuts about 500 duplicate or old words from on-demand files.",
        "example": "About 20,060 words, so about 500 words of real room. Cap and probe stay.",
        "tradeoff": "Costs a reviewed spec. A cut can remove text that a user needs."
      },
      {
        "value": "keep",
        "label": "Keep it as it is",
        "description": "No change. Each on-demand edit stays net zero.",
        "example": "A new paragraph in setup.md needs an equal cut in on-demand text in the same spec.",
        "tradeoff": "Every text fix costs extra work, and a large fix needs a new budget decision."
      }
    ],
    "recommendation": "Stop the probe from using the budget: it keeps both proofs, adds no words to the cap, and gives back the 600 words you already allowed.",
    "affected": [
      "tests/payload-guard.test.ts"
    ]
  }
]
---

# On-demand word headroom

One owner decision after 1.9.2: how to get back room for on-demand text.

The fix for the chosen answer goes in the next patch release. It edits only `tests/payload-guard.test.ts` (or, for `cut-text`, on-demand files in `payload/`).
````

## Explainer

# On-demand word headroom: the full picture

This page explains the open decision `on-demand-headroom`. It does not ask the question again. Answer on the decision page after you read this.

## 1. The short version

- Joycraft counts the words it ships to agents. Two caps hold that count.
- One cap (on-demand text) has 602 words spare.
- A guard test uses 600 of those words as a test fixture. So a real edit can add only 2 words.
- The decision: how to get back usable room. My recommendation: change the test so it does not use the budget. The cap does not move.

## 2. Our objective

Agents read Joycraft's text while they work. Each word they read costs time, tokens and attention. The 2026 reading-fatigue research (the 52-agent panel) gave one rule: **delete, tier and verify; do not only compress.** Joycraft applies that rule with word caps.

The objective has three parts:

1. **Keep every-spec text flat.** This is the text an agent reads on every spec. It costs time on every spec of every user, so it must not grow.
2. **Let on-demand text grow, but with a limit.** This text is read only for some tasks (setup, update, cleanup, archive, the test review). It costs less, so it may grow, but not without a decision.
3. **Make the caps real.** A test fails when a cap breaks. A person decides each raise. No agent can raise a cap quietly.

## 3. The two groups of text

```mermaid
flowchart LR
  P[Payload text<br/>32,738 words] --> E[Every-spec text<br/>12 files<br/>12,177 words]
  P --> O[On-demand text<br/>all other files<br/>20,561 words]
  E --> E1[Read by the coordinator,<br/>implementer and reviewer<br/>on EVERY spec]
  O --> O1[Read only for a task:<br/>setup, update, cleanup,<br/>archive, test review]
  E1 --> EC[Cap 12,256<br/>79 spare]
  O1 --> OC[Cap 21,163<br/>602 spare]
```

| Group | Who reads it | When | Words | Cap | Spare |
|---|---|---|---|---|---|
| Every-spec | implement, verify, decompose and testing skills; the implementer and reviewer agents; testing, workflow, dispatch, completion, gates, worktrees references | On every spec | 12,177 | 12,256 | 79 |
| On-demand | setup, update, cleanup, archive, artifacts, settings, the test review, session-end and other skills | Only for that task | 20,561 | 21,163 | 602 |

This decision is only about the on-demand group. The every-spec group does not change with any option.

## 4. How the caps got here

```mermaid
timeline
  title Word caps history
  1.5.4 (field-24) : One cap of 29,919 words for all payload text
  2026-11-21 cap-raise = split-cap : Two caps. Every-spec stays flat. On-demand gets +2,000. Its example said "testing-review.md grows by 600 words"
  2026-11-21 on-demand-budget = plus-1500 : On-demand gets +1,500 more (+3,500 in all), so the cleanup path could be complete
  2026-11-22 word-cap-split = on-demand : testing-review.md stays on-demand
  1.9.2 : Every text edit had to be net zero because only 2 words were usable
```

The on-demand cap is the 17,663 words measured before 1.9.0, plus the 3,500 you allowed: 21,163.

## 5. The problem: a test fixture holds 600 words

The guard test `[AC:spec-1-3]` in `tests/payload-guard.test.ts` makes three checks:

| Check | What it does | What it proves |
|---|---|---|
| A | Adds `spare + 1` words (at least 200) to the implement skill | It breaks the every-spec cap. Every-spec text is protected. |
| B1 | Adds 600 words to `testing-review.md` | It does not break the every-spec cap. The file counts as on-demand. |
| B2 | Same 600 words | The on-demand total stays under its cap. |
| C | Adds `spare + 1` words to `testing-review.md` | It breaks only the on-demand cap. The on-demand cap is real. |

Check B2 is the problem. The 600 came from the example in your `split-cap` answer, when on-demand text had 2,000 words of room. Now there are 602. B2 asks for 600 words of room that no real edit can use.

```mermaid
pie title On-demand cap (21,163 words)
  "Used by shipped text" : 20561
  "Held by check B2" : 600
  "Usable by real edits" : 2
```

What this costs today:

- Each on-demand text fix must cut as many words as it adds. 1.9.2 did this for every text edit.
- A fix that adds a short paragraph fails the guard. Then it needs a new owner decision or a cut somewhere else.
- The test fails for the wrong reason. A red B2 says "the cap is broken", but the cap is not broken. Only the fixture does not fit.

## 6. The options, in detail

### Option 1: Stop the probe from using the budget (recommended)

**What changes.** Delete line B2 in the test. Checks A, B1 and C stay. No payload text changes. The cap stays at 21,163.

```diff
     const review = splitCap(grown('.joycraft/references/testing-review.md', 600));
     expect(review.over.filter((entry) => entry.startsWith('every-spec '))).toEqual([]);
-    expect(review.onDemand).toBeLessThanOrEqual(ON_DEMAND_CAP);
     // One word past the on-demand spare breaks only the on-demand cap.
```

**What it means.**
- The 602 spare words become usable. That budget is the one you already allowed on 2026-11-21. No new words are added to the cap.
- B1 still proves that test-review words count as on-demand.
- C still proves that one word over the cap fails the guard.
- When real edits use the 602 words, check C still catches the first word over the cap.

**Trade-offs.**
- The test no longer records your `split-cap` example ("testing-review.md can grow by 600") as a promise. That promise was true at 2,000 words of room. It is not true now with any option except a raise.
- When the spare reaches 0, the next on-demand edit needs a decision again. That is the cap working as you set it.

### Option 2: Raise the on-demand cap by 1,000

**What changes.** The cap goes from 17,663 + 3,500 to 17,663 + 4,500 = 22,163. The test stays as it is.

**What it means.** 1,602 words spare; 1,002 words usable after the 600 that check B2 holds.

**Trade-offs.**
- On-demand text can grow by 1,000 more words. Agents read more on setup, cleanup and archive tasks.
- Check B2 still holds 600 words. The same problem comes back when the 1,002 words are used.
- It is the third on-demand raise in three days.

### Option 3: Cut on-demand text

**What changes.** One reviewed spec cuts about 500 duplicate or old words from on-demand files.

**What it means.** About 20,060 words, so about 500 usable words. The cap and the test stay.

**Trade-offs.**
- It costs one spec with a review.
- A cut can remove text that a user or an agent needs. 1.9.0 already cut the two duplicates it found, so more cuts need a new search.
- Check B2 still holds 600 words, so the problem comes back.

### Option 4: Keep it as it is

**What changes.** Nothing.

**What it means.** Every on-demand edit stays net zero, as in 1.9.2.

**Trade-offs.**
- Every text fix costs extra work to find a cut.
- A large fix needs a new budget decision.

## 7. Side by side

| | 1. Stop probe using budget | 2. Raise cap +1,000 | 3. Cut text | 4. Keep |
|---|---|---|---|---|
| Usable words after | 602 | 1,002 | about 500 | 2 |
| Cap | 21,163 (same) | 22,163 | 21,163 (same) | 21,163 (same) |
| Agents read more text | No | Yes, up to 1,000 words | No (less) | No |
| Work | One test line | One test constant | One spec and review | None |
| B2 problem comes back | No (B2 is gone) | Yes | Yes | Yes (it stays) |
| Every-spec cap | Same | Same | Same | Same |

## 8. Why I recommend option 1

- **It fixes the cause.** The cause is a test fixture that holds budget. Options 2 and 3 add room but keep the fixture, so the problem comes back.
- **It keeps your caps.** No new words. The objective "on-demand text grows only after a decision" stays true.
- **It keeps all real proofs.** Checks A, B1 and C still fail on a real regression.
- **It costs the least.** One line in one test file. A test file is not a product path, so it needs no release and publishes nothing.

You can combine option 1 with option 2 or 3 later, when the 602 words are used.

## 9. What happens after you answer

1. I import your answer into the brief with your words as the note.
2. For option 1: I delete check B2, add a comment that records `on-demand-headroom`, add a decision-log row, and run the gate. Then I open one PR. Option 2 is the same with a new cap constant. Option 3 is a spec in `payload/` and a patch release.
3. You merge the PR. For options 1 and 2 the PR changes only tests and docs, so nothing publishes.
