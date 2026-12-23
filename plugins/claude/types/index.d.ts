export type Option = { value: string; label: string; description?: string; example?: string; tradeoff?: string; recommended?: boolean }
export type Question = { id: string; question: string; context?: string; why?: string; details?: string; recommendation?: string; options: Option[] }
/** One brief on screen. `saved` holds the IDs that this panel has written to it. */
export type Sheet = {
  /** The brief as the agent should read it: relative in this session's folder, else absolute. */
  path: string; root: string; brief: string; revision: string; questions: Question[]
  picked: Record<string, string>; notes: Record<string, string>; saved: string[]
  /** The saved IDs that the agent has heard of. */
  told?: string[]
  /** The agent asked about this brief. */
  isAsked?: boolean
  at: number; isWaiting: boolean; isBusy?: boolean; notice?: string
}
export type Council = { name: string; about?: string; stage: string; question?: string; members: string[]; contestants?: number; bracket?: string; judge?: string }
export type Board = { root?: string; councils: Council[]; problem?: string; councilProblem?: string; unread?: { brief: string; problem: string }[] }
export type Tab = 'questions' | 'councils' | 'map'
export type Start = { name?: string; words: string; started?: string; notice?: string }
export type Finding = { check: string; detail: string; line?: number; fix: string }
export type Page = { path: string; when?: string; group?: string; title?: string; words?: number; changed?: string; missing?: boolean; folder?: boolean; hasMap?: boolean; findings: Finding[] }
/** The Context Map as it was when the person opened the tab. `open` is the page on screen, `text` what it says. */
export type Atlas = { root?: string; entry?: Page; pages: Page[]; others: (Finding & { path: string })[]; problem?: string; unchecked?: string; isBusy?: boolean; open?: string; text?: string; words: string; notice?: string }
declare module 'claude-code' {
  interface PluginState {
    joycraft: { sheets: Shaped<Sheet[]>; board: Shaped<Board>; tab: Shaped<Tab>; start: Shaped<Start>; said: Shaped<string>; heard: Shaped<number>; atlas: Shaped<Atlas> }
  }
}
