// What a run is and how each event moves it. Pure: no `$`, so it is easy to test.
import type { Kind, Level, Model, Phase, Priority, PulseKind, Run, Task } from '../types'

export const MAX_TRIES = 3
export const PLANNER = 'Atlas'

/** Complexity decides the model and effort; the mod enforces this on every agent. */
export const ROUTE: Record<Level, { model: Model; effort: Level }> = {
  high: { model: 'opus', effort: 'high' },
  medium: { model: 'sonnet', effort: 'medium' },
  low: { model: 'haiku', effort: 'low' },
}

/** A task's kind decides which oh-my-claudecode agent type the mod spawns for it. */
export const AGENT_TYPE: Record<Kind, string> = {
  code: 'oh-my-claudecode:executor',
  ui: 'oh-my-claudecode:designer',
  test: 'oh-my-claudecode:test-engineer',
  docs: 'oh-my-claudecode:writer',
  research: 'oh-my-claudecode:explore',
  plan: 'oh-my-claudecode:planner',
}
/** A short label for the kind, shown in the panel. */
export const KIND_LABEL: Record<Kind, string> = {
  code: 'exec', ui: 'design', test: 'test', docs: 'docs', research: 'explore', plan: 'plan',
}

/** The reserved agent name for a dedicated reviewer: "Review: <TaskName>". */
export const REVIEWER_NAME = 'Review'
export const REVIEWER_TYPE = 'oh-my-claudecode:code-reviewer'
/** A P1 or high-complexity task is reviewed by a code-reviewer agent, not by Master itself. */
export const needsReview = (t: Task) => t.kind !== 'plan' && (t.priority === 'P1' || t.complexity === 'high')

export const isLive = (run: Run | null): run is Run =>
  run !== null && (run.phase === 'planning' || run.phase === 'awaiting' || run.phase === 'running')

const LEVELS: readonly Level[] = ['high', 'medium', 'low']
const PRIORITIES: readonly Priority[] = ['P1', 'P2', 'P3']
export const asLevel = (v: unknown, fallback: Level = 'medium'): Level => {
  const s = String(v ?? '').toLowerCase()
  return (LEVELS as readonly string[]).includes(s) ? (s as Level) : fallback
}
export const asPriority = (v: unknown): Priority => {
  const s = String(v ?? '').toUpperCase()
  return (PRIORITIES as readonly string[]).includes(s) ? (s as Priority) : 'P2'
}
const KINDS: readonly Kind[] = ['code', 'ui', 'test', 'docs', 'research', 'plan']
export const asKind = (v: unknown, fallback: Kind = 'code'): Kind => {
  const s = String(v ?? '').toLowerCase()
  return (KINDS as readonly string[]).includes(s) ? (s as Kind) : fallback
}

/** "Review: Nova" is a dedicated reviewer; its target is the task name. */
export function reviewerTarget(description: string): string | null {
  const p = parseName(description)
  return p && same(p.name, REVIEWER_NAME) ? p.title.trim() : null
}
export const isReviewerDesc = (description: string) => reviewerTarget(description) !== null

/** "Nova: DB schema" → { name: "Nova", title: "DB schema" }. */
export function parseName(description: string): { name: string; title: string } | null {
  const m = /^\s*([A-Za-z][\w-]{0,15})\s*[:\-–—]\s*(.+?)\s*$/.exec(description)
  return m ? { name: m[1]!, title: m[2]! } : null
}

/** A complexity the prompt states, as "complexity: high", for an agent the plan lacks. */
export function complexityIn(prompt: string): Level | null {
  const m = /complexity\s*[:=]\s*(high|medium|low)/i.exec(prompt)
  return m ? (m[1]!.toLowerCase() as Level) : null
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const findTask = (run: Run, name: string) => run.tasks.find(t => same(t.name, name))
export const taskOfAgent = (run: Run, agentId: string) => run.tasks.find(t => t.agentId === agentId)
export const taskOfReviewer = (run: Run, agentId: string) => run.tasks.find(t => t.reviewId === agentId || t.reviewIds.includes(agentId))

function makeTask(name: string, title: string, kind: Kind, complexity: Level, priority: Priority): Task {
  return {
    name, title, kind, priority, complexity, ...ROUTE[complexity],
    status: 'wait', tries: 1, note: null, verb: null, file: null, adds: 0, dels: 0, files: [],
    agentId: null, agentIds: [], reviewId: null, reviewIds: [], startedAt: null, endedAt: null, pulse: null,
  }
}

const log = (run: Run, at: number, text: string): Run => ({ ...run, log: [...run.log, { at, text }].slice(-40) })
const setTask = (run: Run, name: string, fn: (t: Task) => Task): Run => ({
  ...run, tasks: run.tasks.map(t => (same(t.name, name) ? fn(t) : t)),
})
const pulse = (at: number, kind: PulseKind) => ({ at, kind })

export function newRun(goal: string, now: number, sessionUsd = 0): Run {
  return {
    goal, phase: 'planning', startedAt: now, endedAt: null, summary: null, log: [{ at: now, text: 'Planning.' }], tasks: [],
    baseUsd: sessionUsd, sessionUsd, costs: {},
  }
}

/* ---------- cost ---------- */

/** A new reading: the session's total and each agent's own, kept for this run's agents only. */
export function applyCosts(run: Run, sessionUsd: number, agents: Record<string, number>): Run {
  const ids = new Set(run.tasks.flatMap(t => [...t.agentIds, ...t.reviewIds]))
  const costs = { ...run.costs }
  for (const [id, usd] of Object.entries(agents)) if (ids.has(id)) costs[id] = usd
  return { ...run, sessionUsd: Math.max(run.sessionUsd, sessionUsd), costs }
}
export const taskCost = (run: Run, t: Task) => t.agentIds.reduce((n, id) => n + (run.costs[id] ?? 0), 0)
/** What the dedicated reviewer agents spent on this task. */
export const reviewCost = (run: Run, t: Task) => t.reviewIds.reduce((n, id) => n + (run.costs[id] ?? 0), 0)
export const totalCost = (run: Run) => Math.max(0, run.sessionUsd - run.baseUsd)
/** Master's own: the run's total less what its agents spent. */
export const masterCost = (run: Run) => Math.max(0, totalCost(run) - run.tasks.reduce((n, t) => n + taskCost(run, t), 0))
export const money = (usd: number) => (usd >= 100 ? `$${Math.round(usd)}` : usd >= 10 ? `$${usd.toFixed(1)}` : `$${usd.toFixed(2)}`)

export type PlanItem = { name?: unknown; title?: unknown; kind?: unknown; priority?: unknown; complexity?: unknown }

/** Master's plan: the tasks, then wait for "go". */
export function applyPlan(run: Run, items: readonly PlanItem[], now: number): Run {
  const planner = run.tasks.filter(t => same(t.name, PLANNER)).map(t =>
    t.status === 'done' ? t : { ...t, status: 'done' as const, endedAt: now, verb: null, file: null, pulse: pulse(now, 'ok') })
  const used = new Set(planner.map(t => t.name.toLowerCase()))
  const tasks = items.flatMap(item => {
    const name = String(item.name ?? '').trim().slice(0, 16)
    if (!name || used.has(name.toLowerCase())) return []
    used.add(name.toLowerCase())
    const old = findTask(run, name)
    const fresh = makeTask(name, String(item.title ?? name).trim().slice(0, 60), asKind(item.kind), asLevel(item.complexity), asPriority(item.priority))
    return [old ? { ...old, title: fresh.title, kind: fresh.kind, priority: fresh.priority, complexity: fresh.complexity, model: fresh.model, effort: fresh.effort } : fresh]
  })
  return log({ ...run, phase: 'awaiting', tasks: [...planner, ...tasks] }, now, `Plan ready: ${tasks.length} task${tasks.length === 1 ? '' : 's'}. Type go to start.`)
}

export function approve(run: Run, now: number): Run {
  return log({ ...run, phase: 'running' }, now, 'You typed go.')
}

/** An agent starts: a planned task's first try, its next try after a send-back, or one the plan lacks. */
export function onSpawn(run: Run, description: string, prompt: string, agentId: string | null, now: number): Run {
  const parsed = parseName(description)
  if (!parsed || same(parsed.name, REVIEWER_NAME)) return run
  let next = run
  if (!findTask(next, parsed.name)) {
    const isPlanner = same(parsed.name, PLANNER)
    const level = complexityIn(prompt) ?? (isPlanner ? 'high' : 'medium')
    next = { ...next, tasks: [...next.tasks, makeTask(parsed.name, isPlanner ? 'plan' : parsed.title, isPlanner ? 'plan' : 'code', level, isPlanner ? 'P1' : 'P2')] }
  }
  const task = findTask(next, parsed.name)!
  const retry = task.status === 'fix' || task.status === 'review' || task.status === 'done' || task.status === 'fail'
  next = setTask(next, parsed.name, t => ({
    ...t,
    status: retry ? 'fix' : 'run',
    tries: retry ? Math.min(t.tries + (t.status === 'fix' ? 0 : 1), 9) : t.tries,
    agentId: agentId ?? t.agentId,
    agentIds: agentId && !t.agentIds.includes(agentId) ? [...t.agentIds, agentId] : t.agentIds,
    startedAt: t.startedAt ?? now,
    endedAt: null, verb: 'starting', file: null,
    pulse: pulse(now, 'out'),
  }))
  return log(next, now, retry ? `${task.name} started try ${findTask(next, parsed.name)!.tries}.` : `Started ${task.name}.`)
}

const lines = (s: unknown) => (typeof s === 'string' && s.length ? s.split('\n').length : 0)
const VERBS: Record<string, string> = { Read: 'reading', Edit: 'editing', Write: 'writing', NotebookEdit: 'editing', Grep: 'searching', Glob: 'looking in', Bash: 'running', WebFetch: 'reading', WebSearch: 'searching' }

/** A tool call inside an agent: what it is touching now. */
export function onTool(run: Run, agentId: string, tool: string, input: Record<string, unknown>): Run {
  const task = taskOfAgent(run, agentId)
  if (!task) return run
  const verb = VERBS[tool] ?? 'using'
  const target = String(input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.command ?? tool)
  const file = tool === 'Bash' ? target.split('\n')[0]!.slice(0, 60) : target.replace(/\\/g, '/')
  const changes = tool === 'Edit' ? { adds: lines(input.new_string), dels: lines(input.old_string) }
    : tool === 'Write' ? { adds: lines(input.content), dels: 0 } : { adds: 0, dels: 0 }
  const writes = tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit'
  return setTask(run, task.name, t => ({
    ...t, verb, file,
    adds: t.adds + changes.adds, dels: t.dels + changes.dels,
    files: writes && !t.files.includes(file) ? [...t.files, file] : t.files,
  }))
}

/** The agent's report reaches Master, who now reviews it. */
export function onReport(run: Run, agentId: string, status: 'completed' | 'failed' | 'stopped', now: number): Run {
  const task = taskOfAgent(run, agentId)
  if (!task) return run
  const next = setTask(run, task.name, t => ({
    ...t, status: 'review', verb: null, file: null, pulse: pulse(now, 'back'),
    note: status === 'completed' ? t.note : `the agent ${status}`,
  }))
  if (same(task.name, PLANNER)) return log(next, now, 'Atlas handed in the plan.')
  return log(next, now, `${task.name} reported. Reviewing.`)
}

/** Master started a code-reviewer agent on a task. */
export function onReviewerSpawn(run: Run, targetName: string, agentId: string | null, now: number): Run {
  const task = findTask(run, targetName)
  if (!task) return run
  const next = setTask(run, task.name, t => ({
    ...t,
    reviewId: agentId ?? t.reviewId,
    reviewIds: agentId && !t.reviewIds.includes(agentId) ? [...t.reviewIds, agentId] : t.reviewIds,
  }))
  return log(next, now, `code-reviewer is checking ${task.name}.`)
}

/** The code-reviewer reported back; Master now has its findings and records a verdict. */
export function onReviewerReport(run: Run, agentId: string, now: number): Run {
  const task = taskOfReviewer(run, agentId)
  if (!task) return run
  const next = setTask(run, task.name, t => (t.reviewId === agentId ? { ...t, reviewId: null } : t))
  return log(next, now, `Review of ${task.name} is in.`)
}

export type Verdict = 'approved' | 'sent_back' | 'failed'

/** Master's verdict on one task. A send-back past the last try is a failure. */
export function onVerdict(run: Run, name: string, verdict: Verdict, note: string, now: number): Run {
  const task = findTask(run, name)
  if (!task) return run
  const out = verdict === 'sent_back' && task.tries >= MAX_TRIES ? 'failed' : verdict
  const next = setTask(run, task.name, t => ({
    ...t,
    status: out === 'approved' ? 'done' : out === 'failed' ? 'fail' : 'fix',
    note: out === 'approved' ? (t.tries > 1 ? null : t.note) : note || t.note,
    endedAt: out === 'sent_back' ? null : now,
    tries: out === 'sent_back' ? t.tries + 1 : t.tries,
    verb: null, file: null,
    pulse: pulse(now, out === 'approved' ? 'ok' : 'sendback'),
  }))
  const text = out === 'approved' ? `${task.name} approved${task.tries > 1 ? ` on try ${task.tries}` : ''}.`
    : out === 'failed' ? `${task.name} failed${note ? `: ${note}` : ''}.`
    : `${task.name} sent back${note ? `: ${note}` : ''}.`
  return log(next, now, text)
}

export function finish(run: Run, summary: string, now: number): Run {
  return log({ ...run, phase: 'done', endedAt: now, summary }, now, 'All done. Summary in chat.')
}

export function stop(run: Run, now: number): Run {
  return log({ ...run, phase: 'stopped', endedAt: now }, now, 'Stopped.')
}

/** One line for what Master is doing, from the tasks themselves. */
export function masterStatus(run: Run): string {
  const by = (s: Task['status']) => run.tasks.filter(t => t.status === s)
  const phase: Phase = run.phase
  if (phase === 'done') return 'done'
  if (phase === 'stopped') return 'stopped'
  if (phase === 'awaiting') return 'waiting for go'
  const reviewing = by('review')
  if (reviewing.length) return `reviewing ${reviewing.map(t => t.name).join(', ')}`
  const working = [...by('run'), ...run.tasks.filter(t => t.status === 'fix' && t.verb)]
  if (phase === 'planning') return 'planning'
  if (working.length) return `running ${working.length} agent${working.length === 1 ? '' : 's'}`
  if (by('fix').length) return `sending back ${by('fix').map(t => t.name).join(', ')}`
  if (by('wait').length) return 'starting agents'
  return 'final review'
}

export function isMoving(run: Run | null, now: number): boolean {
  if (run === null) return false
  if (run.phase === 'planning' || run.phase === 'awaiting' || run.phase === 'running') return true
  return run.tasks.some(t => t.pulse !== null && now - t.pulse.at < 1500)
}
