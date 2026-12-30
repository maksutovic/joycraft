---
feature: plugin-frontend
decisions: [
  {
  "id": "first-build",
  "status": "clarified",
  "question": "What do we build first?",
  "answer": "claude-panel",
  "context": "Joycraft can show a panel beside the chat in Claude, ChatGPT and Antigravity. Each app needs its own work, and nobody has yet seen our panel on a real screen. You work in the Claude app.",
  "why": "This sets how much we build before we know that you like it.",
  "recommendation": "You see it on day one, it removes two steps you do by hand, and it is small enough to drop.",
  "affected": [
    "docs/features/plugin-frontend/report.md"
  ],
  "options": [
    {
      "value": "claude-panel",
      "label": "A small Claude panel",
      "description": "Waiting questions and your saved council, with a Start button. The agent goes on when you press Answer.",
      "example": "A question appears beside the chat. You pick and add a note. The agent goes on.",
      "tradeoff": "ChatGPT, Codex and Antigravity get only the plain page at first.",
      "recommended": true
    },
    {
      "value": "helpers",
      "label": "Only the helpers, no panel",
      "description": "Answers wake the agent from today’s page, and the council starts from saved settings.",
      "example": "You save the page as today, but you do not type \"answered\".",
      "tradeoff": "You get no new view."
    },
    {
      "value": "all-three",
      "label": "A panel for all three apps at once",
      "description": "A Claude panel, and one page for ChatGPT and Antigravity.",
      "example": "You see the same three views in each app.",
      "tradeoff": "Most work, on pages that nobody has seen draw in those apps."
    }
  ]
},
  {
  "id": "start-when",
  "status": "clarified",
  "question": "When do we start?",
  "answer": "test-now",
  "context": "Version 2.0 waits for your standing check. The saved council is part of 2.0. The questions part can work on the current version.",
  "why": "Both jobs need the same attention, and you stopped 2.0 to prove its value first.",
  "recommendation": "The live test is small and tells us if the panel is possible. The build then does not compete with the check.",
  "affected": [
    "docs/features/plugin-frontend/report.md"
  ],
  "options": [
    {
      "value": "test-now",
      "label": "Test the panel now, build after the check",
      "description": "We look at the test panel on your Mac now. The build starts when the standing check has a result.",
      "example": "You open the test panel this week. We fix what looks wrong. Then it waits.",
      "tradeoff": "The panel comes later than it could.",
      "recommended": true
    },
    {
      "value": "build-now",
      "label": "Build the questions part now",
      "description": "We put the questions panel on the current version. The council follows in 2.0.",
      "example": "The next small release has the questions panel.",
      "tradeoff": "It takes attention from the standing check."
    },
    {
      "value": "later",
      "label": "Wait with all of it",
      "description": "Nothing happens until 2.0 is out.",
      "example": "We open this page again after the release.",
      "tradeoff": "We do not learn if the panel works."
    }
  ]
},
  {
  "id": "question-place",
  "status": "clarified",
  "question": "Where do questions go in Claude?",
  "answer": "both",
  "context": "Today every question goes on a page that is a Claude artifact. That is your rule. A panel is faster for short questions, but it cannot show a long document well.",
  "why": "A panel changes your rule, so it needs your yes.",
  "recommendation": "Each kind of question gets the place that fits, and your picks show us which place you prefer.",
  "affected": [
    "docs/features/plugin-frontend/report.md"
  ],
  "options": [
    {
      "value": "both",
      "label": "Short ones in the panel, documents on a page",
      "description": "A question without a document opens in the panel. A plan or report with questions stays a page. You can open each question in the other place.",
      "example": "\"Which storage?\" opens beside the chat. This report opens as a page.",
      "tradeoff": "Two places to look.",
      "recommended": true
    },
    {
      "value": "panel",
      "label": "All in the panel",
      "description": "The panel also shows documents.",
      "example": "You read this report in a narrow panel.",
      "tradeoff": "Long documents and big pictures are hard to read there."
    },
    {
      "value": "page",
      "label": "All on the page, as today",
      "description": "The page only gets a button that wakes the agent.",
      "example": "You save this page and the agent goes on.",
      "tradeoff": "No questions beside the chat."
    }
  ]
},
  {
  "id": "context-view",
  "status": "clarified",
  "question": "How should the context map look?",
  "answer": "both",
  "context": "The prototype shows shelves of books on the left and disagreements on the right. One agent said the shelves are only decoration, because your pages are small. Another said they help you see what an agent reads.",
  "why": "You asked for a beautiful view of the map, so your eye decides.",
  "recommendation": "The picture explains the map at a glance, and the right side gives you something to do.",
  "affected": [
    "docs/features/plugin-frontend/report.md"
  ],
  "options": [
    {
      "value": "both",
      "label": "Shelves and disagreements",
      "description": "As in the prototype: the picture, the pages that disagree, and each new line before and after.",
      "example": "You see that the release guide is a wide red book, and you fix the line beside it.",
      "tradeoff": "More to build than a list.",
      "recommended": true
    },
    {
      "value": "list",
      "label": "Only the list",
      "description": "Disagreements and new lines, no picture.",
      "example": "\"Your pages disagree in 5 places\", then the first one.",
      "tradeoff": "You do not see what an agent reads, or how much."
    },
    {
      "value": "chat",
      "label": "No view",
      "description": "The clean-up skill tells you in the chat, as today.",
      "example": "You ask \"what in our docs is stale?\"",
      "tradeoff": "You did not like this way of working."
    }
  ],
  "note": "i'd also like a really beautiful almost 3d node like experijment but that is more for show, lets just get something functional now i like your approach you have going"
},
  {
  "id": "store",
  "status": "clarified",
  "question": "Do we go for the official plugin stores?",
  "answer": "own-first",
  "context": "You asked for an official plugin. People can install from our own GitHub in all three apps, with no review. The OpenAI store refuses local servers unless you are an approved partner. Google uses a partner form. Claude’s store checks each version.",
  "why": "A store sets rules for how we build, so it is good to know early.",
  "recommendation": "We learn first and change fast. The store can come when people use the panel.",
  "affected": [
    "docs/features/plugin-frontend/report.md"
  ],
  "options": [
    {
      "value": "own-first",
      "label": "Our own GitHub first, stores later",
      "description": "People install with one or two commands. We ask for the stores when the panel has users.",
      "example": "/plugin install joycraft --marketplace maksutovic/joycraft",
      "tradeoff": "Fewer people find it.",
      "recommended": true
    },
    {
      "value": "claude-store",
      "label": "Claude’s store with the first release",
      "description": "We send the Claude plugin in at once.",
      "example": "People find Joycraft in the Claude app.",
      "tradeoff": "A check on each version can slow down releases."
    },
    {
      "value": "partners",
      "label": "Ask all three companies now",
      "description": "We send the partner forms while we build.",
      "example": "OpenAI and Google answer while the Claude panel is in test.",
      "tradeoff": "We have nothing to show them yet."
    }
  ]
}
]
---

# Joycraft as a panel inside the coding apps

The study is [report.md](report.md). The owner answered its five questions on
2026-12-22, tested a live panel in the Claude desktop app and asked for the build
("ok great can you get to work?"). This starts the build now, ahead of the
standing check.

## Goals {#goals}

1. **Answers move the work.** When the person saves the last open answer, the
   agent goes on. The person types nothing.
2. **A small Claude panel** beside the chat with three tabs: the waiting
   questions, the saved councils and the context map.
3. **A saved council starts with one press**, with one sentence for what is
   different this time, or with one short command.
4. **The context map is easy to read**: what agents read, when, and what is wrong
   with it. The panel changes nothing there.
5. **The same three tabs in the ChatGPT and Antigravity desktop apps**, from one
   page.

## Done when {#done-when}

- An answer that the person gives in the panel is in the brief at once, also when
  they stop halfway.
- The last answer starts the agent again. When it does not, the screen says what
  to do.
- A council that the project saved once needs no setup text again.
- People install the panel from this repository with one line.

## Rules {#rules}

- A wake-up carries no answer and no permission. It names the brief. The agent
  reads the brief.
- An answer settles its own question. It never approves a push, a payment or a
  deletion.
- The panel runs project code only after a press by the person or a call by the
  agent.
- Questions that belong to a document stay on a page with that document
  (decision `question-place`).

## Later {#later}

Live council state and a stop button, the shelves picture of the map, the plugin stores, and a 3D node map for show.
