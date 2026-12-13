# Harness Turn-Economics Benchmark Report (B9–B21)

Generated: 2026-12-11T08:03:03.807Z

| ID   | Benchmark                        | Metric                                                 | Baseline         | Improved         | Target            | Δ       | Result |
| ---- | -------------------------------- | ------------------------------------------------------ | ---------------- | ---------------- | ----------------- | ------- | ------ |
| B9   | Repeated identical failure       | turns before the model changes approach                | 6 turns          | 2 turns          | ≤3 turns          | -66.7%  | PASS   |
| B10a | Fixed prompt prefix (tokens)     | tokens paid on every turn                              | 5006 tokens      | 3251 tokens      | ≤3300 tokens      | -35.1%  | PASS   |
| B10b | Fixed prompt prefix (chars)      | characters paid on every turn                          | 20022 chars      | 13002 chars      | ≤13200 chars      | -35.1%  | PASS   |
| B11  | Auto-derived findings            | durable facts the model can reuse                      | 0 facts          | 2 facts          | ≥2 facts          | n/a     | PASS   |
| B12  | Findings persistence             | facts restored after a restart                         | 0 facts          | 2 facts          | ≥2 facts          | n/a     | PASS   |
| B13  | Browser guidance gating          | prompt characters when browser tools are absent        | 13002 chars      | 12771 chars      | ≤12802 chars      | -1.8%   | PASS   |
| B14  | Plan gate                        | tool calls before a todo list exists                   | 8 calls          | 3 calls          | ≤4 calls          | -62.5%  | PASS   |
| B15  | Task-bias guardrail              | task-specific strings left in prompt sections          | 8 matches        | 0 matches        | ≤0 matches        | -100.0% | PASS   |
| B16  | Conditional reminders            | reminder characters on a clean task                    | 600 chars        | 0 chars          | ≤0 chars          | -100.0% | PASS   |
| B17  | Shell inspection false positives | valid inspection commands blocked by the linter        | 7 commands       | 0 commands       | ≤0 commands       | -100.0% | PASS   |
| B18  | Sticky finding stays bounded     | finding characters injected over a 40-turn task        | 80000 chars      | 26280 chars      | ≤28000 chars      | -67.2%  | PASS   |
| B19  | Findings block is capped         | characters injected for 30 accumulated findings        | 9230 chars       | 570 chars        | ≤700 chars        | -93.8%  | PASS   |
| B20  | Stub keeps a snippet             | characters needed to recall a 6k result                | 6034 chars       | 434 chars        | ≤700 chars        | -92.8%  | PASS   |
| B21  | Sleep guidance contradictions    | contradictory wait instructions across prompt surfaces | 2 contradictions | 0 contradictions | ≤0 contradictions | -100.0% | PASS   |

## Detail

### B9 — Repeated identical failure

- Metric: turns before the model changes approach
- Baseline: 6 turns
- Improved: 2 turns
- Target: ≤3 turns
- Change: -66.7%
- Result: PASS

### B10a — Fixed prompt prefix (tokens)

- Metric: tokens paid on every turn
- Baseline: 5006 tokens
- Improved: 3251 tokens
- Target: ≤3300 tokens
- Change: -35.1%
- Result: PASS

### B10b — Fixed prompt prefix (chars)

- Metric: characters paid on every turn
- Baseline: 20022 chars
- Improved: 13002 chars
- Target: ≤13200 chars
- Change: -35.1%
- Result: PASS

### B11 — Auto-derived findings

- Metric: durable facts the model can reuse
- Baseline: 0 facts
- Improved: 2 facts
- Target: ≥2 facts
- Change: n/a
- Result: PASS

### B12 — Findings persistence

- Metric: facts restored after a restart
- Baseline: 0 facts
- Improved: 2 facts
- Target: ≥2 facts
- Change: n/a
- Result: PASS

### B13 — Browser guidance gating

- Metric: prompt characters when browser tools are absent
- Baseline: 13002 chars
- Improved: 12771 chars
- Target: ≤12802 chars
- Change: -1.8%
- Result: PASS

### B14 — Plan gate

- Metric: tool calls before a todo list exists
- Baseline: 8 calls
- Improved: 3 calls
- Target: ≤4 calls
- Change: -62.5%
- Result: PASS

### B15 — Task-bias guardrail

- Metric: task-specific strings left in prompt sections
- Baseline: 8 matches
- Improved: 0 matches
- Target: ≤0 matches
- Change: -100.0%
- Result: PASS

### B16 — Conditional reminders

- Metric: reminder characters on a clean task
- Baseline: 600 chars
- Improved: 0 chars
- Target: ≤0 chars
- Change: -100.0%
- Result: PASS

### B17 — Shell inspection false positives

- Metric: valid inspection commands blocked by the linter
- Baseline: 7 commands
- Improved: 0 commands
- Target: ≤0 commands
- Change: -100.0%
- Result: PASS

### B18 — Sticky finding stays bounded

- Metric: finding characters injected over a 40-turn task
- Baseline: 80000 chars
- Improved: 26280 chars
- Target: ≤28000 chars
- Change: -67.2%
- Result: PASS

### B19 — Findings block is capped

- Metric: characters injected for 30 accumulated findings
- Baseline: 9230 chars
- Improved: 570 chars
- Target: ≤700 chars
- Change: -93.8%
- Result: PASS

### B20 — Stub keeps a snippet

- Metric: characters needed to recall a 6k result
- Baseline: 6034 chars
- Improved: 434 chars
- Target: ≤700 chars
- Change: -92.8%
- Result: PASS

### B21 — Sleep guidance contradictions

- Metric: contradictory wait instructions across prompt surfaces
- Baseline: 2 contradictions
- Improved: 0 contradictions
- Target: ≤0 contradictions
- Change: -100.0%
- Result: PASS
