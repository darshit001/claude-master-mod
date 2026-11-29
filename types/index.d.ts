export type Model = 'opus' | 'sonnet' | 'haiku'
export type Level = 'high' | 'medium' | 'low'
export type Priority = 'P1' | 'P2' | 'P3'
/** What a task is, which picks its oh-my-claudecode agent type. `plan` is Atlas only. */
export type Kind = 'code' | 'ui' | 'test' | 'docs' | 'research' | 'plan'
/** wait: planned, not started. run: working. review: reported, Master checks it.
 *  fix: sent back (waiting for or running its next try). done: approved. fail: gave up. */
export type TaskStatus = 'wait' | 'run' | 'review' | 'fix' | 'done' | 'fail'
export type PulseKind = 'out' | 'back' | 'sendback' | 'ok'

export type Task = {
  name: string
  title: string
  /** What kind of work it is; the mod spawns the matching agent type. */
  kind: Kind
  priority: Priority
  complexity: Level
  model: Model
  effort: Level
  status: TaskStatus
  tries: number
  note: string | null
  verb: string | null
  file: string | null
  adds: number
  dels: number
  files: string[]
  agentId: string | null
  /** Every agent run this task had, one per try: its cost is theirs summed. */
  agentIds: string[]
  /** The code-reviewer agent currently on this task, if any. */
  reviewId: string | null
  /** Every reviewer run this task had: their cost is summed too. */
  reviewIds: string[]
  startedAt: number | null
  endedAt: number | null
  pulse: { at: number; kind: PulseKind } | null
}

/** idle: no run. planning: Master is planning. awaiting: plan shown, waiting for "go".
 *  running: agents at work. done: Master reported. stopped: /master stop. */
export type Phase = 'idle' | 'planning' | 'awaiting' | 'running' | 'done' | 'stopped'

export type Run = {
  goal: string
  phase: Phase
  startedAt: number
  endedAt: number | null
  summary: string | null
  log: { at: number; text: string }[]
  tasks: Task[]
  /** The session's cost in US dollars when the run began, and the latest reading. */
  baseUsd: number
  sessionUsd: number
  /** Each agent run's own cost in US dollars, by agent id. */
  costs: Record<string, number>
}

declare module 'claude-code' {
  interface PluginState {
    master: { run: Shaped<Run | null>; tick: number }
  }
}
