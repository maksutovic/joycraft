---
id: 5
status: in-review
---
# The same view for ChatGPT and Antigravity

Parent: [brief](../brief.md#goals), goal 5. One local MCP server and one page (an
MCP App). The server uses a copy of the Claude panel's reader.

## acceptance

- **Package.** `plugins/desktop` is a plugin for both apps. Codex finds it through
  `.agents/plugins/marketplace.json`. Its reader is byte for byte the reader of the
  Claude panel. Check: the files, and `agy plugin validate --strict`.
- **Server.** It speaks MCP over stdio with no dependency. The agent sees two tools:
  ask the open questions of a brief, and open the panel. The tools that save an
  answer or read the map are marked for the page only. Check: the tool list.
- Asking does not wait. The agent hears to end its turn, and gets the questions as
  text for an app that shows no page. Check: the reply.
- Without a project the server uses the app's folder, else the last project, else it
  says how to name one. Check: each.
- **Page.** Questions, councils and map as in the Claude panel. The last answer
  sends the message that names the brief and the question IDs, never an answer or a
  note. When the app takes no message, the page says what to do. Check: a stand-in
  app with the real server, each step pressed.
- Project text never becomes HTML, and the page loads nothing from outside. Check:
  the page's source.
- It reads well in light and dark, from 320 pixels wide. Check: renders.

## Test changes

- `tests/desktop-plugin.test.ts` class 1: new.

## Deferred until deploy

The page inside the real ChatGPT and Antigravity apps: it needs the owner to install
the plugin there.

## Not covered

The app stores. A page for the terminal programs of both apps: they show text.
