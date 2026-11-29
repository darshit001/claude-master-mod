// The panel's drawing as rows of colored text: the braille map, the tree, the band.
import type { Run, Task } from '../types'
import { masterCost, masterStatus, money, taskCost, totalCost } from './logic'

export type Seg = readonly [text: string, color?: string, bold?: boolean]
export type Line = readonly Seg[]

export const C = {
  opus: '#b392ff', sonnet: '#6db3ff', haiku: '#a3a3ae',
  ok: '#6fd39a', run: '#5fd7e0', fix: '#f2b84b', fail: '#ff6b6b', rev: '#f5f5f7',
  text: '#d6d6dc', dim: '#7a7a86', wire: '#4a4a58', add: '#6fd39a', del: '#ff6b6b', cost: '#e8c872',
} as const
const MARK = { opus: '███', sonnet: '▓▓ ', haiku: '░  ' } as const
const EFFORT = { high: '▮▮▮', medium: '▮▮▯', low: '▮▯▯' } as const
const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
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
const spin = (now: number) => SPIN[Math.floor(now / 90) % SPIN.length]!
const isWorking = (t: Task) => t.status === 'run' || (t.status === 'fix' && t.verb !== null)
const modelColor = (t: Task) => C[t.model]

function icon(t: Task, now: number): Seg {
  if (t.status === 'wait') return ['○', C.dim]
  if (t.status === 'review') return ['◆', C.rev]
  if (t.status === 'done') return ['✓', C.ok]
  if (t.status === 'fail') return ['✗', C.fail]
  if (t.status === 'fix') return [t.verb ? spin(now) : '↺', C.fix]
  return [spin(now), C.run]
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
  const left = 9 + 7 + 7 + 2
  const sum = `total ${money(totalCost(run))}`
  return [
    [['◆ Master ', C.rev, true], [own, C.cost], ['███ ▮▮▮', C.opus], ['  '], [pad(status, Math.max(8, cols - left - 9)), statusColor], [elapsed.padStart(8), C.dim]],
    [['▰'.repeat(Math.min(done, 12)), C.ok], ['▱'.repeat(Math.min(total - done, 12)), C.dim], [` ${done} of ${total} done  `, C.dim], [sum, C.cost, true], ['  '], [pad(run.goal, Math.max(4, cols - 30 - sum.length)), C.dim]],
  ] as Line[]
}

/* ---------- braille map: each character holds 2×4 dots ---------- */
const BIT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]] as const

class Canvas {
  bits: Uint8Array
  color: string[]
  constructor(readonly cols: number, readonly rows: number) {
    this.bits = new Uint8Array(cols * rows)
    this.color = new Array<string>(cols * rows).fill('')
  }
  dot(x: number, y: number, c: string) {
    x = Math.round(x); y = Math.round(y)
    if (x < 0 || y < 0 || x >= this.cols * 2 || y >= this.rows * 4) return
    const i = (y >> 2) * this.cols + (x >> 1)
    this.bits[i]! |= BIT[y & 3]![x & 1]!
    this.color[i] = c
  }
  line(x0: number, y0: number, x1: number, y1: number, c: string) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1
    for (let k = 0; k <= n; k++) this.dot(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, c)
  }
  ring(cx: number, cy: number, r: number, c: string) {
    for (let a = 0; a < 360; a += 4) this.dot(cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180), c)
  }
  disc(cx: number, cy: number, r: number, c: string) {
    for (let y = -Math.ceil(r); y <= Math.ceil(r); y++)
      for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) if (x * x + y * y <= r * r + 1) this.dot(cx + x, cy + y, c)
  }
  lines(): Line[] {
    const out: Line[] = []
    for (let r = 0; r < this.rows; r++) {
      const segs: [string, string][] = []
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c
        const b = this.bits[i]!
        const ch = b ? String.fromCharCode(0x2800 + b) : ' '
        const col = b ? this.color[i]! : C.dim
        const last = segs[segs.length - 1]
        if (last && last[1] === col) last[0] += ch
        else segs.push([ch, col])
      }
      out.push(segs)
    }
    return out
  }
}

function along(pts: readonly (readonly [number, number])[], f: number): [number, number] {
  const segs: number[] = []
  let total = 0
  for (let k = 1; k < pts.length; k++) {
    const l = Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1])
    segs.push(l); total += l
  }
  let d = f * total
  for (let k = 0; k < segs.length; k++) {
    const a = pts[k]!, b = pts[k + 1]!
    if (d <= segs[k]! || k === segs.length - 1) {
      const u = segs[k] ? Math.min(1, d / segs[k]!) : 0
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
    }
    d -= segs[k]!
  }
  return [pts[0]![0], pts[0]![1]]
}

export const MAP_ROWS = 10
/** The map, the agents' names under their rings, and how many agents did not fit. */
export function map(run: Run, now: number, cols: number, motion = true): Line[] {
  const width = Math.min(cols, 64)
  const fit = Math.max(1, Math.floor(width / 7))
  const shown = run.tasks.slice(0, fit)
  const cv = new Canvas(width, MAP_ROWS)
  const W = width * 2
  const MX = Math.round(W / 2), MY = 5, MR = 4.5, BUS = 17, AY = 32, AR = 4
  const slotX = shown.map((_, k) => Math.round(((k + 0.5) * W) / shown.length))
  const path = (k: number) => [[MX, MY + MR + 1], [MX, BUS], [slotX[k]!, BUS], [slotX[k]!, AY - AR - 1]] as const
  const beat = motion && Math.floor(now / 250) % 2 === 0 ? 0.8 : 0

  if (shown.length) cv.line(MX, MY + MR + 1, MX, BUS, C.wire)
  shown.forEach((t, k) => {
    const p = path(k)
    const lit = t.status === 'run' ? modelColor(t) : t.status === 'fix' ? C.fix : C.wire
    for (let s = 2; s < p.length; s++) cv.line(p[s - 1]![0], p[s - 1]![1], p[s]![0], p[s]![1], lit)
    cv.line(p[1]![0], p[1]![1], p[2]![0], p[2]![1], C.wire)
  })
  shown.forEach((t, k) => {
    const x = slotX[k]!
    if (t.status === 'done') return cv.disc(x, AY, AR, modelColor(t))
    if (t.status === 'fail') { cv.ring(x, AY, AR, C.fail); cv.line(x - 2, AY - 2, x + 2, AY + 2, C.fail); cv.line(x - 2, AY + 2, x + 2, AY - 2, C.fail); return }
    const c = t.status === 'fix' ? C.fix : t.status === 'review' ? C.rev : t.status === 'wait' ? C.dim : modelColor(t)
    const working = isWorking(t)
    cv.ring(x, AY, AR + (working ? beat : 0), c)
    if (t.status !== 'wait') cv.dot(x, AY, c)
    if (working && motion) { const a = now / 160; cv.dot(x + (AR + 2.2) * Math.cos(a), AY + (AR + 2.2) * Math.sin(a), c) }
  })
  const status = masterStatus(run)
  if (run.phase === 'done') cv.disc(MX, MY, MR, C.rev)
  else {
    const reviewing = status.startsWith('reviewing') || status === 'final review'
    cv.ring(MX, MY, MR + (reviewing ? beat : 0), status.startsWith('sending') ? C.fix : C.rev)
    cv.dot(MX, MY, C.rev)
    if (run.phase === 'planning' && motion)
      for (let k = 0; k < 3; k++) { const a = now / 250 + k * 2.09; cv.dot(MX + (MR + 2.5) * Math.cos(a), MY + (MR + 2.5) * Math.sin(a), C.opus) }
  }
  if (motion) shown.forEach((t, k) => {
    if (!t.pulse) return
    const f = (now - t.pulse.at) / PULSE_MS
    if (f < 0 || f > 1) return
    const color = t.pulse.kind === 'out' ? modelColor(t) : t.pulse.kind === 'back' ? C.rev : t.pulse.kind === 'sendback' ? C.fix : C.ok
    const [x, y] = along(path(k), t.pulse.kind === 'back' ? 1 - f : f)
    cv.disc(x, y, 1, color)
  })

  // names centered under their rings
  const label: [string, string][] = Array.from({ length: width }, () => [' ', C.dim])
  shown.forEach((t, k) => {
    const color = flashing(t, now) ? C.fix : t.status === 'wait' ? C.dim : t.status === 'done' ? modelColor(t) : t.status === 'fix' ? C.fix : t.status === 'fail' ? C.fail : C.text
    const text = t.tries > 1 && t.status !== 'done' ? `${t.name}↺` : t.name
    const name = [...text].slice(0, 7)
    const start = Math.round(slotX[k]! / 2) - Math.floor(name.length / 2)
    name.forEach((ch, i) => { if (start + i >= 0 && start + i < width) label[start + i] = [ch, color] })
  })
  const labelLine: [string, string][] = []
  for (const [ch, col] of label) {
    const last = labelLine[labelLine.length - 1]
    if (last && last[1] === col) last[0] += ch
    else labelLine.push([ch, col])
  }
  const out = [...cv.lines(), labelLine]
  const more = run.tasks.length - shown.length
  if (more > 0) out.push([[`+${more} more below`, C.dim]])
  return out
}

/* ---------- the tree of agents ---------- */
export function tree(run: Run, now: number, cols: number): Line[] {
  const out: Line[] = []
  const taskW = Math.max(8, Math.min(18, cols - 40))
  run.tasks.forEach((t, i) => {
    const last = i === run.tasks.length - 1
    const stem = last ? '└─ ' : '├─ ', cont = last ? '   ' : '│  '
    const nameColor = flashing(t, now) ? C.fix : t.status === 'wait' ? C.dim : C.text
    const dur = t.status === 'done' && t.startedAt !== null && t.endedAt !== null ? fmt(t.endedAt - t.startedAt).padStart(8) : ''
    const usd = taskCost(run, t)
    out.push([[stem, C.dim], icon(t, now), [' '], [pad(t.name, 7), nameColor, t.status !== 'done' && t.status !== 'wait'],
      [pad(t.agentIds.length ? money(usd) : '', 7), C.cost],
      [pad(t.title, taskW), t.status === 'wait' ? C.dim : C.text], [MARK[t.model], modelColor(t)], [' '], [EFFORT[t.effort], modelColor(t)],
      ['  ' + t.priority, C.dim], [dur, C.dim]])
    const sub = cont + '    '
    if (isWorking(t)) {
      const what = t.file ? (t.verb === 'running' ? t.file : base(t.file)) : ''
      out.push([[sub, C.dim], [(t.verb ?? 'working') + ' ', C.dim], [pad(tail(what, Math.max(6, cols - 26)), Math.max(6, cols - 26)), C.text],
        ...(t.adds || t.dels ? [['+' + t.adds, C.add] as Seg, [' '] as Seg, ['−' + t.dels, C.del] as Seg] : [])])
    }
    if (t.status === 'review') out.push([[sub, C.dim], ['◆ Master is checking', C.rev]])
    if ((t.status === 'fix' || t.status === 'fail') && t.note)
      out.push([[sub, C.dim], [t.status === 'fail' ? `✗ gave up after ${t.tries}: ` : `↑ sent back, try ${t.tries}/3: `, t.status === 'fail' ? C.fail : C.fix], [t.note, C.text]])
    if (t.status === 'done' && t.tries > 1) out.push([[sub, C.dim], [`fixed on try ${t.tries}`, C.dim]])
  })
  return out
}

export function logLines(run: Run, count: number): Line[] {
  return run.log.slice(-count).map((l, i, all) => {
    const latest = i === all.length - 1
    return [['Master › ', latest ? C.rev : C.dim, latest], [l.text, latest ? C.text : C.dim]] as Line
  })
}

/** The whole panel, cut to the rows it has. The tree gives way first, then the log. */
export function panel(run: Run | null, now: number, cols: number, rows: number, motion = true): Line[] {
  if (!run) return [
    [['◆ Master', C.rev, true]], [],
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
  return [...top, ...cut, [], [['─'.repeat(Math.min(cols, 64)), C.wire]], ...logs]
}

/** One line above the prompt, for when the panel is hidden. */
export function band(run: Run, now: number, cols: number): Line {
  const work = run.tasks.filter(t => t.name !== 'Atlas' || run.tasks.length === 1)
  const done = work.filter(t => t.status === 'done').length
  const segs: Seg[] = [['◆ Master ', C.rev, true], [money(totalCost(run)) + '  ', C.cost]]
  if (run.phase === 'planning') segs.push([spin(now) + ' planning ', C.opus], [run.goal, C.dim])
  else if (run.phase === 'awaiting') segs.push([`Plan ready: ${work.length} tasks. `, C.text], ['Type go to start.', C.fix, true])
  else if (run.phase === 'done') segs.push([`Done in ${fmt((run.endedAt ?? now) - run.startedAt)}. `, C.ok], [`${done} approved, ${run.tasks.filter(t => t.tries > 1).length} sent back, ${run.tasks.filter(t => t.status === 'fail').length} failed`, C.dim])
  else {
    segs.push(['▰'.repeat(Math.min(done, 10)), C.ok], ['▱'.repeat(Math.min(Math.max(0, work.length - done), 10)), C.dim], [` ${done}/${work.length}  `, C.dim])
    for (const t of run.tasks) {
      if (t.status === 'review') segs.push(['◆ ' + t.name + ' review  ', C.rev])
      else if (t.status === 'fix' && !t.verb) segs.push(['↺ ' + t.name + ' sent back  ', C.fix])
      else if (isWorking(t)) segs.push([spin(now) + ' ' + t.name + ' ', modelColor(t)], [money(taskCost(run, t)) + ' ', C.cost], [(t.file ? base(t.file) : t.verb ?? '') + '  ', C.dim])
    }
  }
  // keep to the width
  let used = 0
  const out: Seg[] = []
  for (const s of segs) {
    const n = len(s[0])
    if (used + n > cols) { out.push([pad(s[0], Math.max(0, cols - used)), s[1], s[2]]); break }
    out.push(s); used += n
  }
  return out
}
