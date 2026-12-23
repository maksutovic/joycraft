import { expect, test } from "claude-code/testing"

// Run with `claude plugin test plugins/claude`. A stand-in project answers the bridge; the real
// bridge and runtime are tested in tests/claude-plugin.test.ts.
const PANE = { plugin: "joycraft", component: "Pane", requestId: "joycraft", props: { title: "Joycraft", isFocused: true, bodyColumns: 72, placement: "dock", scroll: { offset: 0, bodyRows: 34 }, view: {} } } as const
const BRIEF = "joycraft/features/reading/brief.md"
const q = (id: string) => ({ id, status: "open", question: `Which ${id}?`, context: "We are **here**.", recommendation: "It is simple.", affected: [], answer: null, options: [
  { value: "file", label: "One file", description: "A file beside the app.", example: "books.json", tradeoff: "Slow when it is large.", recommended: true }, { value: "sqlite", label: "A database" }, { value: "custom", label: "Something else" }] })
const COUNCIL = { name: "release-panel", about: "Three reviewers", stage: "code", question: "What breaks?", members: ["codex", "skeptic, high effort"] }

const FINDING = { check: "broken-link", detail: "Links to old.md, which does not exist.", line: 4, fix: "Fix it." }
const MAP = { root: "/project", entry: { path: "AGENTS.md", title: "App", words: 1200, hasMap: true, findings: [] }, others: [{ ...FINDING, path: "docs/loose.md", check: "orphan", detail: "Nothing links to it." }], pages: [
  { path: "ctx/billing.md", title: "Billing", when: "Changing prices", words: 300, changed: "2026-12-01", findings: [FINDING] },
  { path: "ctx/log.md", title: "Log", when: "You need why", group: "Records", words: 9000, findings: [] },
  { path: "ctx/untitled.md", title: "", when: "Always", words: 1, findings: [] },
  { path: "ctx/gone.md", when: "Never", group: "Records", missing: true, findings: [] }] }

/** The engine beneath the panel: one project in memory, and everything the panel does to the outside. */
async function setup($: any, on: any, surface: string, more: { state?: object; question?: object; load?: object; answers?: object[]; map?: object; isStopped?: boolean; onAnswer?: () => Promise<void>; onLoad?: () => Promise<void>; root?: () => string } = {}) {
  const did = { ran: [] as string[][], saves: [] as any[], prompts: [] as any[], opened: 0 }
  let open = ["storage", "shelf"], revision = 1
  let release: (v: unknown) => void = () => {}
  let closed = new Promise(r => { release = r })
  on("tool.register", (_: any, e: any) => ({ value: { tool: "mcp__joycraft__" + e.name } }))
  on("command.register", (_: any, e: any) => ({ value: { command: e.name } }))
  on("session.root", () => ({ value: more.root?.() ?? "/project" }))
  on("session.start", (_: any, e: any) => ({ cwd: e.cwd }))
  on("clock.sleep", () => ({ value: undefined }))
  on("clock.after", () => ({ value: undefined }))
  on("prompt.submit", (_: any, e: any) => { did.prompts.push(e.text); return { value: undefined, text: e.text } })
  on("process.run", async (_: any, e: any) => {
    const args = e.argv.slice(2); did.ran.push(args)
    const brief = () => ({ brief: BRIEF, revision: `r${revision}`, questions: open.map(id => ({ ...q(id), ...more.question })) })
    let out: any
    if (args[0] === "state") out = more.state ?? { root: "/project", briefs: open.length ? [brief()] : [], problems: [], councils: [COUNCIL] }
    else if (args[0] === "map") out = more.map ?? MAP
    else if (args[0] === "page") out = { root: "/project", path: args[2], text: "---\nstatus: current\n---\n# Billing\n\nPrices live in one file." }
    else if (args[0] === "load") { const now = brief(); await more.onLoad?.(); out = more.load ?? { root: "/project", ...now, brief: args[2] } }
    else {
      await more.onAnswer?.()
      const sent = JSON.parse(e.init?.stdin ?? e.stdin); did.saves.push(sent)
      out = more.answers?.shift()
      if (!out) { revision += 1; open = open.filter(id => id !== sent.answers[0].id); out = { root: "/project", saved: [sent.answers[0].id], ...brief(), brief: args[2] } }
    }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: "", isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on("ui.open", async (_: any, e: any) => { did.opened += 1; return { value: { isPlaced: true, origin: { kind: "plugin" }, ...(e.wait ? { value: await closed } : {}) } } })
  on("ui.close", (_: any, e: any) => { if (more.isStopped) return { value: undefined }; release(e.value); closed = new Promise(r => { release = r }); return { value: undefined } })
  await $.session.start({ cwd: "/project", surface, isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface })
  // find() waits for the drawing after a change of state.
  const press = async (key: string) => { await ui.find({ key }); return $.ui.press({ plugin: "joycraft", key }) }
  const type = async (key: string, text: string) => { await ui.find({ key }); return $.ui.input({ plugin: "joycraft", key, text }) }
  const shows = async (text: RegExp) => Boolean(await ui.find({ type: "Text", text }))
  const command = () => $.command.run({ command: "joycraft", args: "" })
  const ask = (brief = BRIEF) => $.tool.run({ tool: "mcp__joycraft__ask_decisions", brief })
  const settle = (id: string) => { open = open.filter(x => x !== id); revision += 1 }
  return { settle, did, ui, press, type, shows, command, ask }
}
const tick = () => new Promise(r => setTimeout(r, 40))

for (const surface of ["desktop", "terminal"] as const) {
  test(`a waiting call gets the result, each answer saves at once, no words leak: ${surface}`, async ($: any, on: any) => {
    const p = await setup($, on, surface)
    expect(p.did.ran.length).toBe(0) // no project code when a session starts
    const call = p.ask()
    await tick()
    expect(await p.shows(/Which storage/)).toBe(true)
    expect(p.did.ran.map(args => args[0])).toEqual(["load", "state"]) // the map is not read
    await p.press("o-storage-file")
    expect(await p.shows(/Example: books.json/)).toBe(true)
    await p.type("n-storage", "my secret words")
    await p.press("answer")
    expect(p.did.saves).toEqual([{ revision: "r1", answers: [{ id: "storage", answer: "file", note: "my secret words" }] }])
    expect(await p.shows(/Which shelf/)).toBe(true)
    await p.press("o-shelf-custom")
    expect(Boolean(await p.ui.find({ key: "answer" }))).toBe(false) // "Something else" needs words
    await p.type("n-shelf", "A second shelf")
    await p.press("answer")
    const got: any = await call
    expect(got.result).toBe(`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`)
    expect(p.did.prompts).toEqual([])
    await p.ui.unmount()
  })

  test(`without a waiting call the last answer starts a turn: ${surface}`, async ($: any, on: any) => {
    const p = await setup($, on, surface)
    await p.command()
    await p.press("o-storage-sqlite")
    await p.type("n-storage", "my secret words")
    await p.press("answer")
    expect(p.did.prompts).toEqual([])
    await p.press("o-shelf-file")
    await p.press("answer")
    expect(p.did.prompts).toEqual([`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`])
    expect(await p.shows(/If nothing happens, send any message/)).toBe(true)
    await p.ui.unmount()
  })
}

test("when the person stopped the turn that waited, the last answer starts a new one", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { isStopped: true })
  p.ask().catch(() => {}) // the stopped call never gets a result
  await tick()
  for (const id of ["storage", "shelf"]) { await p.press(`o-${id}-file`); await p.press("answer") }
  expect(p.did.prompts).toEqual([`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`])
  await p.ui.unmount()
})

test("Later keeps the saved answer and says what is still open", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  const call = p.ask()
  await tick()
  await p.press("o-storage-file")
  await p.press("answer")
  await p.press("later")
  expect(((await call) as any).result).toBe(`Answers saved in ${BRIEF}: storage. Still open: shelf. Read the brief again and go on.`)
  expect(p.did.saves.length).toBe(1)
  await p.ui.unmount()
})

test("Back changes an answer that this panel saved, and says so to the brief", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  await p.press("back")
  await p.press("o-storage-sqlite")
  await p.press("answer")
  expect(p.did.saves[1]).toEqual({ revision: "r2", answers: [{ id: "storage", answer: "sqlite", change: true }] })
  expect(await p.shows(/Which shelf/)).toBe(true)
  await p.ui.unmount()
})

test("a brief that changed under the panel saves nothing, shows it again and keeps the pick", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { answers: [{ root: "/project", problem: "Brief changed. Reload before choosing." }] })
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  expect(await p.shows(/Not saved: the brief changed/)).toBe(true)
  await p.press("answer")
  expect(p.did.saves.length).toBe(2)
  expect(await p.shows(/Which shelf/)).toBe(true)
  await p.ui.unmount()
})

test("answers that this panel saved are not forgotten when the brief changes", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  p.settle("other") // someone else writes to the brief
  p.did.saves.length = 0
  await p.command()
  expect(await p.shows(/Which shelf/)).toBe(true)
  await p.press("later")
  expect(p.did.prompts).toEqual([`Answers saved in ${BRIEF}: storage. Still open: shelf. Read the brief again and go on.`])
  await p.ui.unmount()
})

test("a save that cannot run says so, and the button comes back", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { onAnswer: async () => { throw new Error("no node here") } })
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  expect(await p.shows(/Not saved\. Joycraft did not run/)).toBe(true)
  expect(Boolean(await p.ui.find({ key: "answer" }))).toBe(true)
  await p.ui.unmount()
})

test("while an answer saves nothing closes, and a new question waits its turn", async ($: any, on: any) => {
  let go = () => {}
  const p = await setup($, on, "desktop", { onAnswer: () => new Promise<void>(accept => { go = accept }) })
  await p.command()
  await p.press("o-storage-file")
  const saving = p.press("answer")
  await tick()
  expect(Boolean(await p.ui.find({ key: "later" }))).toBe(false)
  const other = p.ask("joycraft/features/other/brief.md")
  await tick()
  expect(await p.shows(/reading · question/)).toBe(true)
  go()
  await saving
  await p.press("o-shelf-file")
  const last = p.press("answer")
  await tick(); go(); await last
  expect(p.did.prompts).toEqual([`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`])
  expect(await p.shows(/other · question/)).toBe(true)
  await p.press("later")
  expect(((await other) as any).result).toMatch(/closed the panel without an answer/)
  await p.ui.unmount()
})

test("a second question for the same brief keeps the pick and the note", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.type("n-storage", "half a thought")
  const call = p.ask()
  await tick()
  await p.press("answer")
  expect(p.did.saves[0].answers).toEqual([{ id: "storage", answer: "file", note: "half a thought" }])
  await p.press("later")
  await call
  await p.ui.unmount()
})

test("two calls that wait each get their own result", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  const first = p.ask()
  await tick()
  const second = p.ask("joycraft/features/other/brief.md")
  await tick()
  for (const id of ["storage", "shelf"]) { await p.press(`o-${id}-file`); await p.press("answer") }
  expect(((await second) as any).result).toMatch(/^Answers saved in joycraft\/features\/other\/brief\.md/)
  expect(await p.shows(/reading · question/)).toBe(true)
  await p.press("later")
  expect(((await first) as any).result).toMatch(/closed the panel without an answer/)
  expect(p.did.prompts).toEqual([])
  await p.ui.unmount()
})

test("many options and color codes in the text still draw", async ($: any, on: any) => {
  const options = Array.from({ length: 11 }, (_, i) => ({ value: `v${i}`, label: `Choice ${i}`, description: "**Bold** \u001b[31mred\u001b[0m\u0007" }))
  const p = await setup($, on, "desktop", { question: { options, context: "One\u001b[31m red\ttab\nline" } })
  await p.command()
  expect(await p.shows(/Choice 10/)).toBe(true)
  expect(await p.shows(/^Bold red$/)).toBe(true)
  expect(Boolean(await p.ui.find({ key: "later" }))).toBe(true)
  await p.ui.unmount()
})

test("Later tells the agent once", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  await p.press("later")
  await p.command()
  await p.press("later")
  expect(p.did.prompts.length).toBe(1)
  await p.command()
  await p.press("o-shelf-file")
  await p.press("answer")
  expect(p.did.prompts[1]).toBe(`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`)
  await p.ui.unmount()
})

test("the agent asks about the same brief while an answer saves: the call gets the end", async ($: any, on: any) => {
  let go = () => {}
  const p = await setup($, on, "desktop", { onAnswer: () => new Promise<void>(accept => { go = accept }) })
  await p.command()
  await p.press("o-storage-file")
  const saving = p.press("answer")
  await tick()
  const call = p.ask()
  await tick()
  go(); await saving
  await p.press("o-shelf-file")
  const last = p.press("answer")
  await tick(); go(); await last
  expect(((await call) as any).result).toBe(`Answers saved in ${BRIEF}: storage, shelf. Read the brief again and go on.`)
  expect(p.did.prompts).toEqual([])
  await p.ui.unmount()
})

test("an answer that saves while the brief is read is not asked again", async ($: any, on: any) => {
  let go = () => {}, isSlow = false
  const p = await setup($, on, "desktop", { onLoad: () => (isSlow ? new Promise<void>(accept => { go = accept }) : Promise.resolve()) })
  await p.command()
  await p.press("o-storage-file")
  isSlow = true
  const call = p.ask() // reads the brief with two open questions
  await tick()
  await p.press("answer")
  isSlow = false; go()
  await tick()
  expect(await p.shows(/Which shelf/)).toBe(true)
  await p.press("later")
  expect(((await call) as any).result).toBe(`Answers saved in ${BRIEF}: storage. Still open: shelf. Read the brief again and go on.`)
  await p.ui.unmount()
})

test("a pasted color code does not blank the panel", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.type("n-storage", "red \u001b[31mwords\u009b")
  await p.press("answer")
  expect(p.did.saves[0].answers[0].note).toBe("red words")
  await $.command.run({ command: "council", args: "nope \u001b[31mred" })
  expect(await p.shows(/No saved council is named "nope"/)).toBe(true)
  await p.ui.unmount()
})

test("a session that moves to another folder still gets its answer", async ($: any, on: any) => {
  let root = "/project"
  const p = await setup($, on, "desktop", { root: () => root })
  await p.command()
  root = "/project/apps"
  const call = p.ask()
  await tick()
  for (const id of ["storage", "shelf"]) { await p.press(`o-${id}-file`); await p.press("answer") }
  expect(((await call) as any).result).toMatch(/storage, shelf\. Read the brief again/)
  await p.ui.unmount()
})

test("a brief that cannot be read for a moment keeps the pick and the note", async ($: any, on: any) => {
  const more: any = {}
  const p = await setup($, on, "desktop", more)
  await p.command()
  await p.press("o-storage-file")
  await p.type("n-storage", "half a thought")
  more.state = { root: "/project", briefs: [], councils: [], problems: [{ brief: BRIEF, problem: "Malformed decisions JSON" }] }
  more.load = { root: "/project", problem: "Malformed decisions JSON" }
  await p.command()
  expect(await p.shows(/This brief cannot be read now/)).toBe(true)
  delete more.state; delete more.load
  await p.command()
  expect(Boolean(await p.ui.find({ type: "Text", text: /cannot be read/ }))).toBe(false)
  await p.press("answer")
  expect(p.did.saves[0].answers).toEqual([{ id: "storage", answer: "file", note: "half a thought" }])
  await p.ui.unmount()
})

test("a call that waits ends when its brief is settled in another place", async ($: any, on: any) => {
  const more: any = {}
  const p = await setup($, on, "desktop", more)
  const call = p.ask()
  await tick()
  more.state = { root: "/project", briefs: [], councils: [], problems: [] }
  more.load = { root: "/project", brief: BRIEF, revision: "r9", questions: [] }
  await p.command()
  expect(((await call) as any).result).toBe(`The questions in ${BRIEF} are answered. Read the brief again and go on.`)
  expect(p.did.prompts).toEqual([])
  await p.ui.unmount()
})

test("another project shows its own state, not a question that nobody began", async ($: any, on: any) => {
  const state: any = { root: "/project", briefs: [{ brief: BRIEF, revision: "r1", questions: [q("storage")] }], problems: [], councils: [] }
  const p = await setup($, on, "desktop", { state })
  await p.command()
  expect(await p.shows(/Which storage/)).toBe(true)
  delete state.root; state.briefs = []; state.problem = "There is no folder typo in /project."
  await $.command.run({ command: "joycraft", args: "typo" })
  expect(await p.shows(/There is no folder typo/)).toBe(true)
  expect(Boolean(await p.ui.find({ type: "Text", text: /Which storage/ }))).toBe(false)
  await p.press("tab-map")
  expect(await p.shows(/There is no folder typo/)).toBe(true)
  expect(p.did.ran.some(args => args[0] === "map")).toBe(false)
  await p.ui.unmount()
})

test("a question that the person began stays, under the other project's problem", async ($: any, on: any) => {
  const state: any = { root: "/project", briefs: [{ brief: BRIEF, revision: "r1", questions: [q("storage")] }], problems: [], councils: [] }
  const p = await setup($, on, "desktop", { state })
  await p.command()
  await p.press("o-storage-file")
  delete state.root; state.briefs = []; state.problem = "There is no folder typo in /project."
  await $.command.run({ command: "joycraft", args: "typo" })
  expect(await p.shows(/There is no folder typo/)).toBe(true)
  expect(await p.shows(/project · reading · question/)).toBe(true)
  await p.ui.unmount()
})

test("the agent hears a saved answer when the rest was settled in another place", async ($: any, on: any) => {
  const load: any = { value: undefined }
  const p = await setup($, on, "desktop", { get load() { return load.value } })
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  p.settle("shelf")
  load.value = { root: "/project", brief: BRIEF, revision: "r9", questions: [] }
  await p.command()
  await tick(); await tick()
  expect(p.did.prompts).toEqual([`Answers saved in ${BRIEF}: storage. Read the brief again and go on.`])
  await p.ui.unmount()
})

test("an answer changed after Later is told again", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  await p.press("later")
  await p.command()
  await p.press("back")
  await p.press("o-storage-sqlite")
  await p.press("answer")
  await p.press("later")
  expect(p.did.saves.length).toBe(2)
  expect(p.did.prompts.length).toBe(2)
  await p.ui.unmount()
})

test("a brief outside the features folder stays when the panel opens again", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { state: { root: "/project", briefs: [], problems: [], councils: [] } })
  const call = p.ask("docs/old/brief.md")
  await tick()
  await p.press("later")
  await call
  await p.command()
  expect(await p.shows(/old · question/)).toBe(true)
  await p.ui.unmount()
})

test("a brief that cannot be read is named", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { state: { root: "/project", briefs: [], councils: [], problems: [{ brief: "joycraft/features/bad/brief.md", problem: "Malformed decisions JSON." }] } })
  await p.command()
  expect(await p.shows(/bad\/brief\.md cannot be read.*Malformed decisions JSON/)).toBe(true)
  await p.ui.unmount()
})

test("a save that fails keeps the question, the words and the button", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { answers: [{ root: "/project", problem: "Another answer writer is active." }] })
  await p.command()
  await p.press("o-storage-file")
  await p.press("answer")
  expect(await p.shows(/Not saved. Another answer writer is active/)).toBe(true)
  expect(Boolean(await p.ui.find({ key: "answer" }))).toBe(true)
  await p.ui.unmount()
})

test("Start sends one message with the command and the person's words", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await $.tool.run({ tool: "mcp__joycraft__open_panel", tab: "councils" })
  expect(p.did.opened).toBe(1)
  expect(await p.shows(/Three reviewers/)).toBe(true)
  expect(Boolean(await p.ui.find({ key: "council-start" }))).toBe(false)
  await p.press("c-release-panel")
  expect(await p.shows(/skeptic, high effort/)).toBe(true)
  await p.type("council-words", "Only the login page")
  await p.press("council-start")
  expect(p.did.prompts.length).toBe(1)
  expect(p.did.prompts[0]).toContain("council.mjs prepare --saved release-panel --host claude")
  expect(p.did.prompts[0]).toContain("Different this time: Only the login page")
  expect(await p.shows(/was sent to the agent/)).toBe(true)
  expect(Boolean(await p.ui.find({ key: "council-start" }))).toBe(false) // a second press cannot start it twice
  await p.ui.unmount()
})

for (const [name, state, tab, words] of [
  ["nothing waits", { root: "/project", briefs: [], problems: [], councils: [] }, "questions", /Nothing needs you/],
  ["no council", { root: "/project", briefs: [], problems: [], councils: [] }, "councils", /save this council/],
  ["no Joycraft", { problem: "No Joycraft in this folder." }, "questions", /No Joycraft in this folder/],
  ["an old Joycraft", { root: "/project", briefs: [], problems: [], councils: [], councilProblem: "This project has an older Joycraft." }, "councils", /older Joycraft/],
] as const) {
  test(`says so when there is ${name}`, async ($: any, on: any) => {
    const p = await setup($, on, "desktop", { state })
    await p.command()
    await p.press(`tab-${tab}`)
    expect(await p.shows(words)).toBe(true)
    await p.ui.unmount()
  })
}

test("/joycraft with a folder shows the project in it", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await $.command.run({ command: "joycraft", args: "projects/app" })
  expect(p.did.ran[0]).toEqual(["state", "/project", "projects/app"])
  await p.ui.unmount()
})

test("/council starts a saved council with the person's words, without the panel", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  const got: any = await $.command.run({ command: "council", args: "release-panel only the login page" })
  expect(got.text).toMatch(/Starting release-panel/)
  await tick()
  expect(p.did.opened).toBe(0)
  expect(p.did.prompts.length).toBe(1)
  expect(p.did.prompts[0]).toContain("council.mjs prepare --saved release-panel --host claude")
  expect(p.did.prompts[0]).toContain("Different this time: only the login page")
  await p.ui.unmount()
})

test("/council with a name that is not saved starts nothing and keeps the words", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  const got: any = await $.command.run({ command: "council", args: "four versions of the page" })
  expect(got.text).toMatch(/Saved councils: release-panel/)
  expect(p.did.prompts).toEqual([])
  expect(await p.shows(/No saved council is named "four"/)).toBe(true)
  await p.press("council-start")
  expect(p.did.prompts[0]).toContain("Different this time: four versions of the page")
  await p.ui.unmount()
})

test("a saved tournament says how it ends", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { state: { root: "/project", briefs: [], problems: [], councils: [{ ...COUNCIL, name: "page-cup", stage: "build", contestants: 4 }] } })
  await $.command.run({ command: "council", args: "page-cup a settings page" })
  await tick()
  expect(p.did.prompts[0]).toMatch(/It is a tournament/)
  await p.ui.unmount()
})

for (const surface of ["desktop", "terminal"] as const) {
  test(`the map shows what agents read and when, and one page: ${surface}`, async ($: any, on: any) => {
    const p = await setup($, on, surface)
    await p.command()
    expect(p.did.ran.some(args => args[0] === "map")).toBe(false) // read only when the tab opens
    await p.press("tab-map")
    expect(await p.shows(/When: Changing prices/)).toBe(true)
    expect(await p.shows(/Records/)).toBe(true)
    expect(await p.shows(/1 to check/)).toBe(true)
    expect(await p.shows(/^ctx\/untitled\.md$/)).toBe(true)
    expect(await p.shows(/This page is not there/)).toBe(true)
    expect(await p.shows(/docs\/loose.md: Nothing links to it/)).toBe(true)
    await p.press("m-ctx/billing.md")
    expect(await p.shows(/Line 4: Links to old.md/)).toBe(true)
    expect(p.did.ran.at(-1)).toEqual(["page", "/project", "ctx/billing.md"])
    await p.press("map-tell")
    expect(p.did.prompts[0]).toContain("Check the context page ctx/billing.md")
    expect(p.did.prompts[0]).not.toContain("old.md") // project text does not become an instruction
    await p.press("map-back")
    expect(await p.shows(/What agents read/)).toBe(true)
    await p.ui.unmount()
  })
}

test("words about a page go to the agent, and the panel writes nothing", async ($: any, on: any) => {
  const p = await setup($, on, "desktop")
  await $.tool.run({ tool: "mcp__joycraft__open_panel", tab: "map" })
  await p.press("m-ctx/log.md")
  expect(Boolean(await p.ui.find({ key: "map-tell" }))).toBe(false)
  await p.type("map-words", "The 2025 rows are wrong")
  await p.press("map-tell")
  expect(p.did.prompts).toEqual(["About the context page ctx/log.md: The 2025 rows are wrong\nUse the joycraft-context skill."])
  expect(p.did.saves).toEqual([])
  await p.ui.unmount()
})

test("a project with no map says what to ask for", async ($: any, on: any) => {
  const p = await setup($, on, "desktop", { map: { root: "/project", problem: "This project has no AGENTS.md, so agents get no map." } })
  await p.command()
  await p.press("tab-map")
  expect(await p.shows(/no AGENTS.md/)).toBe(true)
  await p.ui.unmount()
})
