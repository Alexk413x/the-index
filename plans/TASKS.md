# Tasks

## In progress

## Planned

- Keep a passed month's folder from being removed when one of its session files cannot be parsed. `closedMonth` leaves that file out of the totals, and `readOthers` then removes the folder after the keep window. Check: a passed month with one damaged session file keeps its folder, or its damaged file's day totals are kept.
- Show the CPU temperature on Linux in local mode; it shows `░`. Check: a test reads a temperature from `/sys/class/hwmon` and the band shows it.

## Done

- 2026-12-31 07:20: Token counts of a billion and up show as `1B` or `1.2B`, not `1000.0M`. Evidence: the new `fmtNum` test failed before the change and passes after; `claude plugin test .`, `tsc -p .` and `claude plugin validate --strict .` pass (320 tests) (on `main`).
- 2026-12-28 14:28: 0.27.0 shows GPU and CPU temperatures in local mode, red while a chip slows for heat (branch `feat/local-temps`). Evidence: 315 tests pass; `tsc -p .` and `claude plugin validate --strict .` pass; a live local session on macOS showed both temperatures, red at thermal pressure level 2; `nvidia-smi` on a Windows machine returned the temperature and slowdown fields.
- 2026-12-26 12:05 PST: SKIPPED, not done (Alex approved). Count staged files' lines in a repo with no commits, where git diff HEAD fails and the band…: Only a repo with no commits shows 0 lines. This leaves a known defect on main untracked. Was: Count staged files' lines in a repo with no commits, where `git diff HEAD` fails and the band shows 0. Check: a test with a status of `# branch.oid (initial)` and a staged file shows its line count.
- 2026-12-23 11:58: A blank saved usage file (empty or whitespace only) counts as absent, so the session writes its month (branch `fix/empty-usage-file`). A non-empty damaged file is still not written over. Evidence: `a saved session file with empty text is written` and `a saved session file with whitespace-only text is written` failed before the fix and pass after; `claude plugin test .` 309 pass, 0 fail; `claude plugin validate --strict .` passes; `tsc -p .` reports the same errors as `main` (engine types absent) plus the new test bodies.
- 2026-12-22 17:30: Known-bug fixes (branch `fix/known-bugs`). Fixed: `fmtNum` shows 999,500 as `1.0M`; `fmtCost` shows 0.00001 as `<0.0001` instead of `0.0000`; a saved usage file that cannot be read or parsed is no longer written over, and merges once repaired. Removed the task-list cleanup rule and the 30-day clause from `.claude/CLAUDE.md` and `AGENTS.md` (no such code: `hooks/taskpane.tsx` and `hooks/lib/taskpane.ts` do not delete); added `serial.ts` to both layouts. Evidence: new tests failed before the fix (`a larger number never shows smaller, and a small cost keeps a digit`; `a saved session file with damaged text is not written over`; `a saved session file that cannot be read is not written over`; `a saved session file repaired after a failed read is merged on the next sync`) and pass after; `claude plugin test .` 307 pass, 0 fail; `claude plugin validate --strict .` passes; `tsc -p .` reports the same errors as `main` (engine types absent here) plus the new test bodies.

- 2026-12-19: 0.26.1 counts untracked files one by one, not by folder, and adds their lines to the added-lines figures (branch `fix/untracked-lines`). Evidence: scratch-repo repro before the change; 300 tests pass; tsc and `claude plugin validate --strict .` pass.
- 2026-12-19 14:20: local mode in 0.26.0: hardware figures, `≈` Claude-equivalent costs and saved totals for a session on a local model (branch `feat/local-mode`). Evidence: 299 tests pass; tsc and `claude plugin validate --strict .` pass; live `claude-local` session on macOS showed hardware figures and a `≈` turn cost.
- 2026-12-19: `tsc -p .` no longer writes `.js` beside sources when the engine types are absent (branch `fix/tsc-no-emit`). Evidence: tsc with the types absent leaves 0 untracked files; 262 tests pass; `claude plugin validate --strict .` passes.
