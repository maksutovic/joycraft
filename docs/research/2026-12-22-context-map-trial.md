# Does the context map help agents build better software?

Date: 2026-12-22. The trial used real, private projects, so this page gives
counts only and names none of them.

## Short answer

- **On Codex: yes.** Without a map, 17 of 36 runs gave a right result. With the
  map, 27 of 36. It costs about 12% more new input and no more time.
- **One sentence does most of it.** A line that says where the current pages are
  gave 12 of 18. The map gave 13 of 18 on the same runs. We cannot say that the
  table is better than that sentence.
- **On Claude Code with Opus 5.6: no gain seen.** It finds the pages by itself.
- **The written pages may matter more than the index.** With the pages and no map, Opus
  got 14 of 16 tasks right; with the pages removed, 11 of 16. That is one run each,
  so it is a hint, not a proof.

## Real use

`map-use.mjs` read the local session logs of six projects since 2026-10-01.

| Count | Result |
|---|---|
| Agent sessions | 2,352 |
| Sessions that edited code | 1,284 |
| Of those, opened a mapped page before the first edit | 514 (40%) |
| Times a session changed a file that a mapped page names | 486 |
| Of those, had read that page first | 169 (35%; by project 16% to 47%) |
| Mapped pages never opened | 8 of 100 |

These counts are a floor. They miss deleted logs, other hosts, pages quoted in a
prompt, and edits by a script that does not name the file. They show use, not
value: nothing here says whether a page changed the result.

## The trial

Small, real changes in copies of four projects. In each task, one fact in one
context page decides whether the result works, and the request does not hint at
it. A script checks the result. Every form gets the same request and the same
rules of the project.

| Form | What `AGENTS.md` holds besides the project's own rules |
|---|---|
| No pages | Nothing, and the context pages are removed |
| No map | Nothing; the pages are there |
| One sentence | "Current project docs are in the pages below `docs/context/`. Everything else under `docs/` is working material: it can be out of date." |
| List | The names of the pages, with no "read when" |
| Map | Joycraft 2.0's map lines and the project's own map table |
| Map + open first | The map, and "Before you edit, open the page of each Context Map row that matches your change." |
| Rules in rows | The map, with the most important rules of a page written into its row |
| Everything | The full text of all guide pages |

The first copies held only the current pages. That was unfair to the map, whose
job is to tell current pages from old ones. So the main comparison puts the old
plans and archives of each project back: 184 to 2,422 pages.

### Codex (gpt-6.3-astra, medium effort), with the old pages, 18 tasks

| Form | Rounds | Right | Opened the page with the fact | New input per run |
|---|---|---|---|---|
| No map | 1 and 2 | 17 of 36 | 5 of 36 | 24,000 |
| **Map** | 1 and 2 | **27 of 36** | 29 of 36 | 27,000 |
| No map | 1 | 9 of 18 | | |
| Map | 1 | 13 of 18 | | |
| Map + open first | 1 | 13 of 18 | 14 of 18 | 30,000 |
| Rules in rows | 1 | 13 of 18 | 9 of 18 | 30,000 |
| One sentence | 1 | 12 of 18 | 11 of 18 | 27,000 |
| List | 1 | 10 of 18 | 9 of 18 | 28,000 |

Each task counted once: right in both rounds on 7 of 18 without a map and on 12
of 18 with it. The map did better on 6 tasks, worse on none, and the same on 12
(sign test by task, p = 0.03). On 7 of the 18, both forms were always right, so
those tasks had no room to show anything. On the 11 with room: 3 of 22 without a
map, 13 of 22 with it.

Mistakes that Codex made without the map and not with it were real defects: links
that send visitors to a placeholder page, a stand-in photo described as local, a
list of rejected texts that nobody rejected.

### Claude Code (Opus 5.6, medium effort)

| Comparison | Right | Dollars per run |
|---|---|---|
| No map, 32 tasks, one round | 29 of 32 | |
| No pages / no map, 16 tasks, one round | 11 / 14 of 16 | 0.75 / 0.72 |
| Map / no map, 5 tasks, rounds 2 and 3 | 7 / 6 of 10 | 0.69 / 0.65 |
| List / no map, same runs | 7 / 6 of 10 | 0.60 / 0.65 |
| Rules in rows / no map, same runs | 8 / 6 of 10 | 0.71 / 0.65 |
| Everything / no map, same runs | 8 / 6 of 10 | 1.14 / 0.65 |
| Map / no map, old pages put back, 13 tasks | 11 / 12 of 19 | 0.92 / 0.86 |

No gap here is larger than chance. Opus without a map is right so often that
there is little left to gain. The 5 tasks were picked because the page seemed to
matter there. Putting every page into `AGENTS.md` costs 76% more per run.

## What still goes wrong with a map

21 runs with a map failed (9 on the 18 Codex tasks, 12 on Opus). In 18 of them the
agent had opened the right page and read past the fact. It mostly stood inside a
paragraph, told as a description and not as something to do.

We tried a list at the top of the page, "Before you change this": at most 10
lines, each with what to do and what breaks. An agent that did not know the tasks
wrote it.

| Tasks | Host | No map | Map | Map + list on the page |
|---|---|---|---|---|
| The tasks that gave us the idea, same runs | Codex, 5 tasks | 1 of 10 | 2 of 10 | 6 of 10 |
| | Opus, 3 tasks | | 1 of 9 | 5 of 9 |
| New tasks, built after the idea, one round | Codex, 7 tasks | 5 of 7 | 6 of 7 | 6 of 6 |
| | Opus, 7 tasks | | 7 of 7 | 7 of 7 |

**This is not proven.** The first tasks gave us the idea, so they cannot also
prove it. The new tasks were too easy: with the map only one of them failed. By the
bar set before the runs, the list does not go into the product.

## What changed in Joycraft

- New: `node .joycraft/runtime/map-use.mjs` counts, on your own computer, which
  mapped pages agents open and when. `joycraft-cleanup` uses it to find rows to
  cut. It sends nothing.
- The words of the map stay as they are. "Open first" and rules in rows add text
  and did not win.

## What not to conclude

- **Not "the map makes work 28 points better".** Every task was built around a
  fact that only a page tells. Most daily changes have no such fact.
- **Not "the table is needed".** The sentence came within one run of it, in one
  round. In a project whose pages stand in many folders, that may differ.
- **Not "Opus needs no docs".** It read the pages; it only did not need the index.
- **Not about Joycraft as a whole.** Nothing else in it was tried here.

## What we do not know

- Whether this holds for other models, higher effort or long sessions.
- Whether the map beats the sentence with more rounds: a gap under about 15
  points means only "no difference seen" here.
- How the map and the page list do together on new tasks that are hard enough.

Limits of the checks: no project had its dependencies installed, so some checks
read the code or run one part of it, not the whole app. The checks of five tasks
were repaired after we read the runs, because they called a right answer wrong. Each repair was applied to every form, and all saved runs
were scored again.
