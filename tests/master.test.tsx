import { expect, test } from 'claude-code/testing'

import {
  applyCosts, applyPlan, approve, masterCost, masterStatus, money, newRun, onReport, onReviewerReport, onReviewerSpawn,
  onSpawn, onTool, onVerdict, reviewCost, taskCost, totalCost,
} from '../hooks/logic'
import { band, panel } from '../hooks/draw'

const PANE = {
  plugin: 'master',
  component: 'Pane',
  requestId: 'master',
  props: {
    title: 'Master', isFocused: false, bodyColumns: 48, placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 }, view: {},
  },
} as const

const PLAN = [
  { name: 'Nova', title: 'DB schema', kind: 'code', priority: 'P1', complexity: 'high' },
  { name: 'Pixel', title: 'job card UI', kind: 'ui', priority: 'P2', complexity: 'medium' },
  { name: 'Quill', title: 'README', kind: 'docs', priority: 'P3', complexity: 'low' },
]

/* ---------- the run, step by step (pure) ---------- */

test('a whole run: plan, go, work, send back, approve', async () => {
  let run = newRun('build the jobs page', 0)
  run = onSpawn(run, 'Atlas: plan', '', 'a0', 100)
  expect(run.tasks[0]?.model).toBe('opus')
  run = onReport(run, 'a0', 'completed', 900)
  run = applyPlan(run, PLAN, 1000)
  expect(run.phase).toBe('awaiting')
  expect(run.tasks.map(t => `${t.name}:${t.model}:${t.effort}:${t.status}`)).toEqual([
    'Atlas:opus:high:done', 'Nova:opus:high:wait', 'Pixel:sonnet:medium:wait', 'Quill:haiku:low:wait',
  ])
  expect(masterStatus(run)).toBe('waiting for go')

  run = approve(run, 2000)
  run = onSpawn(run, 'Nova: DB schema', '', 'a1', 2100)
  run = onTool(run, 'a1', 'Edit', { file_path: 'C:\\app\\src\\lib\\jobs.ts', old_string: 'a', new_string: 'a\nb\nc' })
  expect(run.tasks[1]).toMatchObject({ status: 'run', verb: 'editing', file: 'C:/app/src/lib/jobs.ts', adds: 3, dels: 1 })

  run = onReport(run, 'a1', 'completed', 3000)
  expect(masterStatus(run)).toBe('reviewing Nova')
  run = onVerdict(run, 'Nova', 'sent_back', 'no auth check', 3100)
  expect(run.tasks[1]).toMatchObject({ status: 'fix', tries: 2, note: 'no auth check' })

  run = onSpawn(run, 'Nova: DB schema', '', 'a2', 3200)
  expect(run.tasks[1]).toMatchObject({ status: 'fix', tries: 2, agentId: 'a2' })
  run = onReport(run, 'a2', 'completed', 4000)
  run = onVerdict(run, 'Nova', 'approved', 'tests pass', 4100)
  expect(run.tasks[1]).toMatchObject({ status: 'done', tries: 2 })
})

test('a third send-back marks the task failed', async () => {
  let run = approve(applyPlan(newRun('x', 0), PLAN.slice(0, 1), 1), 2)
  for (let k = 0; k < 2; k++) {
    run = onSpawn(run, 'Nova: DB schema', '', `a${k}`, 10 + k)
    run = onReport(run, `a${k}`, 'completed', 20 + k)
    run = onVerdict(run, 'Nova', 'sent_back', 'still wrong', 30 + k)
  }
  expect(run.tasks[0]).toMatchObject({ status: 'fix', tries: 3 })
  run = onSpawn(run, 'Nova: DB schema', '', 'a9', 40)
  run = onReport(run, 'a9', 'completed', 41)
  run = onVerdict(run, 'Nova', 'sent_back', 'still wrong', 42)
  expect(run.tasks[0]?.status).toBe('fail')
})

test('the panel and band draw every state inside their width', async () => {
  let run = approve(applyPlan(newRun('build the jobs page', 0), PLAN, 1), 2)
  run = onSpawn(run, 'Nova: DB schema', '', 'a1', 10)
  run = onSpawn(run, 'Pixel: job card UI', '', 'a2', 10)
  run = onReport(run, 'a2', 'completed', 20)
  run = onVerdict(run, 'Pixel', 'sent_back', 'card overflows on mobile', 30)
  for (const now of [10, 300, 900, 31, 5000]) {
    const lines = panel(run, now, 48, 40)
    for (const line of lines) expect([...line.map(s => s[0]).join('')].length).toBeLessThanOrEqual(64)
    const text = lines.map(l => l.map(s => s[0]).join('')).join('\n')
    expect(text).toContain('Nova')
    expect(text).toContain('sent back, try 2/3: card overflows on mobile')
  }
  const line = band(run, 500, 90).map(s => s[0]).join('')
  expect([...line].length).toBeLessThanOrEqual(90)
  expect(line).toContain('Pixel sent back')
})

test('a P1/high task gets a code-reviewer agent whose findings drive the verdict', async () => {
  let run = approve(applyPlan(newRun('x', 0), PLAN.slice(0, 1), 1), 2) // Nova: P1, high
  run = onSpawn(run, 'Nova: DB schema', '', 'a1', 10)
  run = onReport(run, 'a1', 'completed', 20)
  expect(run.tasks[0]?.status).toBe('review')

  run = onReviewerSpawn(run, 'Nova', 'r1', 25)
  expect(run.tasks[0]?.reviewId).toBe('r1')
  const text = panel(run, 26, 56, 40).map(l => l.map(s => s[0]).join('')).join('\n')
  expect(text).toContain('code-reviewer checking')

  run = onReviewerReport(run, 'r1', 30)
  expect(run.tasks[0]?.reviewId).toBe(null)
  expect(run.tasks[0]?.reviewIds).toEqual(['r1'])

  run = onVerdict(run, 'Nova', 'sent_back', 'missing index', 31)
  expect(run.tasks[0]).toMatchObject({ status: 'fix', tries: 2 })

  // the reviewer's own spend counts toward the task and the run
  run = applyCosts(run, 3, { a1: 0.5, r1: 0.2 })
  expect(Math.round(reviewCost(run, run.tasks[0]!) * 100) / 100).toBe(0.2)
  expect(Math.round(taskCost(run, run.tasks[0]!) * 100) / 100).toBe(0.5)
})

/* ---------- through the engine ---------- */

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...a: never[]) => unknown>>[1]
function engine(on: TestOn, seen: { agent: Record<string, unknown>[] }) {
  let clock = 1000
  on('clock.now', () => ({ value: (clock += 50) }))
  on('clock.every', () => ({ deny: 'no frame clock in tests' }))
  on('command.run', () => ({ text: '' }))
  on('command.register', () => ({ value: { command: 'master' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.toast', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', ($, e) => {
    if (e.tool === 'Agent') seen.agent.push(e as unknown as Record<string, unknown>)
    return { result: {} }
  })
}

test('/master holds agents until go, then routes each by complexity', async ($, on) => {
  const seen = { agent: [] as Record<string, unknown>[] }
  engine(on, seen)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'master', args: 'build the jobs page' } as never)

  await $.tool.call({ tool: 'mcp__master__plan', tasks: PLAN } as never)
  const held = await $.tool.call({ tool: 'Agent', description: 'Nova: DB schema', prompt: 'do it', subagent_type: 'general-purpose' } as never)
  expect(String((held as { deny?: string }).deny ?? (held as { text?: string }).text ?? '')).toContain('type go')
  expect(seen.agent.length).toBe(0)

  await $.prompt.submit({ text: 'go' } as never)
  await $.tool.call({ tool: 'Agent', description: 'Nova: DB schema', prompt: 'do it', subagent_type: 'general-purpose', model: 'haiku' } as never)
  await $.tool.call({ tool: 'Agent', description: 'Quill: README', prompt: 'do it', subagent_type: 'general-purpose' } as never)
  expect(seen.agent.map(a => `${a.model}/${a.effort}`)).toEqual(['opus/high', 'haiku/low'])
  expect(seen.agent.map(a => a.subagent_type)).toEqual(['oh-my-claudecode:executor', 'oh-my-claudecode:writer'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Nova/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('the pane invites a run when there is none', async ($, on) => {
  engine(on, { agent: [] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /\/master <task>/ })).toBeTruthy()
  await ui.unmount()
})

test('cost: each agent its own (every try summed), Master the rest, shown beside the name', async () => {
  let run = approve(applyPlan(newRun('x', 0, 1.5), PLAN.slice(0, 2), 1), 2)
  run = onSpawn(run, 'Nova: DB schema', '', 'n1', 10)
  run = onSpawn(run, 'Pixel: job card UI', '', 'p1', 10)
  run = onReport(run, 'n1', 'completed', 20)
  run = onVerdict(run, 'Nova', 'sent_back', 'fix it', 21)
  run = onSpawn(run, 'Nova: DB schema', '', 'n2', 22)
  // the session started this run at $1.50; an agent from another run is ignored
  run = applyCosts(run, 4.0, { n1: 0.8, n2: 0.4, p1: 0.25, other: 9 })
  const nova = run.tasks.find(t => t.name === 'Nova')!
  expect(Math.round((taskCost(run, nova)) * 100) / 100).toBe(1.2)
  expect(Math.round((totalCost(run)) * 100) / 100).toBe(2.5)
  expect(Math.round((masterCost(run)) * 100) / 100).toBe(1.05)
  expect([money(0.004), money(1.2), money(12.34), money(123)]).toEqual(['$0.00', '$1.20', '$12.3', '$123'])

  const rows = panel(run, 30, 48, 40).map(l => l.map(s => s[0]).join(''))
  expect(rows.join('\n')).toContain('👑 Master $1.05')
  expect(rows.join('\n')).toContain('total $2.50')
  // The agent row is the one carrying both the name and a cost.
  const costRow = (name: string) => rows.find(r => r.includes(name) && r.includes('$')) ?? ''
  expect(costRow('Nova')).toContain('$1.20')
  expect(costRow('Pixel')).toContain('$0.25')
  for (const l of panel(run, 30, 48, 40)) expect([...l.map(s => s[0]).join('')].length).toBeLessThanOrEqual(64)
})
