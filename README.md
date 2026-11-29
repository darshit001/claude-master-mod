# Master for Claude Code

Type `/master <task>`. Master plans the task, hands each part to its own named agent, reviews the work, and reports back. A live panel beside the chat shows it all as it happens.

![Master running in the terminal: the conversation on the left, and on the right a live panel where Master is crowned at the top with each agent a robot on its own branch, showing names, live cost, model and current file, with Master's updates below](docs/demo.gif)

<sub>A whole run in miniature: Master plans, waits for <code>go</code>, hands each task to a named agent, sends Echo back to add a missing auth check, then finishes. Open <code>mockups/panel-emoji.html</code> in a browser to watch it full size.</sub>

## How a run goes

1. **You start it:** `/master build the jobs page`.
2. **Master plans.** For a big task, the planner agent Atlas writes the plan with the superpowers `writing-plans` skill, on Opus at high effort.
3. **The plan appears** in the panel and the chat: one row per task, each with a name, a priority (P1 to P3) and a complexity.
4. **Master waits.** Type `go` to start, or ask for a change. No agent can start before you type `go`.
5. **Agents work.** Each task's complexity decides its model, and the mod enforces it:

   | Complexity | Model  | Effort |
   |------------|--------|--------|
   | high       | Opus   | high   |
   | medium     | Sonnet | medium |
   | low        | Haiku  | low    |

   Agents use oh-my-claudecode's types (executor, designer, test-engineer, writer, explore) where they're installed, and `general-purpose` otherwise.
6. **Master reviews every report.** If it isn't right, Master sends it back to the same agent without asking you, up to 3 tries. After that it marks the task failed and carries on.
7. **Master reports** in the chat: what each agent did, how many tries it took, and what failed.

`/master` alone opens the panel. `/master stop` ends a run.

## The panel

- **The tree at the top:** Master wears the crown `👑`, and each agent hangs below it as a robot `🤖` on its own branch.
  - **Master:** `🧠` while it plans, `✋` while it waits for your `go`, `🔍` while it reviews, `🏁` when the run is done.
  - **Each agent:** `⏳` waiting, `⚡` working, `🔍` under review, `🔁` sent back, `✅` approved, `❌` failed — the name in its model's color.
  - **The task slides down the branch:** `📨` when Master hands it out, `📦` when the agent reports back, `🔁` when it's sent back to be fixed.
- **The agent rows below** list each agent: its task, the model spelled out (Opus, Sonnet, Haiku), live cost and priority, what it's editing right now with `+added −removed` lines, and any send-back note.
- **Live cost** in US dollars, refreshed every 2 seconds: next to each agent's name (all of its tries added together), next to Master (its own share), and the run's total in the header and the band. These are Claude Code's own estimates, as `/cost` shows them, not your bill.
- **Master's latest updates** sit at the bottom.

When the panel is hidden, a one-line band above the prompt shows the same progress. Claude Code opens a side panel by itself only when the terminal is at least 144 columns wide; `/master` opens it at any width.

## Install

From GitHub, in Claude Code:

```
/plugin install master --marketplace darshit001/claude-master-mod
```

Or from a local copy of this folder:

```
claude plugin marketplace add <path-to-this-folder>
claude plugin install master@master-local
```

After editing the code, run `/reload-plugins`.

## Develop

```
claude plugin validate .
claude plugin test .
```

`mockups/` holds the HTML mockups the design came from.
