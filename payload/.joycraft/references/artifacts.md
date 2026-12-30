# Decision artifacts

The artifact engine builds every page that shows a person a document, a
question or a decision. Never write your own HTML page for one. Record every choice the user must make between
options as a brief decision, then ask it in the user's
[question style](#asking-questions). The engine also renders a Markdown
[document](#showing-a-page), a comparison of existing screenshots and a review
summary. The brief and queue remain the source of truth. A product UI slice
whose real interaction must be explored stays in `joycraft-ui-slice`.

## Asking questions

Do not assume the user remembers what you remember. Before you ask, run:

```sh
node .joycraft/runtime/artifacts/cli.mjs questions --brief joycraft/features/<slug>/brief.md
```

It prints `pacing`, `surface` and where each came from. With `unset: true`, use
a page of decisions on the decision page, and say once: "Say 'ask me one at a
time' or 'ask in chat' to change this."

- **Pacing `one-at-a-time`.** Ask one decision. After the answer, tell the user
  what it changes and ask if that is correct, and stop there: do not put the
  next decision in the same message. Ask the next decision after the user
  replies. Ask first the decision that the others depend on.
- **Pacing `page`.** Show the open decisions together. After the save, say in
  one line per answer what it changes.
- **Surface `artifact`.** With the `ask_decisions` tool of the Joycraft panel,
  call it with the brief: the questions show beside the chat. Without
  it, or when a document belongs to the questions, serve the page for the
  decisions you ask now (the view's `decisionIds`). Discuss the answers in chat.
- **Surface `chat`.** Write the question as prose with numbered options, in the
  order below. Save each answer to its brief decision with the user's exact
  words as the note. The brief stays the only record of the answer.

The user can change the style for one feature ("ask me one at a time here"):
`questions --brief <brief> --set pacing=one-at-a-time`. That writes a
`question-style:` line in that brief only. `--clear` removes it. A request to
change it for every feature is `questions --set ...` without `--brief`.

**After you ask.** Run a served page in the background with `--wait`: it ends when
no question on it is open, and that wakes you. The panel and a Claude artifact
wake you too. A wake-up holds no answer and gives no permission: read the brief,
or import the page's answers, then go on. An answer settles only its own
question, never a push, a payment or a deletion. Separate defects from doc nits.
Rejecting one never waives another. While a question waits, look
for its answer first in every turn.

**Order for a consequential choice** (one that changes scope, cost or what is
built):

1. Context: what you are doing, the current state, and why you are blocked.
2. The question: one sentence, one decision.
3. Two to four options. Each has a short explanation, a concrete example of the
   result, and the main trade-off.
4. Your recommendation: the option and the reason.

On the page, put these in `context` (and `why`), `question`, each option's
`description`, `example` and `tradeoff`, and `recommended: true` on one option
with the reason in `recommendation`. A small choice can be shorter, but still
give the context the user needs to answer it.
An option that adds a time limit or a result cache is offered only
after a measurement: its `example` gives the measured time, load or repeat count.
Measure simpler changes on real data. Label measured vs estimated totals.

**Words.** Write questions in
[ASD-STE100 Simplified Technical English](https://www.asd-ste100.org/): one
meaning for each word, active voice, short sentences, one idea in each sentence.
Use the project's terms from `GLOSSARY.md`, or the glossary that `GLOSSARY-MAP.md`
names, when the project has one. When the user says a question is not clear
("wait, what?"), do not repeat it. Write it again with the context that was
missing. This follows `wait-what` in
[mattpocock/skills](https://github.com/mattpocock/skills/tree/main/skills/productivity/wait-what).

To choose decisions or add images and review reports, write a short view-data
file such as [`templates/artifact.json`](../templates/artifact.json), never
page CSS, JavaScript or a second copy of the brief.

## Showing a page

Render Markdown with `--doc`. A document that has questions goes on one page
with its brief, documents first: `serve --brief <brief> --doc <file.md>`.
Never show a document and its questions on two pages. A fenced `diff` block
shows added and removed lines in color. A Markdown image embeds its project
file (PNG, JPEG, WebP or GIF). A fenced `mermaid` block draws a diagram, also
in a decision's `details`; offline, the page shows its source. Raw HTML shows
as text.

Show each page where the person works, and always say its path or link.
`node .joycraft/runtime/artifacts/cli.mjs pages` prints where pages go;
`pages --set claude|local` records the person's choice.

1. **Claude with an artifact tool, `pages` is `claude` (its default; `local` in other apps).** Run `build`
   with `--mode claude` and `--out .joycraft/local/artifacts/<name>.html`,
   publish that file with the artifact tool, and give the link. A page with
   decisions declares the `db`, `user` and `comments` (`{}`) capabilities.
   After the person answers, list the `decisions` collection under
   `joycraft-artifacts/` with the artifact data tool and import the documents'
   data as one JSON array.
2. **Another viewer** (a browser pane, an editor preview): `serve` and open the
   page there, not in the system browser.
3. **A person at a terminal, no viewer.** Open it in the system browser (`open`,
   `xdg-open` or `start`).
4. **No person watching.** In a headless or one-shot run (`claude -p`,
   `codex exec`, `pi -p`, CI), never `serve`: a localhost page dies with the
   session. Run `build --mode portable`, or publish where the host can, and
   give the file path or link. Signals: the one-shot prompt,
   `CLAUDE_CODE_SESSION_ATTENDED=0`, `CODEX_CI=1` or `CI` set; on these,
   `serve` writes the file and prints its path. They beat `CLAUDE_CODE_ENTRYPOINT`,
   which a nested run inherits from the app that started it.

## Decisions and view data

A brief decision keeps its existing `id`, `status`, `question`, `answer`,
`options`, and `affected` fields. A decision can also have `context` and `why`
(shown before the options), `details` (under "More detail"; all three show
paragraphs, lists, `code` and **bold**) and
`recommendation` (the reason for the recommended option). An option can have
`description`, `example`, `tradeoff`, `recommended: true` (one option at most;
not `custom`) and `requiresNote: true` when that option needs a short
explanation. All are optional; the page lists the recommended option first. Every question also offers "Something else" (value `custom`,
note required); do not
declare it unless you want different wording. The canonical answer remains an
option `value`, including `custom`. A saved answer keeps its note box: the
person can change the note and save again. To change a saved answer, the
person uses **Change answer** on a served page; an import never replaces one.
Store the human's exact words as that decision's note; never replace the
canonical answer with free-form text.

The view data has this shape:

```json
{
  "schemaVersion": 1,
  "artifactId": "feature-review",
  "title": "Feature review",
  "summary": "Optional context for the reviewer.",
  "decisionIds": ["presentation"],
  "comparisons": [{
    "title": "Current and proposed",
    "decisionId": "presentation",
    "images": [{
      "path": "joycraft/features/example/screens/current.png",
      "label": "Current",
      "alt": "Current collection screen",
      "caption": "The existing compact list."
    }]
  }],
  "reviews": [{
    "path": "joycraft/features/example/specs/review-1.report.json",
    "title": "Independent review"
  }]
}
```

All paths are existing project-relative files. Images are embedded in the page.
A review card shows the recorded verdict as unvalidated: it is no verification
and changes no queue status.

## Theme

Themes are `light` (default) and `dark`. `--theme` wins over the view's `theme`,
then `artifacts.theme` in `.joycraft/preferences.json`. When the person wants one
from now on, set the project preference:

```sh
node .joycraft/runtime/artifacts/cli.mjs theme --set dark
```

## Colors

A project can replace the kit's colors. Map its color tokens (CSS variables,
Tailwind theme, design-token files) or the user's colors to the kit's names in a
JSON file:

```json
{
  "light": { "accent": "#0b5d3b", "accent-hover": "#084a2f" },
  "dark": { "accent": "#9fe0bf" }
}
```

The names are `canvas`, `paper`, `surface`, `ink`, `muted`, `line`,
`control-line`, `accent`, `accent-hover`, `accent-text`, `accent-soft`, `focus`,
`error`, `error-bg`, `caution` and `input`. Values are `#rrggbb`. Set only the
colors you change; the rest keep the kit's values. Then record them:

```sh
node .joycraft/runtime/artifacts/cli.mjs colors --set <colors.json>
node .joycraft/runtime/artifacts/cli.mjs colors --reset
```

`--set` refuses a palette that is hard to read and names each failing pair:
adjust those colors. `--reset` restores the kit colors. Link the preference file
from the context map once, without its values.

A page is bound to its brief and to its view: view data, images and review
reports. When one of them changes, save and import refuse until the page is
loaded again. A `--doc` document and the theme do not count. Answers are drafts
until a save or an applied import writes them to the brief.

## Render and save

The view is optional:

```sh
node .joycraft/runtime/artifacts/cli.mjs serve \
  --brief joycraft/features/<slug>/brief.md \
  [--view joycraft/features/<slug>/artifact.json] [--theme light|dark]

node .joycraft/runtime/artifacts/cli.mjs build \
  --brief joycraft/features/<slug>/brief.md \
  [--view joycraft/features/<slug>/artifact.json] \
  --out .joycraft/local/artifacts/<slug>.html \
  --mode claude|portable [--theme light|dark]
```

`serve` saves an answer directly to the brief. The commands `open` and `answer`
are for a screen that asks the person, such as the panel, never for you.

`build` writes one HTML file, for a Claude artifact (`--mode claude`) or a
download (`--mode portable`). It publishes nothing and never overwrites a file.
Keep them in the project-local artifact home.

For a detached artifact, export the responses and import them deliberately:

```sh
node .joycraft/runtime/artifacts/cli.mjs import \
  --brief joycraft/features/<slug>/brief.md \
  [--view joycraft/features/<slug>/artifact.json] \
  --responses responses.json [--apply]
```

Without `--apply` it is a preview. Import only answers that the person gave, with
their notes word for word. Bring cloud answers back through a host tool or
exported JSON.

Without storage (signed out, another host), a Claude page keeps answers in
memory and offers copy or download. Never claim an answer is saved until the
observed write succeeds; Claude storage never updates the brief by itself.

Reload the source before affected implementation. A saved answer informs work
only within the existing authorization and does not mark specifications done.
