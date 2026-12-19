# Tasks

## In progress

## Planned

- Count staged files' lines in a repo with no commits, where `git diff HEAD` fails and the band shows 0. Check: a test with a status of `# branch.oid (initial)` and a staged file shows its line count.
- Remove the `cleanTaskLists` rule from `.claude/CLAUDE.md`; `AGENTS.md` says task lists are never deleted. Check: both files state the same rule and match `hooks/taskpane.tsx`.

## Done

- 2026-12-19: 0.26.1 counts untracked files one by one, not by folder, and adds their lines to the added-lines figures (branch `fix/untracked-lines`). Evidence: scratch-repo repro before the change; 300 tests pass; tsc and `claude plugin validate --strict .` pass.
- 2026-12-19 14:20: local mode in 0.26.0: hardware figures, `≈` Claude-equivalent costs and saved totals for a session on a local model (branch `feat/local-mode`). Evidence: 299 tests pass; tsc and `claude plugin validate --strict .` pass; live `claude-local` session on macOS showed hardware figures and a `≈` turn cost.
- 2026-12-19: `tsc -p .` no longer writes `.js` beside sources when the engine types are absent (branch `fix/tsc-no-emit`). Evidence: tsc with the types absent leaves 0 untracked files; 262 tests pass; `claude plugin validate --strict .` passes.
