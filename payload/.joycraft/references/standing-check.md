# The standing check

`node .joycraft/runtime/standing.mjs` finds slow screens and other quiet
damage. It is red when:

- a row of the promises page (`<paths.context>/promises.md`, see
  [knowledge.md](knowledge.md)) fails, runs out of time or cannot run;
- a row's command changed or went since the work started, without the user's
  words on that page;
- a spec says done with no review, or a brief states a limit that no check keeps
  (a reminder: it knows common wordings only);
- a known problem is past its date.

It also shows the test file's changed lines, and never stops for that.

## Where it runs

The same command, on the full Git history. In `joycraft.yaml`,
`standing.stage: building` (no users yet) only warns; `released`, the default,
stops. Work added before the check, or up to `standing.since`, is left
alone. A check may take `standing.timeout` seconds (300).

- **CI:** each pull request and the main branch (`--base <commit before the
  push>`). When a push to main deploys by itself, let main take only pull
  requests with a green check, or run it in the host's build.
- **Any other deploy:** in the deploy command.
- **Before a push, on the user's yes:** a hook in a tracked folder, with `--push`.
  A fresh clone has none active: let the install script run `git config
  core.hooksPath <folder>`, or use the project's hook tool. It checks the files:
  commit first.

A problem the user accepts for now keeps its row, with the Why
`Known problem until <YYYY-MM-DD>: "<the user's words>"`.

## The screens check

One test, in the project's own test tool, opens every screen: a page, an
endpoint, a read command.

1. **Take the list from the code.** A screen that the test cannot open fails it.
2. **Run the real app on test data and count outside its code.** Count requests
   where they arrive: at a fake outside service that the test starts. Count
   statements and writes at the database driver, never in the app's own client.
   A call to any other address fails.
3. **Open the screen once to fill its caches, and wait one second. Then open it
   eight times in the same process** (a command: on the same database), and wait
   one second more for work after the answer. In that whole time:
   no outside call, no write, and right answers: look for a few known values,
   never compare a whole answer or row. Calls to the app's own sign-in service
   are counted apart: the test holds today's number per screen, without the
   user's words, and a higher number fails.
4. **Repeat with ten times the rows.** The eight opens must use the same number
   of statements.
5. **Time the fastest of the eight**, never an average: under one second, or
   the project's limit.
6. **Stop the fake service, let the allowed age pass, and open again.** A screen
   with its data must say that the data is old or the service is down.

**Prove that it can fail.** Put each fault in the app, see the test fail for that
reason, and take it out.

- a direct outside call after the last database read, not through the app's client;
- a write that starts 300 ms after the answer;
- one statement per row;
- an outside call only from the sixth open on;
- a new screen in the list.

**Then prove that it stays green** when a screen gets one more column, a new line
of text and one more fixed statement.

Each failure is one line: `wrong: <screen> <rule> <numbers>`. Any other
exception (a live page, a fault of today) is one line in the test: the screen,
the rule, the number measured and the user's words. A higher number fails.

Add its row to the promises page. The command runs only this test and names its
file.
