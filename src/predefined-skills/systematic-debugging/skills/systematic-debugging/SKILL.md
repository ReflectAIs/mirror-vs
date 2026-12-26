---
name: systematic-debugging
description: >
    Four-phase root-cause debugging workflow: reproduce, trace data flow and
    isolate, apply one minimal hypothesis fix, and verify against regressions.
    Use on any bug fix, flaky test, crash, unexpected behavior, or when a first
    fix attempt fails.
license: MIT
---

# Systematic Debugging

Never guess-and-patch. Find the root cause first, fix it once, and prove it works.

## Phase 1: Reproduce & Observe

- Read the exact error message, stack trace, or failing assertion.
- Check recent changes and run the narrowest command/test that reproduces the failure.
- Capture concrete facts (input, expected vs. actual, file:line).

## Phase 2: Trace & Isolate

- Batch independent searches/reads to trace the failing value backward from symptom to source.
- Check every caller of the function you plan to touch before editing.
- Compare against a working sibling path when available.
- Form one explicit hypothesis explaining _why_ the failure happens (not just _where_).

## Phase 3: Single Minimal Fix

- Apply the smallest change at the root cause — no speculative workarounds, no bundled refactors.
- If a fix does not solve the failure, stop and re-check your hypothesis before editing again.
- After two failed attempts with the same approach, step back and question the design or assumption.

## Phase 4: Verify & Guard

- Re-run the exact failing test/repro and verify it passes.
- Add a small regression test if the bug had non-trivial logic or edge cases.
- Run typecheck/build once before completion.
