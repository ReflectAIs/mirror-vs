# Harness SOTA Benchmark Report

Generated: 2026-12-11T08:03:12.793Z

| ID  | Benchmark                                 | Metric           | Baseline | Improved | Target | Result |
| --- | ----------------------------------------- | ---------------- | -------- | -------- | ------ | ------ |
| B1  | Re-derivation of established facts        | re-derivations   | 36       | 3        | ≤3     | PASS   |
| B2  | Re-reads after a dedup hit                | extra reads      | 2        | 1        | ≤1     | PASS   |
| B3  | Corrupted files after a rejected diff     | corrupted files  | 1        | 0        | ≤0     | PASS   |
| B4  | Clarifying turns on a question-shaped ask | clarifying turns | 0        | 1        | ≤1     | PASS   |
| B5  | Honorifics and flattery                   | occurrences      | 8        | 0        | ≤0     | PASS   |
| B6  | Reads of a single file                    | max reads        | 40       | 5        | ≤5     | PASS   |
| B7  | Tool calls before the todo list           | tool calls       | 50       | 2        | ≤3     | PASS   |
| B8  | Reminder cost over 30 turns               | chars            | 24270    | 1737     | ≤4854  | PASS   |

## Detail

### B1 — Re-derivation of established facts

- Metric: re-derivations
- Baseline: 36
- Improved: 3
- Target: ≤3
- Result: PASS

### B2 — Re-reads after a dedup hit

- Metric: extra reads
- Baseline: 2
- Improved: 1
- Target: ≤1
- Result: PASS

### B3 — Corrupted files after a rejected diff

- Metric: corrupted files
- Baseline: 1
- Improved: 0
- Target: ≤0
- Result: PASS

### B4 — Clarifying turns on a question-shaped ask

- Metric: clarifying turns
- Baseline: 0
- Improved: 1
- Target: ≤1
- Result: PASS

### B5 — Honorifics and flattery

- Metric: occurrences
- Baseline: 8
- Improved: 0
- Target: ≤0
- Result: PASS

### B6 — Reads of a single file

- Metric: max reads
- Baseline: 40
- Improved: 5
- Target: ≤5
- Result: PASS

### B7 — Tool calls before the todo list

- Metric: tool calls
- Baseline: 50
- Improved: 2
- Target: ≤3
- Result: PASS

### B8 — Reminder cost over 30 turns

- Metric: chars
- Baseline: 24270
- Improved: 1737
- Target: ≤4854
- Result: PASS
