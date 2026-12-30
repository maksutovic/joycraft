import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { Atlas, Board, Council, Option, Page, Question, Sheet, Start, Tab } from '../types'

const PANE = 'joycraft'
const OPEN = { id: PANE, title: 'Joycraft', focus: true, columns: 72, rows: 34 } as const
const sheets = atom({ plugin: 'joycraft', key: 'sheets' } as const, [] as Sheet[], { shape: 'sheets-1' })
const board = atom({ plugin: 'joycraft', key: 'board' } as const, { councils: [] } as Board, { shape: 'board-1' })
const tab = atom({ plugin: 'joycraft', key: 'tab' } as const, 'questions' as Tab, { shape: 'tab-1' })
const start = atom({ plugin: 'joycraft', key: 'start' } as const, { words: '' } as Start, { shape: 'start-1' })
// What the empty Questions tab says after an answer.
const said = atom({ plugin: 'joycraft', key: 'said' } as const, '', { shape: 'said-1' })
// How often a waiting tool call has taken its result: tells save() if one still listens.
const heard = atom({ plugin: 'joycraft', key: 'heard' } as const, 0 as number, { shape: 'heard-1' })

const atlas = atom({ plugin: 'joycraft', key: 'atlas' } as const, { pages: [], others: [], words: '' } as Atlas, { shape: 'atlas-1' })
// One drawing holds 100,000 characters.
const LONGEST = 60_000

// Color codes and control characters: the engine refuses a drawing that holds one.
const CONTROL = /\u001b\[[0-9;?]*[ -/]*[@-~]|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const typed = (value: string) => value.replace(CONTROL, '')
const clean = (_: string, value: unknown) => (typeof value === 'string' ? typed(value) : value)
/** Option text is drawn as it is: take the Markdown marks away. */
const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')

async function bridge($: EngineInterface, args: string[], stdin?: object): Promise<any> {
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/bridge.mjs`, ...args], { cwd: await $.session.root(), ...(stdin ? { stdin: JSON.stringify(stdin) } : {}) })
    try { return JSON.parse(ran.stdout, clean) } catch { return { problem: `Joycraft gave no answer. ${ran.stderr.replace(CONTROL, '').trim().split('\n').at(-1) ?? ''}`.trim() } }
  } catch (error) { return { problem: `Joycraft did not run: ${String(error instanceof Error ? error.message : error).replace(CONTROL, '')}` } }
}

const asSheet = (got: any, here: string, isWaiting = false): Sheet => ({
  root: got.root, brief: got.brief, path: got.root === here ? got.brief : `${got.root}/${got.brief}`, revision: got.revision, isWaiting,
  questions: got.questions.map((q: any): Question => ({
    id: q.id, question: q.question, context: q.context, why: q.why, details: q.details, recommendation: q.recommendation,
    options: q.options.filter((o: Option) => o.value !== 'custom').map(({ value, label, description, example, tradeoff, recommended }: Option) => ({ value, label, description, example, tradeoff, recommended })) })),
  picked: {}, notes: {}, saved: [], at: 0,
})
const isSame = (a: { root?: string; brief: string }, b: { root?: string; brief: string }) => a.root === b.root && a.brief === b.brief
/**
 * The brief as it is now, with what the person did here: picks, notes and the answers that this panel saved.
 * `seen` is the revision on screen when the reading began. A sheet that saved since then is newer than the reading.
 */
const renew = (got: any, here: string, old?: Sheet, seen?: string): Sheet => {
  if (old && (old.isBusy || (seen !== undefined && old.revision !== seen))) return old
  if (old && old.revision === got.revision) return { ...old, notice: undefined }
  const now = asSheet(got, here, old?.isWaiting)
  return old ? { ...now, picked: old.picked, notes: old.notes, saved: old.saved.filter(id => !now.questions.some(q => q.id === id)), told: old.told, isAsked: old.isAsked } : now
}
const stillOpen = (s: Sheet) => s.questions.filter(q => !s.saved.includes(q.id))

const asBoard = (got: any): Board => ({ root: got.root, councils: got.councils ?? [], problem: got.problem, councilProblem: got.councilProblem, unread: got.problems ?? [] })
// By name, not by place: another brief can come to the front while this one saves.
const patch = ($: EngineInterface, one: Sheet, change: (s: Sheet) => Sheet) => update($, sheets, list => list.map(s => (isSame(s, one) ? change(s) : s)))

/** One run of a hook reads one moment of the state until it writes. This gives the sheet as it is now. */
async function live($: EngineInterface, one: { root?: string; brief: string }): Promise<Sheet | undefined> {
  await update($, heard, n => n)
  return (await read($, sheets)).find(s => isSame(s, one))
}

/** Read the project again. What the person already picked for the same brief stays. Gives the briefs that the agent must still hear about. */
async function refresh($: EngineInterface, folder = ''): Promise<Sheet[]> {
  const before = await read($, sheets)
  const here = await $.session.root()
  let got = await bridge($, ['state', here, ...(folder ? [folder] : [])])
  // A session above its projects: stay with the project that the agent last asked about.
  const last = (await read($, board)).root
  if (!got.root && last && !folder) got = await bridge($, ['state', last])
  await update($, board, () => asBoard(got))
  await update($, said, () => '')
  await update($, start, s => ({ ...s, started: undefined, notice: undefined }))
  // The list holds the briefs of the features folder. One that the agent asked about, or that the person began, stays while it is open.
  const isBegun = (s: Sheet) => s.isAsked || s.saved.length > 0 || Object.keys(s.picked).length > 0 || Object.values(s.notes).some(Boolean)
  const found: any[] = (got.briefs ?? []).map((b: any) => ({ ...b, root: got.root }))
  const unread: Sheet[] = []
  for (const s of before.filter(s => isBegun(s) && !found.some(x => isSame(x, s)))) {
    const other = await bridge($, ['load', s.root, s.brief])
    if (other.problem && !/ENOENT|no such file/.test(other.problem)) unread.push({ ...s, notice: `This brief cannot be read now: ${other.problem}` })
    else if (!other.problem && other.questions.length) found.push(other)
  }
  await update($, sheets, list => {
    const was = (x: { root?: string; brief: string }) => before.find(s => isSame(s, x))
    // Not one that was finished while the project was read.
    const now = found.filter(x => !was(x) || list.some(s => isSame(s, x))).map(x => renew(x, here, list.find(s => isSame(s, x)), was(x)?.revision))
    // What came, saved or cannot be read since then stays as it is.
    const rest = list.filter(s => !now.some(x => isSame(x, s))).flatMap(s => (s.isBusy || was(s)?.revision !== s.revision ? [s] : unread.filter(x => isSame(x, s)).map(x => ({ ...s, notice: x.notice }))))
    return [...now, ...rest]
  })
  // The last questions of the others were settled in another place. The agent still has to hear what was saved here.
  const after = await read($, sheets)
  return before.filter(s => isBegun(s) && !found.some(x => isSame(x, s)) && !after.some(x => isSame(x, s)) && (s.isWaiting || s.saved.some(id => !s.told?.includes(id)))).map(s => ({ ...s, questions: [] }))
}
/** A command cannot start a turn while it runs, so call this last. */
const tellAfter = ($: EngineInterface, settled: Sheet[]) => { for (const s of settled) $.clock.after(50, () => void tell($, s)) }

// The wake-up names the brief and the questions. It never holds an answer or a note: the brief does.
const wakeText = (s: Sheet) => {
  const left = stillOpen(s).map(q => q.id)
  if (!s.saved.length) return `The questions in ${s.path} are answered. Read the brief again and go on.`
  return `Answers saved in ${s.path}: ${s.saved.join(', ')}.${left.length ? ` Still open: ${left.join(', ')}.` : ''} Read the brief again and go on.`
}

/** Hand the result to the call that waits, or start a turn when none does. */
async function tell($: EngineInterface, s: Sheet) {
  const text = wakeText(s)
  if (s.isWaiting) {
    const before = await read($, heard)
    await $.ui.close({ id: PANE, value: { root: s.root, brief: s.brief, text } })
    // The person can stop a turn while its call waits here. Then nobody takes the result.
    await $.clock.sleep(1000)
    await update($, heard, n => n)
    if (await read($, heard) !== before) return
  }
  await $.prompt.submit({ text })
}

async function answer($: EngineInterface) {
  const [s] = await read($, sheets)
  const q = s?.questions[s.at]
  if (!s || !q || s.isBusy) return
  await patch($, s, x => ({ ...x, isBusy: true, notice: undefined }))
  const note = s.notes[q.id]?.trim()
  const got = await bridge($, ['answer', s.root, s.brief], { revision: s.revision, answers: [{ id: q.id, answer: s.picked[q.id], ...(note ? { note } : {}), ...(s.saved.includes(q.id) ? { change: true } : {}) }] })
  if (got.problem) {
    const now = /Brief changed/.test(got.problem) ? await bridge($, ['load', s.root, s.brief]) : null
    if (!now || now.problem) return void (await patch($, s, x => ({ ...x, isBusy: false, notice: `Not saved. ${got.problem}` })))
    // Someone else wrote to the brief. Show what is open now and keep the picks for it.
    const here = await $.session.root()
    await patch($, s, x => {
      const fresh = renew(now, here, { ...x, isBusy: false })
      const at = fresh.questions.findIndex(y => y.id === q.id)
      return { ...fresh, isBusy: false, at: Math.max(0, at), notice: at >= 0 ? 'Not saved: the brief changed while this was open. This is the question as it is now. Press Answer again if you still agree.' : 'Not saved: that question was answered in another place. This is what is still open.' }
    })
    const left = await live($, s)
    if (left && !left.questions.length) await finish($, left, 'These questions were answered in another place.')
    return
  }
  // From the sheet as it is now: the agent can ask about this brief while the answer saves.
  await patch($, s, x => {
    const saved = [...new Set([...x.saved, q.id])]
    const isOpen = (i: number) => x.questions[i] !== undefined && !saved.includes(x.questions[i]!.id)
    return { ...x, isBusy: false, notice: undefined, revision: got.revision, saved, told: x.told?.filter(id => id !== q.id), at: isOpen(x.at + 1) ? x.at + 1 : Math.max(0, x.questions.findIndex((_, i) => isOpen(i))) }
  })
  const next = await live($, s)
  if (next && !stillOpen(next).length) await finish($, next, 'Saved. The agent goes on. If nothing happens, send any message.')
}

async function finish($: EngineInterface, s: Sheet, words: string) {
  await update($, sheets, list => list.filter(x => !isSame(x, s)))
  await update($, said, () => words)
  if (s.saved.length || s.isWaiting) await tell($, s)
}

async function later($: EngineInterface) {
  const [s] = await read($, sheets)
  if (s?.isBusy) return
  const before = await read($, heard)
  await $.ui.close({ id: PANE })
  // Say it once: a second Later with nothing new is silent.
  if (!s?.saved.some(id => !s.told?.includes(id))) return
  // A call that waits says it. When none takes it, this starts a turn.
  if (s.isWaiting) await $.clock.sleep(1000)
  await update($, heard, n => n)
  if (!s.isWaiting || await read($, heard) === before) await $.prompt.submit({ text: wakeText(s) })
  await patch($, s, x => ({ ...x, isWaiting: false, told: x.saved }))
}

async function startCouncil($: EngineInterface, c: Council, words: string) {
  const { root } = await read($, board)
  await update($, start, () => ({ words: '', started: c.name }))
  const place = root && root !== await $.session.root() ? ` in ${root}` : ''
  await $.prompt.submit({ text: [
    `Start the saved council "${c.name}"${place}: run \`node .joycraft/runtime/council.mjs prepare --saved ${c.name} --host claude\` with the files, diff or queue that it needs, show the plan, then follow \`next\`.`,
    ...(c.stage === 'build' ? ['It is a tournament: when the versions are built, render them, let the council score them, then show them side by side; I pick before I hear the ranking (`council.mjs check --stage ui` and council.md have the steps).'] : []),
    ...(words.trim() ? [`Different this time: ${words.trim()}`] : [])].join('\n') })
}

/** `/council release-panel only the login page` starts that council. Without a name that is saved, the tab opens. */
async function councilCommand($: EngineInterface, input: string): Promise<string> {
  const args = typed(input)
  const settled = await refresh($)
  const { councils, problem, councilProblem } = await read($, board)
  const [name = '', ...rest] = args.trim().split(/\s+/)
  const named = councils.find(c => c.name === name)
  if (named) {
    tellAfter($, settled)
    // The turn starts right after the command.
    $.clock.after(50, () => void startCouncil($, named, args.trim().slice(name.length).trim()))
    return `Starting ${named.name}. The agent shows the plan first.`
  }
  await update($, tab, () => 'councils' as Tab)
  await update($, start, s => ({ name: councils.length === 1 ? councils[0]!.name : s.name, words: args.trim() || s.words, started: undefined, notice: name && councils.length ? `No saved council is named "${name}". Your words are in the field below: pick a council.` : undefined }))
  const { isPlaced } = await $.ui.open(OPEN)
  tellAfter($, settled)
  const list = councils.length ? `Saved councils: ${councils.map(c => c.name).join(', ')}. Start one with /council <name> <what is different>.` : councilProblem ?? problem ?? 'No saved council yet. After a council that you like, tell the agent: "save this council".'
  return isPlaced && !name ? 'The Joycraft panel is open beside the chat.' : list
}

/** Read the map of the project that the panel shows. */
async function loadMap($: EngineInterface) {
  await update($, atlas, a => ({ ...a, isBusy: true, open: undefined, text: undefined, notice: undefined }))
  const { root, problem } = await read($, board)
  const got = !root && problem ? { problem } : await bridge($, ['map', root ?? await $.session.root()])
  await update($, atlas, a => ({ root: got.root, entry: got.entry, pages: got.pages ?? [], others: got.others ?? [], problem: got.problem, unchecked: got.unchecked, words: a.words }))
}

async function openPage($: EngineInterface, p: Page) {
  const { root } = await read($, atlas)
  await update($, atlas, a => ({ ...a, open: p.path, text: undefined, notice: undefined, words: '' }))
  if (p.missing || p.folder || !root) return
  const got = await bridge($, ['page', root, p.path])
  await update($, atlas, a => (a.open === p.path ? { ...a, text: got.problem ? `This page cannot be shown: ${got.problem}` : got.text } : a))
}

/** The panel changes no page. The agent does, with the project's own rules for it. */
async function tellAboutPage($: EngineInterface, p: Page, words: string) {
  const { root } = await read($, atlas)
  const place = root && root !== await $.session.root() ? ` in ${root}` : ''
  await $.prompt.submit({ text: words.trim()
    ? `About the context page ${p.path}${place}: ${words.trim()}\nUse the joycraft-context skill.`
    : `Check the context page ${p.path}${place}: \`node .joycraft/runtime/cleanup.mjs\` has findings for it. Use the joycraft-cleanup skill for this page only.` })
  await update($, atlas, a => ({ ...a, words: '', notice: 'Sent to the agent. Open the map again to see the change.' }))
}

export const register: Register = on => {
  // Nothing of the project runs here: the panel waits for a press or a call.
  on('session.start', async ($, e, next) => {
    // A save that a restart cut off never comes back.
    await update($, sheets, list => list.map(s => ({ ...s, isBusy: false })))
    await $.tool.register({
      name: 'ask_decisions', isDeferred: false,
      description: 'Ask the person every open decision of a Joycraft brief in the panel beside the chat. It waits, saves each answer to the brief, and says when to read the brief again. Use it for questions that stand alone; questions about a document go on a page with that document.',
      inputSchema: { type: 'object', properties: { brief: { type: 'string', description: 'Path of brief.md' } }, required: ['brief'] },
    })
    await $.tool.register({
      name: 'open_panel', isDeferred: true,
      description: 'Open the Joycraft panel beside the chat when the person asks for it: the waiting questions, the saved councils with a Start button, or the context map with its pages. It does not wait.',
      inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'The project folder, when it is not the folder of this session' }, tab: { type: 'string', enum: ['questions', 'councils', 'map'] } } },
    })
    await $.command.register({ name: 'joycraft', description: 'Open the Joycraft panel: waiting questions, saved councils and the context map', argumentHint: '[project folder]' })
    await $.command.register({ name: 'council', description: 'Start a saved council or tournament by name', argumentHint: '<name> <what is different this time>' })
    return next(e)
  })

  on('tool.run', { tool: 'mcp__joycraft__ask_decisions' }, async ($, e) => {
    const here = await $.session.root()
    const before = await read($, sheets)
    let got = await bridge($, ['load', here, String((e as any).brief)])
    if (got.problem) return { result: `The panel cannot show this brief: ${got.problem}` }
    if (!got.questions.length) return { result: `No open question in ${got.brief}.` }
    // The Councils tab shows the same project.
    const state = await bridge($, ['state', got.root])
    await update($, board, () => asBoard(state))
    const mine = () => live($, got)
    const seen = before.find(s => isSame(s, got))
    // The person finished this brief while it was read.
    if (seen && !await mine()) got = await bridge($, ['load', got.root, got.brief])
    if (got.problem || !got.questions.length) return { result: got.problem ? `The panel cannot show this brief: ${got.problem}` : `The questions in ${seen?.path} are answered. Read the brief again and go on.` }
    await update($, sheets, list => {
      const one = { ...renew(got, here, list.find(s => isSame(s, got)), seen?.revision), isWaiting: true, isAsked: true }
      const others = list.filter(s => !isSame(s, got))
      // Never take away the question that is being saved.
      return others[0]?.isBusy ? [others[0], one, ...others.slice(1)] : [one, ...others]
    })
    await update($, tab, () => 'questions' as Tab)
    let value: { root?: string; brief: string; text?: string } | undefined
    do {
      const closed = await $.ui.open({ ...OPEN, wait: true })
      if (!closed.isPlaced) return { result: 'Nothing here can show the panel. Ask on a decision page or in chat.' }
      value = closed.value as typeof value
      // Another brief is answered, and this one is still open: go on waiting.
    } while (value?.brief && !isSame(value, got) && await mine())
    await update($, heard, n => n + 1)
    const left = await mine()
    if (left) await patch($, left, s => ({ ...s, isWaiting: false, told: s.saved }))
    if (value?.text && isSame(value, got)) return { result: value.text }
    return { result: left?.saved.length ? wakeText(left) : 'The person closed the panel without an answer. Go on with work that needs none. They can open it again with /joycraft.' }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'The Joycraft panel failed. Ask on a decision page or in chat.' }))

  on('tool.run', { tool: 'mcp__joycraft__open_panel' }, async ($, e) => {
    const settled = await refresh($, (e as any).project)
    const asked = (e as any).tab
    await update($, tab, () => (asked === 'councils' || asked === 'map' ? asked : 'questions') as Tab)
    if (asked === 'map') await loadMap($)
    const { isPlaced } = await $.ui.open(OPEN)
    tellAfter($, settled)
    return { result: isPlaced ? 'The Joycraft panel is open.' : 'Nothing here can show the panel.' }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'The Joycraft panel failed to open.' }))

  on('command.run', { command: 'joycraft' }, async ($, e) => {
    const settled = await refresh($, e.args.trim())
    if (!(await read($, sheets)).length && (await read($, board)).councils.length) await update($, tab, () => 'councils' as Tab)
    if (await read($, tab) === 'map') await loadMap($)
    const { isPlaced } = await $.ui.open(OPEN)
    tellAfter($, settled)
    return { text: isPlaced ? 'The Joycraft panel is open beside the chat.' : 'Nothing here can show the panel.' }
  })

  on('command.run', { command: 'council' }, async ($, e) => ({ text: await councilCommand($, e.args) }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown }: any = $.ui.resolve(e)
    const list = await read($, sheets)
    const at = await read($, tab)
    const now = await read($, board)
    const waiting = list.reduce((n, s) => n + stillOpen(s).length, 0)
    const tabButton = (name: Tab, label: string) => <Button key={`tab-${name}`} variant={at === name ? 'primary' : 'secondary'} label={label} onPress={async () => { await update($, tab, () => name); if (name === 'map') await loadMap($) }} />
    const page = (...body: any[]) => (
      <Box flexDirection="column" gap="lg" padding="sm">
        <Box gap="sm">{tabButton('questions', waiting ? `Questions ${waiting}` : 'Questions')}{tabButton('councils', 'Councils')}{tabButton('map', 'Map')}</Box>
        {body}
      </Box>
    )
    const empty = (title: string, words: string) => <Box flexDirection="column" gap="xs"><Text size="title" weight="bold">{title}</Text><Text dimColor>{words}</Text></Box>
    const card = (key: string, isOn: boolean, press: () => unknown, title: string, aside: string | undefined, body: any[], hotkey?: string, mark = isOn ? '● ' : '○ ') => (
      <Button key={key} hotkey={hotkey} plain label={title} onPress={press}>
        <Box flexDirection="column" borderStyle="round" borderColor={isOn ? 'claude' : 'promptBorder'} paddingX="md" paddingY="sm" gap="xs">
          <Box gap="sm"><Text weight="semibold">{`${mark}${title}`}</Text>{aside && <Text color="claude" size="footnote" weight="semibold">{aside}</Text>}</Box>
          {body}
        </Box>
      </Button>
    )

    if (at === 'councils') {
      const s = await read($, start)
      if (!now.councils.length) return page(empty(now.councilProblem || now.problem ? 'No councils to show' : 'No saved council yet',
        now.councilProblem ?? now.problem ?? 'After a council that you like, tell the agent: "save this council". It then waits here with a Start button.'))
      return page(
        <Box flexDirection="column" gap="xs"><Text size="title" weight="bold">Your councils</Text><Text dimColor>Pick one, say what is different this time, and start it.</Text></Box>,
        <Box flexDirection="column" gap="sm">
          {now.councils.map(c => card(`c-${c.name}`, s.name === c.name, () => update($, start, x => ({ ...x, name: c.name, started: undefined, notice: undefined })), c.name, undefined, [
            c.about && <Text>{c.about}</Text>,
            <Text dimColor>{[c.stage === 'build' ? 'Builds versions' : c.stage === 'ui' ? 'Judges versions' : `Reviews ${c.stage === 'spec' ? 'a spec' : 'code'}`, c.contestants && `${c.contestants} versions`, c.bracket && `${c.bracket} bracket`].filter(Boolean).join(' · ')}</Text>,
            ...(s.name === c.name ? [c.question && <Text>{c.question}</Text>, ...(c.members.length ? c.members : ['The agent you are in']).map(m => <Text size="footnote">{`• ${m}`}</Text>)] : []),
          ]))}
        </Box>,
        s.notice && <Text color="error">{s.notice}</Text>,
        s.started && <Text color="claude">{`${s.started} was sent to the agent. It shows the plan in the chat. If nothing happens, send any message.`}</Text>,
        ...now.councils.filter(c => c.name === s.name && !s.started).map(c => (
          <Box flexDirection="column" gap="sm">
            <Input key="council-words" placeholder="What is different this time? For example: only the login page" value={s.words} rows={2} submitLabel="keep"
              onInput={(v: string) => update($, start, x => ({ ...x, words: typed(v) }))} onSubmit={(v: string) => update($, start, x => ({ ...x, words: typed(v) }))} />
            <Box><Button key="council-start" hotkey="s" variant="primary" label={`Start ${c.name}`} onPress={() => startCouncil($, c, s.words)} /></Box>
          </Box>
        )),
      )
    }

    if (at === 'map') {
      const a = await read($, atlas)
      if (a.isBusy) return page(empty('The context map', 'Reading the map and checking its pages…'))
      if (a.problem || !a.entry) return page(empty('No map to show', a.problem ?? 'Press Map again.'))
      const size = (p: Page) => [p.missing ? 'This page is not there' : p.folder ? 'A folder' : `${(p.words ?? 0).toLocaleString('en')} words`, p.changed && `changed ${p.changed}`].filter(Boolean).join(' · ')
      const open = [a.entry, ...a.pages].find(p => p.path === a.open)
      if (open) {
        const text = (a.text ?? '').replace(/^---\n[\s\S]*?\n---\n/, '')
        return page(
          <Box><Button key="map-back" label="Back to the map" onPress={() => update($, atlas, x => ({ ...x, open: undefined, text: undefined, notice: undefined, words: '' }))} /></Box>,
          <Box flexDirection="column" gap="xs">
            <Text size="title" weight="bold">{open.title || open.path}</Text>
            <Text size="footnote" dimColor>{`${open.path} · ${size(open)}`}</Text>
            <Text>{open === a.entry ? 'Agents read this at the start of every session.' : `Agents read this when: ${open.when || 'the row does not say'}`}</Text>
          </Box>,
          open.findings.length ? <Box flexDirection="column" gap="xs">
            <Text weight="semibold">To check</Text>
            {open.findings.map(f => <Text>{`• ${f.line ? `Line ${f.line}: ` : ''}${f.detail}`}</Text>)}
          </Box> : undefined,
          <Input key="map-words" placeholder="Is something wrong or missing? Say it here" value={a.words} rows={2} submitLabel="keep" onInput={(v: string) => update($, atlas, x => ({ ...x, words: typed(v) }))} onSubmit={(v: string) => update($, atlas, x => ({ ...x, words: typed(v) }))} />,
          a.words.trim() || (open.findings.length && !a.notice) ? <Box><Button key="map-tell" variant="primary" label={a.words.trim() ? 'Tell the agent' : 'Ask the agent to check this page'} onPress={() => tellAboutPage($, open, a.words)} /></Box> : undefined,
          a.notice && <Text color="claude">{a.notice}</Text>,
          open.missing || open.folder ? undefined : a.text === undefined ? <Text dimColor>Reading the page…</Text>
            : <Box flexDirection="column" borderStyle="round" borderColor="promptBorder" paddingX="md" paddingY="sm">{Markdown ? <Markdown text={text.slice(0, LONGEST)} /> : <Text>{text.slice(0, LONGEST)}</Text>}</Box>,
          text.length > LONGEST ? <Text dimColor>The rest of this page is too long for the panel. Open the file to read it.</Text> : undefined,
        )
      }
      const pageCard = (p: Page, note: string) => card(`m-${p.path}`, false, () => openPage($, p), p.title || p.path, p.missing ? 'Not there' : p.findings.length ? `${p.findings.length} to check` : undefined,
        [<Text>{note}</Text>, <Text size="footnote" dimColor>{`${p.path} · ${size(p)}`}</Text>], undefined, '')
      const groups = [...new Set(a.pages.map(p => p.group ?? ''))]
      return page(
        <Box flexDirection="column" gap="xs"><Text size="title" weight="bold">What agents read</Text><Text dimColor>Press a page to read it. The panel changes nothing.</Text></Box>,
        <Box flexDirection="column" gap="sm"><Text weight="semibold">In every session</Text>{pageCard(a.entry, 'The rules, the commands and the map itself.')}</Box>,
        a.unchecked ? <Text color="error">{`The pages could not be checked: ${a.unchecked}`}</Text> : undefined,
        a.entry.hasMap === false ? <Text>AGENTS.md has no context map yet. Ask the agent: "set up Joycraft's context map".</Text> : undefined,
        ...groups.map(g => <Box flexDirection="column" gap="sm"><Text weight="semibold">{g || 'When the work needs it'}</Text>{a.pages.filter(p => (p.group ?? '') === g).map(p => pageCard(p, p.when ? `When: ${p.when}` : 'The row does not say when.'))}</Box>),
        a.others.length ? <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{`Outside the map: ${a.others.length} to check`}</Text>
          {a.others.slice(0, 8).map(f => <Text>{`• ${f.path}: ${f.detail}`}</Text>)}
          {a.others.length > 8 ? <Text dimColor>{`And ${a.others.length - 8} more. Ask the agent: "clean up the docs".`}</Text> : undefined}
        </Box> : undefined,
      )
    }

    const s = list[0]
    const q = s?.questions[s.at]
    const unread = (now.unread ?? []).map(u => <Text color="error">{`${u.brief} cannot be read, so its questions do not show (${u.problem}). Ask the agent to repair it.`}</Text>)
    if (!s || !q) return page(empty(now.problem ? 'No questions to show' : unread.length ? 'No other question waits' : 'Nothing needs you', now.problem ?? ((await read($, said)) || 'When the agent has a question for you, it shows here.')), ...unread)
    const chosen = s.picked[q.id]
    const isReady = !s.isBusy && (chosen === 'custom' ? Boolean(s.notes[q.id]?.trim()) : chosen !== undefined)
    const isLast = s.questions.every(x => x.id === q.id || s.saved.includes(x.id))
    const choose = (value: string) => () => patch($, s, x => ({ ...x, picked: { ...x.picked, [q.id]: value } }))
    const write = (v: string) => patch($, s, x => ({ ...x, notes: { ...x.notes, [q.id]: typed(v) } }))
    const prose = (text: string) => (Markdown ? <Markdown text={text} /> : <Text>{text}</Text>)
    const options: Option[] = [...q.options.filter(o => o.recommended), ...q.options.filter(o => !o.recommended), { value: 'custom', label: 'Something else', description: 'Say it in your own words in the note.' }]
    // The project that the person asked for has no question to show. This one is from before.
    const isOther = s.root !== now.root
    return page(
      isOther && now.problem && <Text color="error">{now.problem}</Text>,
      <Box flexDirection="column" gap="xs">
        <Text size="footnote" dimColor>{`${isOther ? `${s.root.split('/').at(-1)} · ` : ''}${s.brief.split('/').at(-2) ?? s.brief} · question ${s.at + 1} of ${s.questions.length}`}</Text>
        <Text size="title" weight="bold">{q.question}</Text>
      </Box>,
      q.context && prose(q.context),
      q.why && prose(q.why),
      <Box flexDirection="column" gap="sm">
        {options.map((o, i) => card(`o-${q.id}-${o.value}`, chosen === o.value, choose(o.value), o.label, o.recommended ? 'Suggested' : undefined, [
          o.description && <Text dimColor>{plain(o.description)}</Text>,
          chosen === o.value && o.example && <Text>{`Example: ${plain(o.example)}`}</Text>,
          chosen === o.value && o.tradeoff && <Text>{`But: ${plain(o.tradeoff)}`}</Text>], i < 9 ? String(i + 1) : undefined))}
      </Box>,
      q.recommendation && <Text dimColor>{`Why the suggested one: ${plain(q.recommendation)}`}</Text>,
      q.details && prose(q.details),
      <Input key={`n-${q.id}`} placeholder={chosen === 'custom' ? 'What do you want instead?' : 'Add a note'} value={s.notes[q.id] ?? ''} rows={2} submitLabel="keep" onInput={write} onSubmit={write} />,
      s.notice && <Text color="error">{s.notice}</Text>,
      <Box gap="sm">
        {isReady && <Button key="answer" hotkey="a" label={isLast ? 'Answer and tell the agent' : 'Answer'} variant="primary" onPress={() => answer($)} />}
        {s.at > 0 && !s.isBusy && <Button key="back" label="Back" onPress={() => patch($, s, x => ({ ...x, at: x.at - 1, notice: undefined }))} />}
        {s.isBusy ? <Text dimColor>Saving…</Text> : <Button key="later" label="Later" role="dismiss" onPress={() => later($)} />}
      </Box>,
      ...unread,
    )
  })
}
