---
id: 3
status: in-review
---
# The Claude panel

Parent: [brief](../brief.md#goals), goals 1 to 3. The map tab is spec 4. Decisions `first-build`,
`question-place` and `store`.

## acceptance

- The repository is a plugin marketplace: `.claude-plugin/marketplace.json` lists
  `joycraft` with source `./plugins/claude`, and `claude plugin validate` accepts
  both. Check: the command, and a test of names and paths.
- `/joycraft` opens the panel, and `/joycraft <folder>` opens it for a project
  below the session's folder. The agent can open it too: `ask_decisions` with a
  brief waits for the answers, and `open_panel` shows a tab. Check: each of the
  three opens the pane.
- **Questions tab.** One question at a time with context, options, the suggested
  one, example and trade-off, "Something else" and a note. Each answer saves at
  once. "Later" keeps what is saved. Check: answer one of two, press Later; one
  save was made and the agent is told that one is still open.
- The last answer wakes the agent: a waiting call returns, else a fixed message
  that names the brief starts a turn. Neither holds an answer or a note. Check:
  the message text, with a note that must not be in it.
- A brief that changed under the panel saves nothing, loads again and says so.
  Check: a refused save.
- **Councils tab.** Each saved council as a card with its members. The chosen one
  shows a field for what is different this time and Start. Start sends the agent
  one message with the prepare command and those words. Check: the message.
- **One short command.** `/council <name> <what is different>` starts a saved
  council or tournament with no other step. With a name that is not saved, nothing
  starts: the tab opens with the words kept. Check: the message, and no message.
- With no question, no council, no Joycraft or an old Joycraft in the project, the
  panel says so and what to do. Check: each state.
- The panel starts no project code when a session starts. Check: no process call
  before a press or an agent call.
- It draws on the desktop app and in the terminal. Check: `claude plugin test`
  draws both forms, and a render of the real terminal.

## Test changes

- `plugins/claude/hooks/panel.test.tsx` class 1: new, run by `claude plugin test`.
- `tests/claude-plugin.test.ts` class 1: new, runs the bridge against the real
  runtime in a temporary project.

## Not covered

Claude on the phone and in VS Code. The plugin stores.

## Deferred until deploy

A look at this version in the Claude desktop app, by the owner: the building session
was on no screen there. The owner saw an earlier version of the Questions tab there.

Install with `/plugin install joycraft --marketplace maksutovic/joycraft` after
the merge to the default branch.
