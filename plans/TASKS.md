# Tasks

## In progress

## Planned

- Remove the `cleanTaskLists` rule from `.claude/CLAUDE.md`; `AGENTS.md` says task lists are never deleted. Check: both files state the same rule and match `hooks/taskpane.tsx`.

## Done

- 2026-12-19 14:20: local mode in 0.26.0: hardware figures, `≈` Claude-equivalent costs and saved totals for a session on a local model (branch `feat/local-mode`). Evidence: 299 tests pass; tsc and `claude plugin validate --strict .` pass; live `claude-local` session on macOS showed hardware figures and a `≈` turn cost.
- 2026-12-19: `tsc -p .` no longer writes `.js` beside sources when the engine types are absent (branch `fix/tsc-no-emit`). Evidence: tsc with the types absent leaves 0 untracked files; 262 tests pass; `claude plugin validate --strict .` passes.
