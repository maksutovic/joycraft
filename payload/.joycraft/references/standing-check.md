# The standing check

`node .joycraft/runtime/standing.mjs` finds slow screens and other quiet damage,
also in work that never used Joycraft. It is red when:

- a row of the promises page (`<paths.context>/promises.md`, see
  [knowledge.md](knowledge.md)) fails, runs out of time or cannot run;
- a row's command was changed or removed without the user's words on that page;
- a spec says done with no review, or a brief states a limit that no check keeps;
- a known problem is past its date.

It also names a changed test whose earlier version fails, and never stops for
that. Each line it prints names the next step.

## Where it runs

The same command everywhere, on the full Git history: in CI on each pull request
and on the main branch (`--base <commit before the push>`), before each deploy
(in the deploy command itself when CI does not deploy), and, on the user's yes,
in the project's own pre-push hook. In `joycraft.yaml`, `standing.stage:
building` (no users yet) only warns; `released`, the default, stops. Paperwork
older than `standing.since` is left alone.

A problem the user accepts for now keeps its row, with the Why
`Known problem until <YYYY-MM-DD>: "<the user's words>"`. Each session start
names the first one.

## The screens check

Write one test, in the project's own test tool, that opens every screen. A
screen is anything opened to read: a page, an endpoint, a read command.

1. **Take the list from the code** (the route table or command registry). A
   screen that the test cannot open fails the test.
2. **Run the real app on test data and count outside its code.** Count requests
   where they arrive: at a fake outside service that the test starts. Count
   statements and writes at the database driver. A counter in the app's own
   client misses code that goes around it. A call to any other address fails.
3. **Open the screen once to fill its caches, and wait one second. Then open it
   eight times in the same process** (a command: on the same database), and wait
   one second more, because work can start after the answer. In that whole time:
   no outside call, no write, and right answers: look for a few known values,
   never compare a whole answer or row.
4. **Repeat with ten times the rows.** The eight opens must use the same number
   of statements.
5. **Time the fastest of the eight**, never one open or an average: under one
   second, or the project's limit. A busy machine slows some opens, not all.
6. **Stop the fake service, let the allowed age pass, and open again.** A screen
   with its data must say that the data is old or the service is down.

**Prove that it can fail.** Put each fault below in the app, see the test fail
for that reason, and take it out. When one passes, repair the test.

- a direct outside call after the last database read, not through the app's client;
- a write that starts 300 ms after the answer;
- one statement per row;
- an outside call only from the sixth open on;
- a new screen in the list.

**Then prove that it stays green** when a screen gets one more column or field, a
new line of text and one more fixed statement. That is ordinary work.

An exception (a page that must be live, a fault that exists today) is one line
in the test: the screen, the rule, the number measured and the user's words. A
higher number fails.

Add one row to the promises page. Its command runs only this test and names the
test file.
