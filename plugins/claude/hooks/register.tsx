import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { Board, Council, Option, Question, Sheet, Start, Tab } from '../types'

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

async function bridge($: EngineInterface, args: string[], stdin?: object): Promise<any> {
  const ran = await $.process.run(['node', `${$.plugin.root}/bridge.mjs`, ...args], { cwd: await $.session.root(), ...(stdin ? { stdin: JSON.stringify(stdin) } : {}) })
  try { return JSON.parse(ran.stdout) } catch { return { problem: `Joycraft gave no answer. ${ran.stderr.trim().split('\n').at(-1) ?? ''}`.trim() } }
}

const asSheet = (got: any, here: string, isWaiting = false): Sheet => ({
  root: got.root, brief: got.brief, path: got.root === here ? got.brief : `${got.root}/${got.brief}`, revision: got.revision, isWaiting,
  questions: got.questions.map((q: any): Question => ({
    id: q.id, question: q.question, context: q.context, why: q.why, details: q.details, recommendation: q.recommendation,
    options: q.options.filter((o: Option) => o.value !== 'custom').map(({ value, label, description, example, tradeoff, recommended }: Option) => ({ value, label, description, example, tradeoff, recommended })) })),
  picked: {}, notes: {}, saved: [], at: 0,
})

const asBoard = (got: any): Board => ({ root: got.root, councils: got.councils ?? [], problem: got.problem, councilProblem: got.councilProblem })
const patch = ($: EngineInterface, change: (s: Sheet) => Sheet) => update($, sheets, list => list.map((s, i) => (i ? s : change(s))))

/** Read the project again. What the person already picked for the same brief stays. */
async function refresh($: EngineInterface) {
  const here = await $.session.root()
  let got = await bridge($, ['state', here])
  // A session above its projects: stay with the project that the agent last asked about.
  const last = (await read($, board)).root
  if (!got.root && last) got = await bridge($, ['state', last])
  await update($, board, () => asBoard(got))
  await update($, said, () => '')
  await update($, start, s => ({ ...s, started: undefined }))
  const before = await read($, sheets)
  await update($, sheets, () => (got.briefs ?? []).map((b: any) => before.find(s => s.root === got.root && s.brief === b.brief && s.revision === b.revision) ?? asSheet({ ...b, root: got.root }, here)))
}

// The wake-up names the brief and the questions. It never holds an answer or a note: the brief does.
const wakeText = (s: Sheet) => {
  const left = s.questions.filter(q => !s.saved.includes(q.id)).map(q => q.id)
  if (!s.saved.length) return `The questions in ${s.path} are answered. Read the brief again and go on.`
  return `Answers saved in ${s.path}: ${s.saved.join(', ')}.${left.length ? ` Still open: ${left.join(', ')}.` : ''} Read the brief again and go on.`
}

/** Hand the result to the call that waits, or start a turn when none does. */
async function tell($: EngineInterface, s: Sheet) {
  const text = wakeText(s)
  if (s.isWaiting) {
    const before = await read($, heard)
    await $.ui.close({ id: PANE, value: { text } })
    // The person can stop a turn while its call waits here. Then nobody takes the result.
    await $.clock.sleep(1000)
    if (await read($, heard) !== before) return
  }
  await $.prompt.submit({ text })
}

async function answer($: EngineInterface) {
  const [s] = await read($, sheets)
  const q = s?.questions[s.at]
  if (!s || !q || s.isBusy) return
  await patch($, x => ({ ...x, isBusy: true, notice: undefined }))
  const note = s.notes[q.id]?.trim()
  const got = await bridge($, ['answer', s.root, s.brief], { revision: s.revision, answers: [{ id: q.id, answer: s.picked[q.id], ...(note ? { note } : {}), ...(s.saved.includes(q.id) ? { change: true } : {}) }] })
  if (got.problem) {
    const now = /Brief changed/.test(got.problem) ? await bridge($, ['load', s.root, s.brief]) : null
    if (!now || now.problem) return void (await patch($, x => ({ ...x, isBusy: false, notice: `Not saved. ${got.problem}` })))
    // Someone else wrote to the brief. Show what is open now and keep the picks for it.
    const fresh = asSheet(now, await $.session.root(), s.isWaiting)
    if (!fresh.questions.length) return void (await finish($, { ...s, questions: s.questions.filter(x => s.saved.includes(x.id)) }, 'These questions were answered in another place.'))
    return void (await patch($, () => ({ ...fresh, picked: s.picked, notes: s.notes, at: Math.max(0, fresh.questions.findIndex(x => x.id === q.id)),
      notice: 'Not saved: the brief changed while this was open. This is the question as it is now. Press Answer again if you still agree.' })))
  }
  const next: Sheet = { ...s, isBusy: false, notice: undefined, revision: got.revision, saved: [...new Set([...s.saved, q.id])] }
  const open = next.questions.findIndex(x => !next.saved.includes(x.id))
  if (open < 0) return void (await finish($, next, 'Saved. The agent goes on. If nothing happens, send any message.'))
  await patch($, x => ({ ...next, notes: x.notes, at: next.saved.includes(next.questions[s.at + 1]?.id ?? '') || s.at + 1 >= next.questions.length ? open : s.at + 1 }))
}

async function finish($: EngineInterface, s: Sheet, words: string) {
  await update($, sheets, list => list.slice(1))
  await update($, said, () => words)
  if (s.saved.length || s.isWaiting) await tell($, s)
}

async function later($: EngineInterface) {
  const [s] = await read($, sheets)
  await patch($, x => ({ ...x, isWaiting: false }))
  if (s && !s.isWaiting && s.saved.length) await $.prompt.submit({ text: wakeText(s) })
  await $.ui.close({ id: PANE, ...(s?.isWaiting && s.saved.length ? { value: { text: wakeText(s) } } : {}) })
}

async function startCouncil($: EngineInterface, c: Council) {
  const { root } = await read($, board)
  const { words } = await read($, start)
  await update($, start, () => ({ words: '', started: c.name }))
  const place = root && root !== await $.session.root() ? ` in ${root}` : ''
  await $.prompt.submit({ text: [
    `Start the saved council "${c.name}"${place}: run \`node .joycraft/runtime/council.mjs prepare --saved ${c.name} --host claude\` with the files, diff or queue that it needs, show the plan, then follow \`next\`.`,
    ...(words.trim() ? [`Different this time: ${words.trim()}`] : [])].join('\n') })
}

export const register: Register = on => {
  // Nothing of the project runs here: the panel waits for a press or a call.
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'ask_decisions', isDeferred: false,
      description: 'Ask the person every open decision of a Joycraft brief in the panel beside the chat. It waits, saves each answer to the brief, and says when to read the brief again. Use it for questions that stand alone; questions about a document go on a page with that document.',
      inputSchema: { type: 'object', properties: { brief: { type: 'string', description: 'Path of brief.md' } }, required: ['brief'] },
    })
    await $.tool.register({
      name: 'open_panel', isDeferred: true,
      description: 'Open the Joycraft panel beside the chat when the person asks for it: the waiting questions, or the saved councils with a Start button. It does not wait.',
      inputSchema: { type: 'object', properties: { tab: { type: 'string', enum: ['questions', 'councils'] } } },
    })
    await $.command.register({ name: 'joycraft', description: 'Open the Joycraft panel: waiting questions and saved councils' })
    return next(e)
  })

  on('tool.run', { tool: 'mcp__joycraft__ask_decisions' }, async ($, e) => {
    const here = await $.session.root()
    const got = await bridge($, ['load', here, String((e as any).brief)])
    if (got.problem) return { result: `The panel cannot show this brief: ${got.problem}` }
    if (!got.questions.length) return { result: `No open question in ${got.brief}.` }
    // The Councils tab shows the same project.
    const state = await bridge($, ['state', got.root])
    await update($, board, () => asBoard(state))
    await update($, sheets, list => [asSheet(got, here, true), ...list.filter(s => s.brief !== got.brief || s.root !== got.root).map(s => ({ ...s, isWaiting: false }))])
    await update($, tab, () => 'questions' as Tab)
    const closed = await $.ui.open({ ...OPEN, wait: true })
    await update($, heard, n => n + 1)
    if (!closed.isPlaced) return { result: 'Nothing here can show the panel. Ask on a decision page or in chat.' }
    const value = closed.value as { text?: string } | undefined
    await update($, sheets, list => list.map(s => ({ ...s, isWaiting: false })))
    if (value?.text) return { result: value.text }
    const left = (await read($, sheets)).find(s => s.brief === got.brief)
    return { result: left?.saved.length ? wakeText(left) : 'The person closed the panel without an answer. Go on with work that needs none. They can open it again with /joycraft.' }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'The Joycraft panel failed. Ask on a decision page or in chat.' }))

  on('tool.run', { tool: 'mcp__joycraft__open_panel' }, async ($, e) => {
    await refresh($)
    await update($, tab, () => ((e as any).tab === 'councils' ? 'councils' : 'questions') as Tab)
    const { isPlaced } = await $.ui.open(OPEN)
    return { result: isPlaced ? 'The Joycraft panel is open.' : 'Nothing here can show the panel.' }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'The Joycraft panel failed to open.' }))

  on('command.run', { command: 'joycraft' }, async $ => {
    await refresh($)
    if (!(await read($, sheets)).length && (await read($, board)).councils.length) await update($, tab, () => 'councils' as Tab)
    const { isPlaced } = await $.ui.open(OPEN)
    return { text: isPlaced ? 'The Joycraft panel is open beside the chat.' : 'Nothing here can show the panel.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown }: any = $.ui.resolve(e)
    const list = await read($, sheets)
    const at = await read($, tab)
    const now = await read($, board)
    const waiting = list.reduce((n, s) => n + s.questions.length - s.saved.length, 0)
    const tabButton = (name: Tab, label: string) => <Button key={`tab-${name}`} variant={at === name ? 'primary' : 'secondary'} label={label} onPress={() => update($, tab, () => name)} />
    const page = (...body: any[]) => (
      <Box flexDirection="column" gap="lg" padding="sm">
        <Box gap="sm">{tabButton('questions', waiting ? `Questions ${waiting}` : 'Questions')}{tabButton('councils', 'Councils')}</Box>
        {body}
      </Box>
    )
    const empty = (title: string, words: string) => <Box flexDirection="column" gap="xs"><Text size="title" weight="bold">{title}</Text><Text dimColor>{words}</Text></Box>
    const card = (key: string, isOn: boolean, press: () => unknown, title: string, aside: string | undefined, body: any[], hotkey?: string) => (
      <Button key={key} hotkey={hotkey} plain label={title} onPress={press}>
        <Box flexDirection="column" borderStyle="round" borderColor={isOn ? 'claude' : 'promptBorder'} paddingX="md" paddingY="sm" gap="xs">
          <Box gap="sm"><Text weight="semibold">{`${isOn ? '● ' : '○ '}${title}`}</Text>{aside && <Text color="claude" size="footnote" weight="semibold">{aside}</Text>}</Box>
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
          {now.councils.map(c => card(`c-${c.name}`, s.name === c.name, () => update($, start, x => ({ ...x, name: c.name, started: undefined })), c.name, undefined, [
            c.about && <Text>{c.about}</Text>,
            <Text dimColor>{[c.stage === 'build' ? 'Builds versions' : c.stage === 'ui' ? 'Judges versions' : `Reviews ${c.stage === 'spec' ? 'a spec' : 'code'}`, c.contestants && `${c.contestants} versions`, c.bracket && `${c.bracket} bracket`].filter(Boolean).join(' · ')}</Text>,
            ...(s.name === c.name ? [c.question && <Text>{c.question}</Text>, ...(c.members.length ? c.members : ['The agent you are in']).map(m => <Text size="footnote">{`• ${m}`}</Text>)] : []),
          ]))}
        </Box>,
        s.started && <Text color="claude">{`${s.started} was sent to the agent. It shows the plan in the chat. If nothing happens, send any message.`}</Text>,
        ...now.councils.filter(c => c.name === s.name && !s.started).map(c => (
          <Box flexDirection="column" gap="sm">
            <Input key="council-words" placeholder="What is different this time? For example: only the login page" value={s.words} rows={2} submitLabel="keep"
              onInput={(v: string) => update($, start, x => ({ ...x, words: v }))} onSubmit={(v: string) => update($, start, x => ({ ...x, words: v }))} />
            <Box><Button key="council-start" hotkey="s" variant="primary" label={`Start ${c.name}`} onPress={() => startCouncil($, c)} /></Box>
          </Box>
        )),
      )
    }

    const s = list[0]
    const q = s?.questions[s.at]
    if (!s || !q) return page(empty(now.problem ? 'No questions to show' : 'Nothing needs you', now.problem ?? ((await read($, said)) || 'When the agent has a question for you, it shows here.')))
    const chosen = s.picked[q.id]
    const isReady = !s.isBusy && (chosen === 'custom' ? Boolean(s.notes[q.id]?.trim()) : chosen !== undefined)
    const isLast = s.questions.every(x => x.id === q.id || s.saved.includes(x.id))
    const choose = (value: string) => () => patch($, x => ({ ...x, picked: { ...x.picked, [q.id]: value } }))
    const write = (v: string) => patch($, x => ({ ...x, notes: { ...x.notes, [q.id]: v } }))
    const prose = (text: string) => (Markdown ? <Markdown text={text} /> : <Text>{text}</Text>)
    const options: Option[] = [...q.options.filter(o => o.recommended), ...q.options.filter(o => !o.recommended), { value: 'custom', label: 'Something else', description: 'Say it in your own words in the note.' }]
    return page(
      <Box flexDirection="column" gap="xs">
        <Text size="footnote" dimColor>{`${s.brief.split('/').at(-2) ?? s.brief} · question ${s.at + 1} of ${s.questions.length}`}</Text>
        <Text size="title" weight="bold">{q.question}</Text>
      </Box>,
      q.context && prose(q.context),
      q.why && prose(q.why),
      <Box flexDirection="column" gap="sm">
        {options.map((o, i) => card(`o-${q.id}-${o.value}`, chosen === o.value, choose(o.value), o.label, o.recommended ? 'Suggested' : undefined, [
          o.description && <Text dimColor>{o.description}</Text>,
          chosen === o.value && o.example && <Text>{`Example: ${o.example}`}</Text>,
          chosen === o.value && o.tradeoff && <Text>{`But: ${o.tradeoff}`}</Text>], String(i + 1)))}
      </Box>,
      q.recommendation && <Text dimColor>{`Why the suggested one: ${q.recommendation}`}</Text>,
      q.details && prose(q.details),
      <Input key={`n-${q.id}`} placeholder={chosen === 'custom' ? 'What do you want instead?' : 'Add a note'} value={s.notes[q.id] ?? ''} rows={2} submitLabel="keep" onInput={write} onSubmit={write} />,
      s.notice && <Text color="error">{s.notice}</Text>,
      <Box gap="sm">
        {isReady && <Button key="answer" hotkey="a" label={isLast ? 'Answer and tell the agent' : 'Answer'} variant="primary" onPress={() => answer($)} />}
        {s.at > 0 && <Button key="back" label="Back" onPress={() => patch($, x => ({ ...x, at: x.at - 1, notice: undefined }))} />}
        <Button key="later" label="Later" role="dismiss" onPress={() => later($)} />
      </Box>,
    )
  })
}
