import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Run } from '../types'
import { band, panel } from './draw'
import {
  AGENT_TYPE, REVIEWER_TYPE, ROUTE, applyCosts, applyPlan, approve, findTask, finish, isLive, isMoving, isReviewerDesc,
  newRun, onReport, onReviewerReport, onReviewerSpawn, onSpawn, onTool, onVerdict, parseName, reviewerTarget, stop,
  taskOfAgent, taskOfReviewer, type PlanItem, type Verdict,
} from './logic'
import { protocol } from './protocol'

const PANE = 'master'
const TITLE = 'Master'
// Change the tag when Run's fields change: an older stored run is then dropped.
const runAtom = atom({ plugin: 'master', key: 'run' } as const, null, { shape: 'run-3' })
const tickAtom = atom({ plugin: 'master', key: 'tick' } as const, 0)

const TOOL = { plan: 'mcp__master__plan', review: 'mcp__master__review', finish: 'mcp__master__finish' } as const
const BAND_AFTER_DONE_MS = 2 * 60 * 1000
const COST_EVERY_MS = 2000
const COST_AFTER_DONE_MS = 15000

const sessionUsd = async ($: EngineInterface) => {
  try { return (await $.session.usage()).cost?.usd ?? 0 } catch { return 0 }
}

/** Read the session's total and each agent's own cost into the run. */
async function readCosts($: EngineInterface) {
  const agents: Record<string, number> = {}
  for (const a of await $.agent.list()) if (a.cost) agents[a.id] = a.cost.usd
  const usd = await sessionUsd($)
  await update($, runAtom, run => (run ? applyCosts(run, usd, agents) : run))
}

const change = (
  $: EngineInterface,
  fn: (run: Run, now: number) => Run,
) => $.clock.now().then(now => update($, runAtom, run => (run ? fn(run, now) : run)))

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'master',
      description: 'Master plans a task, hands it to named agents, reviews their work. /master stop ends a run',
      argumentHint: '<task> | stop',
    })
    await $.tool.register({
      name: 'plan',
      description: 'Master mode only. Send the plan to the Master panel: one entry per task. Then wait for the person to type go.',
      isDeferred: false,
      inputSchema: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Unique short agent name, such as Nova' },
                title: { type: 'string', description: 'A few words: what the task is' },
                kind: { type: 'string', enum: ['code', 'ui', 'test', 'docs', 'research'], description: 'What the task is, which picks the agent type' },
                priority: { type: 'string', enum: ['P1', 'P2', 'P3'] },
                complexity: { type: 'string', enum: ['high', 'medium', 'low'] },
              },
              required: ['name', 'title', 'kind', 'priority', 'complexity'],
            },
          },
        },
        required: ['tasks'],
      },
    })
    await $.tool.register({
      name: 'review',
      description: 'Master mode only. Record your verdict on an agent\'s work after reviewing it.',
      isDeferred: false,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The agent name from the plan' },
          verdict: { type: 'string', enum: ['approved', 'sent_back', 'failed'] },
          note: { type: 'string', description: 'One line: what was wrong, or what was checked' },
        },
        required: ['name', 'verdict', 'note'],
      },
    })
    await $.tool.register({
      name: 'finish',
      description: 'Master mode only. Close the run once every task is approved or failed.',
      isDeferred: false,
      inputSchema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    })

    // The frame clock: redraws while anything moves, rests otherwise.
    $.clock.every(150, () => {
      void (async () => {
        const now = await $.clock.now()
        if (isMoving(await read($, runAtom), now)) await update($, tickAtom, () => now)
      })()
    })
    // The cost clock: each agent's spend, live while a run goes and a little after.
    $.clock.every(COST_EVERY_MS, () => {
      void (async () => {
        const run = await read($, runAtom)
        if (!run) return
        const now = await $.clock.now()
        const live = run.phase === 'planning' || run.phase === 'awaiting' || run.phase === 'running'
        if (live || (run.endedAt !== null && now - run.endedAt < COST_AFTER_DONE_MS)) await readCosts($)
      })().catch(() => undefined)
    })

    if (isLive(await read($, runAtom))) void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  /* ---------- /master ---------- */
  on('command.run', { command: 'master' }, async ($, e) => {
    const args = e.args.trim()
    const current = await read($, runAtom)
    if (/^(stop|cancel|end)$/i.test(args)) {
      if (!isLive(current)) return { text: 'No Master run to stop.' }
      await change($, stop)
      return { text: 'Master run stopped.', context: ['The person stopped the /master run. Stop starting agents and leave master mode.'] }
    }
    await $.ui.open({ id: PANE, title: TITLE })
    if (!args) return { text: isLive(current) ? 'Master panel opened.' : 'Type /master <task> to start a run.' }
    const now = await $.clock.now()
    const base = await sessionUsd($)
    await update($, runAtom, () => newRun(args, now, base))
    // A command can't submit while it holds the prompt: send the kickoff just after.
    $.clock.after(50, () => { void $.prompt.submit({ text: `Master run: ${args}`, asUser: true }) })
    return { text: `Master is planning: ${args}` }
  })

  /* ---------- the "go" ---------- */
  on('prompt.submit', async ($, e, next) => {
    const run = await read($, runAtom)
    if (run?.phase === 'awaiting' && /^\s*go\b/i.test(e.text)) await change($, approve)
    return next(e)
  })

  /* ---------- Master's rules, only while a run is live ---------- */
  on('prompt.compose', async ($, e, next) => {
    const out = await next(e)
    const run = await read($, runAtom)
    if (!isLive(run)) return out
    return { sections: [...out.sections, { id: 'master:protocol', text: protocol(run), scope: 'session' as const }] }
  })

  /* ---------- agents: hold them until go, set model, effort and agent type ---------- */
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const run = await read($, runAtom)
    if (!isLive(run) || e.agentId) return next(e)
    const desc = String(e.description ?? '')
    // A dedicated reviewer: the mod runs it as the code-reviewer agent on Opus.
    if (isReviewerDesc(desc)) return next({ ...e, model: 'opus', effort: 'high', subagent_type: REVIEWER_TYPE })
    const parsed = parseName(desc)
    if (!parsed) return next(e)
    if (run.phase === 'awaiting') {
      return { deny: 'Master: the plan is waiting for the person. Wait until they type go.' }
    }
    const task = findTask(run, parsed.name)
    const isAtlas = parsed.name.toLowerCase() === 'atlas'
    const level = task?.complexity ?? (isAtlas ? 'high' : undefined)
    if (!level) return next(e)
    const kind = task?.kind ?? (isAtlas ? 'plan' : 'code')
    return next({ ...e, model: ROUTE[level].model, effort: ROUTE[level].effort, subagent_type: AGENT_TYPE[kind] })
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const run = await read($, runAtom)
    if (!isLive(run) || e.parentAgentId) return next(e)
    const target = reviewerTarget(e.description)
    if (target) {
      const res = await next({ ...e, model: 'opus' })
      if (!res.deny) await change($, (r, now) => onReviewerSpawn(r, target, res.agentId ?? null, now))
      return res
    }
    if (!parseName(e.description)) return next(e)
    const task = findTask(run, parseName(e.description)!.name)
    const res = await next(task ? { ...e, model: ROUTE[task.complexity].model } : e)
    if (!res.deny) await change($, (r, now) => onSpawn(r, e.description, e.prompt, res.agentId ?? null, now))
    return res
  })

  on('agent.report', async ($, e, next) => {
    const run = await read($, runAtom)
    if (run && taskOfReviewer(run, e.agentId)) await change($, (r, now) => onReviewerReport(r, e.agentId, now))
    else if (run && taskOfAgent(run, e.agentId)) await change($, (r, now) => onReport(r, e.agentId, e.status, now))
    return next(e)
  })

  /* ---------- what each agent is touching ---------- */
  on('tool.call', async ($, e, next) => {
    if (e.agentId) {
      const run = await read($, runAtom)
      if (isLive(run) && taskOfAgent(run, e.agentId)) {
        const { tool, tool_use_id: _id, agentId, ...input } = e as unknown as Record<string, unknown> & { tool: string; agentId: string }
        await update($, runAtom, r => (r ? onTool(r, agentId, tool, input) : r))
      }
    }
    return next(e)
  })

  /* ---------- Master's own tools ---------- */
  on('tool.run', { tool: TOOL.plan }, async ($, e) => {
    const run = await read($, runAtom)
    if (!isLive(run)) return { result: 'No /master run is active.' }
    const raw = (e as unknown as { tasks?: unknown }).tasks
    const items: PlanItem[] = Array.isArray(raw) ? (raw as PlanItem[]) : []
    if (!items.length) return { result: 'The plan needs at least one task.' }
    await change($, (r, now) => applyPlan(r, items, now))
    $.ui.toast('Master: plan ready. Type go to start.')
    return { result: `Plan shown in the panel (${items.length} tasks). Show it to the person and wait for go.` }
  })

  on('tool.run', { tool: TOOL.review }, async ($, e) => {
    const input = e as { name?: unknown; verdict?: unknown; note?: unknown }
    const run = await read($, runAtom)
    const name = String(input.name ?? '')
    if (!run || !findTask(run, name)) return { result: `No task named ${name} in this run.` }
    const verdict: Verdict = input.verdict === 'approved' || input.verdict === 'failed' ? input.verdict : 'sent_back'
    await change($, (r, now) => onVerdict(r, name, verdict, String(input.note ?? ''), now))
    const after = findTask((await read($, runAtom))!, name)!
    if (after.status === 'fail' && verdict === 'sent_back') return { result: `${name} has had its tries; it is marked failed. Carry on with the others.` }
    return { result: after.status === 'fix' ? `${name} sent back. Start it again now with what to fix (try ${after.tries}).` : `${name}: ${after.status === 'done' ? 'approved' : 'failed'}.` }
  })

  on('tool.run', { tool: TOOL.finish }, async ($, e) => {
    const summary = String((e as { summary?: unknown }).summary ?? '')
    await change($, (r, now) => finish(r, summary, now))
    $.ui.toast('Master: all done. Summary in chat.')
    return { result: 'Run closed. Now give the person the summary.' }
  })

  /* ---------- drawing ---------- */
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const [run, tick] = [await read($, runAtom), await read($, tickAtom)]
    const now = Math.max(tick, await $.clock.now())
    const cols = Math.max(20, e.props.bodyColumns || 48)
    const rows = Math.max(12, (e.props as { scroll?: { bodyRows?: number } }).scroll?.bodyRows ?? e.viewport?.rows ?? 30)
    return (
      <Box flexDirection="column">
        {panel(run, now, cols, rows).map(segs => (
          <Text wrap="truncate-end">
            {segs.length ? segs.map(([text, color, bold]) => <Text color={color} bold={bold === true}>{text}</Text>) : ' '}
          </Text>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const run = await read($, runAtom)
    if (e.props.hasSurvey || !run || run.phase === 'idle' || run.phase === 'stopped') return next(e)
    const now = Math.max(await read($, tickAtom), await $.clock.now())
    if (run.phase === 'done' && now - (run.endedAt ?? now) > BAND_AFTER_DONE_MS) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const cols = Math.max(20, (e.viewport?.columns ?? 100) - 2)
    return (
      <Box>
        <Text wrap="truncate-end">
          {band(run, now, cols).map(([text, color, bold]) => <Text color={color} bold={bold === true}>{text}</Text>)}
        </Text>
      </Box>
    )
  })
}
