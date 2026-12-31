# The Index

A three-line band above the Claude Code prompt that shows what your session costs, how
close you are to a limit, and where your code stands, without leaving the prompt.

```
● peer | Claude Opus 5.5 high | VS Code | ☼ 50m 💥💥 ◑ 45% 1h2m ◈ 12% 3d4h ⧈ 61% 3d4h
Δ »3 ↑50k ⤒1.5k ⤓48k ↓800 ↯200 ⊙96% ≡+3 -1 ◷ 4.0s $0.12 | Σ ◦2 »5 ↑100k ⤒20k ⤓80k ↓3.0k ↯75 ⊙79% 90% ≡+40 -7 ◷ 1m5s $1.50
□ app | ⎇ feat/x ◻ 1 2 0 ≡ +10 -4 | ↑3 ↓0 ⎇ #42 origin/main ◻ 0 4 0 ≡ +50 -9
```

## Install

```sh
claude plugin marketplace add Alexk413x/marketplace
claude plugin install the-index@alexk413x
```

> **Pre-1.0.** The band runs on function hooks, an early-access Claude Code API that
> changes between releases.

## Features

- **Session at a glance.** See the model, effort, context fill, prompt-cache time left
  and rate limits, so you know when to compact, switch models or slow down. 💥 appears once per compaction,
  manual or automatic, up to three, then reads 💥x4 and up. ◈ is the Fable weekly limit
  and ⧈ the weekly limit for all models, each with its percent used and the time to its
  reset. The band shows the latest reading any open session or your account has. When a
  limit is reset early, the band adds 100 for each reset it saw, so 26% after one reset
  reads 126%, and the colour follows the current 26%. Claude Code reports no early reset,
  so the band infers one when a window's reading drops by 5 points or more.
- **Cost and token telemetry.** See what the last turn and the whole session cost in
  tokens, cache hits, speed and dollars, so expensive turns stand out.
- **Local mode.** When a session runs on a local model, the band shows how busy the
  machine is instead of the cache timer and rate limits. See [Local mode](#local-mode).
- **Git state.** See what your next commit and your next PR hold, so you don't need to
  run `git status` or open GitHub.
- **Tasks.** When the session's task list has open or in-progress tasks, their count
  sits in front of the session name, in the same colour. Hover the name to open the
  session table: its first row, **Tasks**, shows the active task on one line and an
  **Open Task List** button. Click the name to pin the table.
- **Task List pane.** The **Open Task List** button opens a pane on the right with one
  card for each task list in `~/.claude/tasks`: the session's own, its subagents' tasks
  grouped under their names, and lists other sessions or a shared list ID use. The
  **Active** and **Completed** tabs split the cards by whether every task is done. A card
  head shows the agent name, its in-progress and open counts and the active task. Click
  a head to list its tasks, marked ✓ done, ● in progress, ○ pending, ⊘ blocked. The
  search field filters by agent, subagent or task text.
- **Worktrees.** When the session's repo has two or more git worktrees, such as ones
  Claude Code's agents create, the band shows ⑂ and the count, main worktree included,
  after the folder name. A folder that isn't a repo shows none. Hover it to list each
  worktree with its branch
  diff and its diff against the base branch. Click a folder name to open it, or a pushed
  branch to view it on GitHub.
- **Charts on hover.** Hover a section for a chart: context over the last 30 readings,
  daily usage, turn and session scorecards, and commit history with uncommitted
  changes. Click to pin it. When open rows are too large to draw together, the hovered
  row takes priority.
- **Detail pane.** Click ▤ at the end of line 1 to dock a pane beside the transcript, with
  the Context, Usage and Prompts tabs. Context lists each compaction with its before and
  after size, then the system prompt, MCP instructions, memory files, MCP tools by
  server, skills and agents behind the window, largest first, each section summed.
  It also lists the last 500 context readings, 30 to a page.
  Click the Prompts row to open the Prompts tab, which lists each day, then the model
  and effort its turns ran at, then each turn by time and its API calls. Usage shows the totals for the last 7 days, the last 30 days and all time, your
  account's limits, model shares and use by surface, then each month. A month opens to its
  days, a day to its sessions, and a session to one row for each agent, model and effort
  level it used, with tokens, cost and prompts. Click a row to open that session's
  prompts in the Prompts tab. Click ▤ again to close the pane. Claude Code reports no
  per-item figures for built-in tools and single messages, so they show only inside the
  Prompts and System Tools totals, and the per-section figures for the system prompt,
  system tools and MCP instructions are estimates shared by text length.
- **Switch from the band.** Change the model or effort with one click, for the main
  session or a subagent. Each model shows the newest version the band has seen, from
  your sessions and settings, so a new model release needs no plugin update.
- **Subagent view.** Open a subagent's transcript and the band shows that agent's model,
  effort and status.
- **GitHub buttons.** Open the repo, the branch, the commits, your PR or the open PR
  list from the git rows.
- **Copy session values.** Click the title, the session name, the session ID or the
  Remote Control ID in the session table to copy it.
- **Session title.** The session table's first row shows the session's title, the one
  Remote Control and the session list show.

## Local mode

A session is local when `ANTHROPIC_BASE_URL` points at a loopback, private or `.local`
address and the session's model id does not contain `claude`, such as a model that LM
Studio serves. Switch to a Claude model and the band returns to its usual form.

```
peer | Claude qwen4-35b-a3b high | 💥 ◑ 45% 1h2m | ▦ 94% 71° · ▣ 7% 65° · ▥ 59/64G
```

- `▦` is how busy the GPU is, `▣` how busy the CPU is, and `▥` the memory in use out of
  the memory installed. The figures cover the whole machine, not this session alone.
  On a machine with an NVIDIA card, `▦` also shows the card's memory, as in
  `▦ 80% 72° 14/16G`.
- The number with `°` is that chip's temperature in Celsius. It is grey below 60, yellow
  from 60 and orange from 80. It is red only while the chip slows down because of heat.
  - On a Mac, macOS reports one thermal level for the whole machine, so both turn red
    together at heavy pressure or worse. The temperatures come from undocumented sensors.
  - On a machine with an NVIDIA card, the GPU figures come from `nvidia-smi`. The CPU
    temperature shows as `░` on Linux and Windows.
- The band reads them about every 15 seconds. A figure it can't read shows as `░`.
- When the model runs on another machine, through LM Studio's LM Link or a server
  address that is not this machine, the band shows that machine's name and `░`.
- Every dollar figure carries `≈` and is what the same API calls would cost on Claude at
  list price: input, 5-minute cache write, cache read and output. Claude Code prices a
  model it doesn't know at another model's rates, so the band ignores its figure.
- The usage history, the hover cards and the Details pane never add these estimates to
  what you spent. The history shows them as `≈$X saved`. Each saved call records whether
  its cost is an estimate. A run recorded before local mode counts as saved, at the
  estimate Claude Code made then, only when its model id names an open-weight family
  such as `qwen` or `llama`.
- The band asks your Anthropic account for nothing.
- Hover the hardware figures for the usage chart. Click to pin it.

Local mode is tested on macOS with Apple silicon. The NVIDIA, Linux and Windows readings
are tested against sample output only.

## Works with

- **ide-agent-tabs plugin:** when installed, hover the harness name at the start of
  line 1 to open Codex, Antigravity CLI or another agent CLI in a new tab. The session
  table's first row also gets an **Open Messages** button that opens the Agent Tabs
  Messages pane.
- **`gh` CLI:** when installed, the band shows your open PRs and charts merged PRs.

## What it runs, reads and writes

The band works on your machine only. It sends nothing to any server of its own and
collects no telemetry.

- **Runs:**
  - `git` in the session folder, for status, diffs and commit history, and in the
    repo's other worktree folders, for their status and diffs;
  - with every git call, `core.fsmonitor`, the untracked cache, optional locks, the
    pager and external diff and textconv drivers turned off, and the system git config
    skipped;
  - `gh` in the session folder, when installed, to look up pull requests on GitHub with
    your existing `gh` sign-in;
  - in local mode only, about every 15 seconds: `ioreg`, `top`, `vm_stat` and `sysctl`
    on macOS; `nvidia-smi` on Linux and Windows; `powershell` on Windows, for CPU and
    memory; and `~/.lmstudio/bin/lms`, when installed, to find which machine holds the
    model;
  - PowerShell's `Shell.Application`, `open` or `xdg-open`, only when you click the
    folder name, a worktree name or a GitHub button, to open that folder or `https://`
    link;
  - Claude Code's own `/model` and `/effort` commands, when you pick a model or effort.
- **Reads:**
  - the session registry (`~/.claude/sessions`), for the session name and Remote Control
    link;
  - the session's transcript (`~/.claude/projects`), for the session title, when the
    band starts and when you hover or click the session name;
  - the session repo's worktree list (`.git/worktrees`), for the ⑂ count;
  - IDE lock files (`~/.claude/ide`), for the connected IDE;
  - the task lists (`~/.claude/tasks`), for the session's task count, every 5 seconds and
    after each task change, and for every list while the Task List pane is open;
  - agent files in `~/.claude/agents` and `.claude/agents`, for agent colours;
  - your Claude Code settings, for the saved model and effort;
  - the `ANTHROPIC_BASE_URL` variable, to tell a local session;
  - in local mode on Linux, `/proc/stat` and `/proc/meminfo`.
- **Writes:**
  - one file for each session and month in `the-index/usage/<month>/` in your Claude config folder, holding
    that session's tokens, cost and turns, and a file of day totals in `the-index/usage/totals/` for each month
    that has passed. It removes a month's folder after three more full months;
  - `claude-statusline-ratelimits.json` in the temp folder, shared with other sessions;
  - `the-index/limit-resets.json` in your Claude config folder, shared with other
    sessions, holding each limit window's last reading and its count of early resets.
- **Calls:** the ide-agent-tabs plugin's tools, when installed, to list agent CLIs and
  open one in a new tab, and to open the Agent Tabs Messages pane.
- **Changes:** the prompt draft, only when you click `ultracode`, to add or remove that
  word.

## Settings

Change settings in the `/config` menu. Every setting is optional.

- **Look**
  - `dim`: dims every colour, from `0.1` to `1`. Default `0.95`.
- **Local mode**
  - `local_mode`: `auto` (default) switches to local mode for a local session; `off`
    never does.
  - `local_price_tier`: the Claude list price a local call is estimated at, `opus`
    (default, $4 input, $5 cache write, $0.20 cache read, $20 output per million tokens),
    `sonnet` ($2, $2.50, $0.10, $10) or `haiku` ($0.10, $0.125, $0.01, $0.50, and
    $0.50, $0.625, $0.05, $2.50 for a prompt over 100,000 tokens).
- **Cache timer**
  - `cache_ttl`: the cache lifetime the countdown starts from, `1h` or `5m`.
- **Account limits**
  - `account_limits`: while a session is active, ask your Anthropic account for the
    weekly limit and the per-model weekly limits, such as Fable. All sessions share one cached reply in
    `~/.claude/the-index/account-limits.json`, and one of them asks again only when it
    is over 5 minutes old. Claude Code signs the request, and the plugin never reads
    your login. On by default; turn it off to make no account request.
- **Segments to show** (all on by default)
  - Line 1: `show_remote`, `show_session`, `show_model`, `show_ide`, `show_cache`,
    `show_context`, `show_uptime`, `show_rate_limits`, `show_agent_view`.
  - Line 2: `show_calls` (the Δ turn), `show_totals` (the Σ session).
  - Line 3: `show_project`, `show_worktrees` (the ⑂ count of git worktrees, main included,
    drawn when there are two or more), `show_commit_diff` (the branch), `show_pr_diff`
    (the base branch).
- **Colours** (hex values)
  - `color_primary`: the band's main colour, orange `#d75f00` by default.
  - Values: `color_session`, `color_model`, `color_ide`, `color_uptime`,
    `color_resets`, `color_calls`, `color_totals`, `color_project`, `color_branch`.
  - Levels: `color_good`, `color_warn`, `color_high`, `color_bad`, `color_cold`.
  - Other: `color_icons` for icons and separators, `color_rules` for the lines around
    open rows.

A figure Claude Code doesn't report shows as `░`. `≈` marks an estimate of what a
local model's calls would cost on Claude.

## Develop

Run every check before you commit:

```sh
claude plugin test .
npx -p typescript@7 tsc -p .
claude plugin validate --strict .
```

To load a local checkout, run `claude --plugin-dir .`, or add the path to
`CLAUDE_CODE_PLUGIN_DIRS`. Run `sh .githooks/install.sh` once per clone.

## Licence

Free to use, including at work, and free to fork and share. You may not sell it, a fork
of it, or paid setup or hosting of it, and you may not use it for fraud or scams. See
[LICENSE](LICENSE) for the full terms.
