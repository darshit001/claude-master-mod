// The panel's drawing as rows of colored text: the command tree, the agent rows, the band.
import type { Run, Task } from '../types'
import { KIND_LABEL, masterCost, masterStatus, money, reviewCost, taskCost, totalCost } from './logic'

export type Seg = readonly [text: string, color?: string, bold?: boolean]
export type Line = readonly Seg[]

export const C = {
  opus: '#b392ff', sonnet: '#6db3ff', haiku: '#a3a3ae',
  ok: '#6fd39a', run: '#5fd7e0', fix: '#f2b84b', fail: '#ff6b6b', rev: '#f5f5f7',
  text: '#d6d6dc', dim: '#7a7a86', wire: '#4a4a58', add: '#6fd39a', del: '#ff6b6b', cost: '#e8c872',
} as const

/* ---------- emoji vocabulary ---------- */
const ROBOT = '🤖'
const CROWN = '👑'
const MODEL_NAME = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' } as const
const STATE = { wait: '⏳', run: '⚡', review: '🔍', fix: '🔁', done: '✅', fail: '❌' } as const
export const PULSE_MS = 900

const len = (s: string) => [...s].length
export const pad = (s: string, n: number) => {
  const a = [...s]
  return a.length > n ? a.slice(0, Math.max(0, n - 1)).join('') + '…' : s + ' '.repeat(n - a.length)
}
const tail = (s: string, n: number) => {
  const a = [...s]
  return a.length > n ? '…' + a.slice(a.length - n + 1).join('') : s
}
const base = (p: string) => p.split('/').pop() ?? p
export const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}
const isWorking = (t: Task) => t.status === 'run' || (t.status === 'fix' && t.verb !== null)
const modelColor = (t: Task) => C[t.model]

/** A terminal draws an emoji two cells wide; a variation selector is invisible. */
const EMOJI = /\p{Extended_Pictographic}/u
const glyphs = (s: string) => [...s].filter(c => c !== '️')
const cells = (s: string) => glyphs(s).reduce((n, c) => n + (EMOJI.test(c) ? 2 : 1), 0)

/** The emoji for a task's state; a sent-back task that is re-running shows the work bolt. */
function stateEmoji(t: Task): string {
  if (t.status === 'fix') return t.verb ? STATE.run : STATE.fix
  return STATE[t.status]
}
/** What Master itself is doing. */
function masterEmoji(run: Run, status: string): string {
  if (run.phase === 'done') return '🏁'
  if (status.startsWith('reviewing') || status === 'final review') return STATE.review
  if (status.startsWith('sending')) return STATE.fix
  if (run.phase === 'planning' || status === 'starting agents') return '🧠'
  if (status === 'waiting for go') return '✋'
  return STATE.run
}
const flashing = (t: Task, now: number) =>
  t.pulse?.kind === 'sendback' && now - t.pulse.at < 1600 && Math.floor(now / 200) % 2 === 0

/* ---------- header ---------- */
export function header(run: Run, now: number, cols: number): Line[] {
  const status = masterStatus(run)
  const statusColor = status === 'done' ? C.ok : status.startsWith('sending') ? C.fix : C.dim
  const work = run.tasks.filter(t => t.name !== 'Atlas' || run.tasks.length === 1)
  const total = Math.max(1, work.length)
  const done = work.filter(t => t.status === 'done').length
  const elapsed = fmt((run.endedAt ?? now) - run.startedAt)
  const own = pad(money(masterCost(run)), 7)
  const sum = `total ${money(totalCost(run))}`
  const prefix = cells(CROWN + ' ') + len('Master ') + 7 + cells(' ' + masterEmoji(run, status) + ' ')
  const statusW = Math.max(8, cols - prefix - 8)
  return [
    [[CROWN + ' ', C.cost], ['Master ', C.rev, true], [own, C.cost], [' ' + masterEmoji(run, status) + ' '], [pad(status, statusW), statusColor], [elapsed.padStart(8), C.dim]],
    [['▰'.repeat(Math.min(done, 12)), C.ok], ['▱'.repeat(Math.min(total - done, 12)), C.dim], [` ${done} of ${total} done  `, C.dim], [sum, C.cost, true], ['  '], [pad(run.goal, Math.max(4, cols - 30 - sum.length)), C.dim]],
  ] as Line[]
}

/* ---------- the command tree: a grid of cells, an emoji two cells wide ---------- */
type Cell = [string, string]
const grid = (rows: number, w: number): Cell[][] =>
  Array.from({ length: rows }, () => Array.from({ length: w }, () => [' ', ''] as Cell))
function put(g: Cell[][], r: number, c: number, text: string, col: string) {
  const w = g[0]!.length
  for (const ch of glyphs(text)) {
    if (c < 0 || c >= w) return
    const wide = EMOJI.test(ch)
    g[r]![c] = [ch, col]
    if (wide && c + 1 < w) g[r]![c + 1] = ['', col]
    c += wide ? 2 : 1
  }
}
const gridRows = (g: Cell[][]): Line[] => g.map(row => {
  const segs: [string, string][] = []
  for (const [ch, col] of row) {
    const last = segs[segs.length - 1]
    if (last && last[1] === col) last[0] += ch
    else segs.push([ch, col])
  }
  return segs.map(([t, c]) => [t, c || C.dim] as Seg)
})

export const MAP_ROWS = 7
/** Master crowned at the top, each agent a robot on its branch, the task sliding down. */
export function map(run: Run, now: number, cols: number, motion = true): Line[] {
  const width = Math.min(cols, 60)
  const MX = Math.floor(width / 2)
  if (!run.tasks.length) {
    const g = grid(1, width)
    put(g, 0, MX - 1, CROWN, C.cost)
    return gridRows(g)
  }
  const fit = Math.max(1, Math.floor(width / 8))
  const shown = run.tasks.slice(0, fit)
  const n = shown.length
  const slotX = shown.map((_, k) => Math.round(((k + 0.5) * width) / n))
  const g = grid(MAP_ROWS, width)

  put(g, 0, MX - 1, CROWN, C.cost)
  put(g, 1, MX, '│', C.wire)
  const lo = Math.min(...slotX, MX), hi = Math.max(...slotX, MX)
  for (let c = lo; c <= hi; c++) put(g, 2, c, '─', C.wire)
  put(g, 2, lo, '┌', C.wire); put(g, 2, hi, '┐', C.wire)
  put(g, 2, MX, lo === MX ? '├' : hi === MX ? '┤' : '┴', C.wire)

  shown.forEach((t, k) => {
    const x = slotX[k]!
    const lit = t.status === 'run' ? modelColor(t) : t.status === 'fix' ? C.fix : C.wire
    put(g, 2, x, x === MX ? '┼' : x === lo ? '┌' : x === hi ? '┐' : '┬', lit)
    put(g, 3, x, '│', lit)
    put(g, 4, x - 1, ROBOT, C.text)
    const nameColor = flashing(t, now) ? C.fix : t.status === 'wait' ? C.dim : modelColor(t)
    const nm = [...t.name].slice(0, 7).join('')
    put(g, 5, x - Math.floor(nm.length / 2), nm, nameColor)
    const usd = taskCost(run, t)
    const badge = stateEmoji(t) + (t.status === 'wait' || !t.agentIds.length ? '' : ' ' + money(usd))
    put(g, 6, x - Math.floor(cells(badge) / 2), badge, t.status === 'wait' ? C.dim : C.cost)
  })

  if (motion) shown.forEach((t, k) => {
    if (!t.pulse) return
    const f = (now - t.pulse.at) / PULSE_MS
    if (f < 0 || f > 1) return
    const emoji = t.pulse.kind === 'out' ? '📨' : t.pulse.kind === 'back' ? '📦' : t.pulse.kind === 'sendback' ? STATE.fix : STATE.done
    const x = slotX[k]!, step = x > MX ? 1 : -1
    const path: [number, number][] = [[1, MX]]
    for (let c = MX; c !== x; c += step) path.push([2, c])
    path.push([2, x], [3, x])
    const frac = t.pulse.kind === 'back' ? 1 - f : f
    const [r, c] = path[Math.min(path.length - 1, Math.floor(frac * path.length))]!
    put(g, r, c - 1, emoji, C.text)
  })
  const out = gridRows(g)
  const more = run.tasks.length - shown.length
  if (more > 0) out.push([[`+${more} more below`, C.dim]])
  return out
}

/* ---------- the agent rows ---------- */
export function tree(run: Run, now: number, cols: number): Line[] {
  const out: Line[] = []
  const taskW = Math.max(6, Math.min(14, cols - 46))
  run.tasks.forEach(t => {
    const nameColor = flashing(t, now) ? C.fix : t.status === 'wait' ? C.dim : modelColor(t)
    const dur = t.status === 'done' && t.startedAt !== null && t.endedAt !== null ? fmt(t.endedAt - t.startedAt).padStart(7) : ''
    const usd = taskCost(run, t)
    out.push([
      [stateEmoji(t) + ' '],
      [pad(t.name, 6), nameColor, isWorking(t)],
      [pad(MODEL_NAME[t.model], 7), modelColor(t)],
      [pad(KIND_LABEL[t.kind], 8), C.dim],
      [pad(t.title, taskW), t.status === 'wait' ? C.dim : C.text],
      [pad(t.agentIds.length ? money(usd) : '', 7), C.cost],
      t.status === 'done' ? [dur, C.dim] : ['  ' + t.priority, C.dim],
    ])
    if (isWorking(t)) {
      const what = t.file ? (t.verb === 'running' ? t.file : base(t.file)) : ''
      out.push([['   📄 ', C.dim], [pad(tail(what, Math.max(6, cols - 26)), Math.max(6, cols - 26)), C.text],
        ...(t.adds || t.dels ? [['+' + t.adds, C.add] as Seg, [' '] as Seg, ['−' + t.dels, C.del] as Seg] : [])])
    }
    if (t.reviewId) {
      const rc = reviewCost(run, t)
      out.push([['   🔍 ', C.dim], ['code-reviewer checking', C.rev], [rc ? '  ' + money(rc) : '', C.cost]])
    } else if (t.status === 'review') out.push([['   🔍 ', C.dim], ['Master is checking', C.rev]])
    if ((t.status === 'fix' || t.status === 'fail') && t.note)
      out.push([['   ' + (t.status === 'fail' ? STATE.fail : STATE.fix) + ' ', C.dim], [t.status === 'fail' ? `gave up after ${t.tries}: ` : `sent back, try ${t.tries}/3: `, t.status === 'fail' ? C.fail : C.fix], [t.note, C.text]])
    if (t.status === 'done' && t.tries > 1) out.push([['      ', C.dim], [`fixed on try ${t.tries}`, C.dim]])
  })
  return out
}

export function logLines(run: Run, count: number): Line[] {
  return run.log.slice(-count).map((l, i, all) => {
    const latest = i === all.length - 1
    return [[CROWN + ' ', latest ? C.rev : C.dim], [l.text, latest ? C.text : C.dim]] as Line
  })
}

/** The whole panel, cut to the rows it has. The rows give way first, then the log. */
export function panel(run: Run | null, now: number, cols: number, rows: number, motion = true): Line[] {
  if (!run) return [
    [[CROWN + ' Master', C.rev, true]], [],
    [['No run yet.', C.text]],
    [['Type ', C.dim], ['/master <task>', C.text], [' to start one.', C.dim]], [],
    [['Master plans it, waits for your go,', C.dim]],
    [['hands each task to a named agent,', C.dim]],
    [['and reviews the work.', C.dim]],
  ]
  const top = [...header(run, now, cols), ...map(run, now, cols, motion), []]
  const logs = logLines(run, 3)
  const body = tree(run, now, cols)
  const room = Math.max(0, rows - top.length - logs.length - 2)
  const cut = body.length > room ? [...body.slice(0, Math.max(0, room - 1)), [[`… ${body.length - room + 1} more rows`, C.dim]] as Line] : body
  return [...top, ...cut, [], [['─'.repeat(Math.min(cols, 60)), C.wire]], ...logs]
}

/** One line above the prompt, for when the panel is hidden. */
export function band(run: Run, now: number, cols: number): Line {
  const work = run.tasks.filter(t => t.name !== 'Atlas' || run.tasks.length === 1)
  const done = work.filter(t => t.status === 'done').length
  const segs: Seg[] = [[CROWN + ' ', C.cost], ['Master ', C.rev, true], [money(totalCost(run)) + '  ', C.cost]]
  if (run.phase === 'planning') segs.push(['🧠 planning ', C.opus], [run.goal, C.dim])
  else if (run.phase === 'awaiting') segs.push([`✋ Plan ready: ${work.length} tasks. `, C.text], ['Type go to start.', C.fix, true])
  else if (run.phase === 'done') segs.push([`🏁 Done in ${fmt((run.endedAt ?? now) - run.startedAt)}. `, C.ok], [`${done} approved, ${run.tasks.filter(t => t.tries > 1).length} sent back, ${run.tasks.filter(t => t.status === 'fail').length} failed`, C.dim])
  else {
    segs.push(['▰'.repeat(Math.min(done, 10)), C.ok], ['▱'.repeat(Math.min(Math.max(0, work.length - done), 10)), C.dim], [` ${done}/${work.length}  `, C.dim])
    for (const t of run.tasks) {
      if (t.status === 'review') segs.push([STATE.review + ' ' + t.name + ' review  ', C.rev])
      else if (t.status === 'fix' && !t.verb) segs.push([STATE.fix + ' ' + t.name + ' sent back  ', C.fix])
      else if (isWorking(t)) segs.push([STATE.run + ' ' + t.name + ' ', modelColor(t)], [money(taskCost(run, t)) + ' ', C.cost], [(t.file ? base(t.file) : t.verb ?? '') + '  ', C.dim])
    }
  }
  // keep to the width, counting an emoji as two cells
  let used = 0
  const out: Seg[] = []
  for (const s of segs) {
    const n = cells(s[0])
    if (used + n > cols) { out.push([pad(s[0], Math.max(0, cols - used)), s[1], s[2]]); break }
    out.push(s); used += n
  }
  return out
}
