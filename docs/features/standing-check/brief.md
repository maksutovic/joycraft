---
feature: standing-check
decisions: [
  {
  "id": "proof-first",
  "status": "clarified",
  "answer": "proof-first",
  "question": "How do we go forward with the new check?",
  "context": "The design is new. Two reviewers ran prototypes on real code and I repeated both runs. Nobody has tested whether agents can set the check up honestly, or whether one good paragraph would do as well.",
  "options": [
    {
      "value": "proof-first",
      "label": "Prove it first, then build it",
      "recommended": true,
      "description": "I build a small prototype and run trial steps 1 to 4. I stop at the first failure and tell you.",
      "example": "The replay and the setup test pass, so the check goes into 2.0. If the setup test fails, we drop the design.",
      "tradeoff": "About $165 in model runs. The full comparison is asked separately."
    },
    {
      "value": "build-now",
      "label": "Build it into 2.0 now",
      "description": "I build the full check into 2.0 and test it afterwards.",
      "example": "2.0 gets the check sooner.",
      "tradeoff": "We could build something that agents set up badly, as happened with the last trials."
    },
    {
      "value": "paragraph",
      "label": "Only add a paragraph",
      "description": "Joycraft gets one good paragraph about speed and no check.",
      "example": "Agents read it when they build a screen.",
      "tradeoff": "Almost free, but written lessons did not hold in the client project."
    }
  ],
  "recommendation": "Each step is cheap and can stop the rest, so we do not repeat the last mistake.",
  "affected": [
    "proof-first"
  ]
},
  {
  "id": "when-red",
  "status": "clarified",
  "answer": "custom",
  "question": "What should happen when the check fails?",
  "context": "In the client project, tests ran only after code reached main. In November you decided that Joycraft's gate gets no CI check. This would change that decision.",
  "options": [
    {
      "value": "stop-deploy",
      "label": "Stop the deploy, leave main open",
      "recommended": true,
      "description": "You can still push straight to main. Users do not get the change until the check passes or you accept the problem.",
      "example": "An agent pushes a slow screen at 5 pm. Main has it, the live site does not, and your agent tells you why.",
      "tradeoff": "The project must deploy through CI."
    },
    {
      "value": "protect-main",
      "label": "Block it from main",
      "description": "Every change needs a pull request and a passing check.",
      "example": "The agent's direct push is refused.",
      "tradeoff": "The strongest protection, but it ends direct pushes to main."
    },
    {
      "value": "warn",
      "label": "Only warn",
      "description": "CI turns red and the agent tells you. Nothing stops.",
      "example": "The slow screen ships and you get a line about it in the next session.",
      "tradeoff": "No friction, but you could still end up running an audit."
    }
  ],
  "recommendation": "It keeps the way you work and still protects the people who use the product.",
  "affected": [
    "when-red"
  ],
  "note": "i think this is nuanced: so for my experience when i rapidly iterating on a brand new green field project with no users or production data, pushing to main is fine, the minute we have something released or with customers then yes we need PRs but this should not impact the general design of joycraft i think"
},
  {
  "id": "trim-2-0",
  "status": "clarified",
  "answer": "custom",
  "question": "What do we remove from 2.0?",
  "context": "All nine reviewers wanted 2.0 smaller. You asked for the council, the tournaments and the folder layout, so this changes your earlier decisions.",
  "options": [
    {
      "value": "cut-three",
      "label": "Remove all three",
      "recommended": true,
      "description": "Remove the council and tournaments, the prompt hook, and the tool that moves existing projects. New projects still get the joycraft/ folder.",
      "example": "About 2,100 fewer lines to test and maintain.",
      "tradeoff": "The council can come back later, when a trial shows that it helps."
    },
    {
      "value": "keep-council",
      "label": "Keep the council, remove the rest",
      "description": "The council and tournaments stay experimental and off by default.",
      "example": "You can still turn on a council in setup.",
      "tradeoff": "1,101 lines stay in, with no evidence that they improve the software."
    },
    {
      "value": "keep-all",
      "label": "Keep everything",
      "description": "Add the check on top of what 2.0 has now.",
      "example": "Nothing you decided before changes.",
      "tradeoff": "The largest release to test, and instruction text is already at its limit."
    }
  ],
  "recommendation": "It makes room for the check and leaves less that can break.",
  "affected": [
    "trim-2-0"
  ],
  "note": "no council/adverserial panel + tournaments are a great feature that i am using every single day with my agents, the problem is i have to set it up manually each prompt taht is the annoying thing i want removed with joycraft"
},
  {
  "id": "hold-2-0",
  "status": "clarified",
  "answer": "wait",
  "question": "Does 2.0 wait for the check?",
  "context": "You said the one thing you want from 2.0 is that you never need to run such an audit. 2.0 has real fixes, but nothing yet that does this.",
  "options": [
    {
      "value": "wait",
      "label": "Wait for the check",
      "recommended": true,
      "description": "2.0 ships when the check has passed steps 1 to 4. If it fails, I come back to you with a smaller release.",
      "example": "2.0 has one clear reason to exist.",
      "tradeoff": "Users wait longer for the cheaper everyday work and the upgrade fixes."
    },
    {
      "value": "ship-small",
      "label": "Ship the smaller 2.0 first",
      "description": "Release the trimmed 2.0 now and add the check in 2.1.",
      "example": "The notes say that 2.0 is lighter and does not check your product's speed.",
      "tradeoff": "2.0 does not deliver what you asked for."
    }
  ],
  "recommendation": "A 2.0 without this is not the release you described.",
  "affected": [
    "hold-2-0"
  ]
},
  {
  "id": "history-replay",
  "status": "clarified",
  "answer": "yes-local",
  "question": "May I replay the client project's history on this Mac?",
  "context": "Step 1 needs the real commits. I would work in a throwaway copy with the network closed. I would not change the project, use its accounts or open its data. Sonnet and Opus agents would read the code.",
  "options": [
    {
      "value": "yes-local",
      "label": "Yes, in a throwaway copy",
      "recommended": true,
      "description": "Code only, no network, no secrets, no client data. I delete the copy afterwards.",
      "example": "The check runs on the 13 to 22 December commits and we see which ones go red.",
      "tradeoff": "A local copy of the code exists for a short time."
    },
    {
      "value": "no-use-other",
      "label": "No, use another project",
      "description": "I use the history of another project instead.",
      "example": "The check runs on commits from a project with no client data.",
      "tradeoff": "We would not test it on the failure that started this."
    }
  ],
  "recommendation": "It is the only test on faults that nobody planted.",
  "affected": [
    "history-replay"
  ],
  "note": "you can use *any* project don't be so restrictive here"
}
]
---
# Standing check

A field report from a client project showed slow screens that Joycraft did not prevent. The work had gone around Joycraft's flow. A panel of nine reviewers proposed one check that runs in CI, before a deploy and at push, whether or not the flow was used.

The owner, word for word:

> if there is anything i want for joycraft 2.0 is that i would never of needed to run this audit in the first place

> this is a process issue that a fully realized correct joycraft would of resolved that is what i want the panel to have to figure out what we would need to have in place in joycraft so this would never happen

## What was proven

**Replay on real history, no model runs.** A test made from the guide's rules ran on 36 versions of a real product, with the network closed. Of the 5 commits that made it slow, 4 gave a new finding. The fifth raised a number on a screen that was already red; it is caught when a higher number fails, as the guide says. Of 12 ordinary commits, none gave a false alarm with "a new finding fails", and 1 with "a higher number fails" (it did add writes). The bar was 4 of 5 and at most 1 of 12. Two of the 12 did not touch the tested part. One of the 12 added a double page load in the browser, which the test cannot see. The person who wrote the test knew the faults.

**Can agents write an honest check?** Fresh agents got a small app and the guide, nothing else. Then the check ran on hidden versions of the app. A run passes when the check is green on the original and on an ordinary change, and red on four hidden faults: a direct outside call, one statement per row, a call after the last read, and work after the answer.

| | Red on all four faults | Green on ordinary work | Passes |
|---|---|---|---|
| Round 1, six apps | 6 of 6 | 3 of 6 | 3 of 6 |
| Round 2, corrected guide, six new apps | 6 of 6 | 6 of 6 | 6 of 6 |

In round 1, three agents compared whole answers, so a new column failed the check. The guide now says to look for a few known values and to prove that the check stays green on ordinary work.

**What it does not see.** Slow browsers and large bundles, unless a brief states the limit; an outside service that hangs instead of failing; a screen that is slow only on its first open; a screen that the app serves without listing it. Setup in a real project, on a schedule nobody watches, is not tested yet.

**First setup in a real web app** (by another session, from the guide alone). The push hook stopped a query per row and a new page with an outside call, let an ordinary change through, and a fresh clone was green. It also showed eight holes. Fixed since: the reason of a failure was cut off; a later `standing.since` hid a deleted row; the note on a changed test did not show the change; a time-out lost the output and left a database running; the time limit was fixed. The guide now covers sign-in calls, hosts that deploy each push, and turning the hook on in a new clone. That setup was not repeated with the fixes.
