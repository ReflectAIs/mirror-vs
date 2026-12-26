---
name: verification-before-completion
description: >
    Evidence-over-claims completion gate: run fresh verification commands after
    the final edit, read the actual exit code and summary output, and report
    exact results before calling attempt_completion. Use before finishing any
    code change, bug fix, refactor, or build task.
license: MIT
---

# Verification Before Completion

Never claim a check passed without fresh command output from **after** your last edit.

## Completion Checklist

1. **Identify the proof**: choose the cheapest check that proves the change (targeted unit test, `tsc --noEmit`, build/bundle, or real UI check for UI edits).
2. **Run after final edit**: if you edited any file after the last run, re-run verification.
3. **Read the actual output**: confirm exit code `0`, pass/fail/skip counts, and check for unexpected warnings/errors.
4. **Check scope**: confirm no stray temp files, unused imports, or unintended edits remain (`git status` / `git diff` if needed).
5. **Report honestly**: cite exact command + result counts. Name anything skipped, failed, or unverified — never say "all checks passed" if any test failed or was skipped unexpectedly.

## Anti-Patterns

- Saying "should work" or "tests pass" from memory or an earlier run.
- Fixing a bug in code without running the test or typecheck afterward.
- Treating an empty command output or partial run as full verification.
