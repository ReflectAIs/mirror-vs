---
name: tdd
description: >
    Strict Red-Green-Refactor test-driven workflow for bug fixes and new
    behavior: write a failing test first, verify it fails for the right reason,
    implement the minimal passing code, then clean up and verify. Use when
    adding features, fixing bugs with unit tests, or when asked for TDD.
license: MIT
---

# Test-Driven Development (TDD)

A failing test is the sharpest definition of done.

## Red — Write One Failing Test

- Express the exact desired behavior (or reproduce the bug) in a minimal, focused test matching repo conventions.
- Assert behavior/outputs, not private implementation details.
- Run only that test file and confirm it **fails for the expected reason** (not a syntax or import error).

## Green — Minimal Implementation

- Write the smallest production change that makes the failing test pass.
- Do not add speculative options, abstractions, or unrelated edits.
- Re-run the test file and confirm it passes.

## Refactor — Keep It Clean

- Only after Green: remove duplication or clarify naming without changing behavior.
- Re-run the targeted test (and typecheck once before completion).

## When to Skip

- Pure config/text changes, static styling tweaks, or exploratory spikes where no executable behavior changed.
