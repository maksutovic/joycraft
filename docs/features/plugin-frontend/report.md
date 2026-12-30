# Joycraft as a panel inside your coding app

**My recommendation: build one small panel, in Claude first, with two things in it.** Questions that wait for you, and your saved council with a Start button. When you press Answer, the agent goes on by itself. Then test it on ten real question rounds before you pay for more.

Click the prototype. It has three views, in side panel, full page and terminal form:

- [Answer questions](https://claude.ai/artifact/98tKYY35JbydRffp7dDzqq#questions)
- [Watch councils, builders and tournaments](https://claude.ai/artifact/98tKYY35JbydRffp7dDzqq#work)
- [Read the context map](https://claude.ai/artifact/98tKYY35JbydRffp7dDzqq#context), with the real map of this repository

This is an exploration. No product code changed. A group of agents collected facts. Then six argued for a design and two attacked the result, all on Opus 5.6 at high effort.

## What it would look like

### Questions

![A question beside the chat](docs/features/plugin-frontend/pictures/questions.jpg)

One question at a time, beside the chat. You pick, add a note, or write your own answer. The agent sees it at once. You no longer type "answered".

Notes matter as much as picks. In this project's own briefs, 41 of 135 answered questions have a note, and 16 rejected every option.

### Work

![Three builders, one is stuck](docs/features/plugin-frontend/pictures/work.jpg)

Your council line-up is saved. You press Start, or say what is different this time: "no Gemini, Claude at max". The view then says in one sentence what needs you: who is missing, who is stuck, which two agents write the same file. You can stop one agent.

It does not copy the agent lists that the three apps already have. It shows no live tournament bracket, because Joycraft works out the pairs only after all scores are in.

### Context map

![The context map as three shelves](docs/features/plugin-frontend/pictures/context.jpg)

Three shelves show what an agent reads at every start, what it reads when the work matches, and what it only searches. A wide book is a long page.

The useful part is on the right. In this repository the map has **five places where two pages disagree**. Perhaps two of them can mislead an agent; the others are small. You pick the true line, see the edit, and approve it. Every new line gets the same before and after view, which is what David asked for.

Size is not the problem here. An agent loads about 2,900 tokens at every start.

## What each app allows

This is what the docs say. Nobody on this team has seen one of these panels draw yet.

| | Claude app and CLI | ChatGPT app and Codex CLI | Antigravity app and CLI |
|---|---|---|---|
| Panel in the app | Yes, from a plugin. Fixed building blocks, with drawings, no free HTML | Yes: sidebar page, panel beside the chat, card in the chat. Free HTML | Yes: side panel and card in the chat. Free HTML. App 2.34 or later |
| In the CLI | The same panel, drawn as text | No panel. A plain form with one choice and a text field | No panel. Plain text and its own question tool |
| Answer wakes the agent | Yes | Yes, with one press on Send | Yes, with one press on Send |
| Sees all agents of the session | Yes, with model, tokens and cost, except agents in a workflow | No. The app has its own list | No. The app has its own list and board |
| Install from our own GitHub | Yes, no review | Yes, two commands | Yes, one command |
| Public store | Automatic checks, and probably a check by a person | Refuses plugins with hooks. Local servers only from approved partners | A partner form, no published rules |
| Cannot do | Restyle the app's own question box | Add to the app's agent list | Add to the app's swarm board in a documented way |

Sources: [Claude Code docs](https://code.claude.com/docs/en/plugins), [OpenAI plugin docs](https://learn.chatgpt.com/docs/hooks), [OpenAI page rules](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md), [Antigravity pages](https://antigravity.google/docs/mcp-apps.md), [Antigravity plugins](https://antigravity.google/docs/build-plugins.md). The full tables, with a source for each line, are in `.joycraft/local/plugin-frontend/facts/`.

## What I proved on this Mac

| Test | Result |
|---|---|
| A saved page wakes the agent | **Works in Claude.** I answered two questions on Joycraft's own page in a test project. This session received both answers and the note, and nobody typed. It was busy at that moment, not idle. An attacker found a fault with postponed questions, and I fixed it |
| A Claude panel asks, saves and returns answers | **Works in Claude's plugin test**, in app and terminal form. On 22 December the owner opened it in the Claude app and said it looks really nice. The owner then answered two sample questions in it. Both were saved, and the panel's message reached the idle agent. A typed message came in the same turn, so one clean run without typing is still needed |
| The same plugin in a real Claude run with no screen | **Works.** It found no panel, asked in the chat and changed nothing |
| A button on a Claude artifact wakes this session | **Built, not tested.** Claude asks you for permission first, and I do not click that for you |
| A page in ChatGPT or Antigravity | **Not seen.** Only read in their docs |

You can do the two open tests in a few minutes.

1. In the prototype, answer all three questions and press **Send my answers to Claude**. This session should wake.
2. Run this in a terminal. Claude first asks if you trust the test folder. Then a panel should open with two questions. I have not run this exact line.

```bash
cd ~/Developer/Joycraft/projects/joycraft/.joycraft/local/plugin-frontend/proof/demo-project && CLAUDE_CONFIG_DIR=~/.claude-harvest claude --plugin-dir ../joycraft-ask "/decisions docs/features/reading-list/brief.md"
```

## Where the agents disagreed

- **"Build no plugin."** One agent said two invisible helpers are enough: answers that return by themselves, and a saved council. Both are needed, and both come first. But you asked for a view more than once, and helpers alone do not give you one.
- **"One page for all three apps."** This fits ChatGPT and Antigravity. It does not fit Claude Code, where a plugin's page probably cannot save an answer. So: one shared core, one Claude panel, and later one page for the other two.
- **"One helper wakes every app."** Not proven for Codex. Its safety box blocks the network by default, so the local page may not start there.
- **"It saves an hour a week."** Nobody could prove it. In one 25-hour session you typed "answered" only three times. The ten-round test must show the value.

## How it would be built

| Step | What | Go on only if |
|---|---|---|
| 0 | See the test panel live in Claude | It opens, saves, and wakes the agent when it is idle, busy, and after Stop |
| 1 | A command that saves an answer, a page that wakes the agent, and a saved council | No answer is lost, and 9 of 10 saves wake the agent |
| 2 | The Claude panel: questions and your council | You choose it in 7 of 10 real question rounds |
| 3 | Live council state, stop one agent, a short list of at most five active features | David can see what happens without asking |
| 4 | Context view: disagreements, and before and after for each new line | You use the council and questions every week |
| 5 | One page for ChatGPT and Antigravity | It draws and saves in a live test |

If step 2 fails, we improve today's page and build no plugin for any app. Step 1 is useful even then.

**Upkeep.** One attacker estimates about 55 files for everything here, 16 of them only for Claude. Claude's plugin parts change often: 38 releases have mentioned them since 1 October. So a panel that breaks twice in 60 days goes, and the plain page stays.

The saved council needs code that is only in 2.0. The questions part does not.

**Safety.** One rule is enough: the wake-up carries no permission and no content. It says only "answers saved", and the agent reads the brief. An answer settles its own question. It never approves a push, a payment or a deletion, because another program on your Mac could write one too.

**When the wake-up fails.** The page says: "Saved. If nothing happens, send any message." The agent also reads the brief first at each turn, so no answer is lost.

**Privacy.** Everything stays on your Mac, except pages that you already keep as Claude artifacts.

## What I would refuse

- A separate Joycraft desktop app, or a dashboard with scores and charts.
- A copy of the agent lists that the apps already have.
- Invented costs or progress. If a tool reports no cost, the view says so.
- Plugins for all seven tools at once. The other four keep the plain page.

## What is still not proven

- That an answer in the Claude panel wakes the agent with nothing typed, when it is busy, and after Stop.
- That any of this makes the built software better. It saves steps and shows state. Your standing check measures the software.
