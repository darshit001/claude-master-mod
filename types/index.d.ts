export type Model = 'opus' | 'sonnet' | 'haiku'
export type Level = 'high' | 'medium' | 'low'
export type Priority = 'P1' | 'P2' | 'P3'
/** wait: planned, not started. run: working. review: reported, Master checks it.
 *  fix: sent back (waiting for or running its next try). done: approved. fail: gave up. */
export type TaskStatus = 'wait' | 'run' | 'review' | 'fix' | 'done' | 'fail'
export type PulseKind = 'out' | 'back' | 'sendback' | 'ok'

export type Task = {
  name: string
  title: string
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
}

declare module 'claude-code' {
  interface PluginState {
    master: { run: Shaped<Run | null>; tick: number }
  }
}
