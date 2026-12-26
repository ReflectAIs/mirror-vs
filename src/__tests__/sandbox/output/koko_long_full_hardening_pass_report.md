# 📊 Sandbox Test Report: koko_long_full_hardening_pass

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **Frontier (A)** (Score: 85/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 85 / 100         | > 85          |
| Cache Hit Rate     | 94.0%            | > 80%         |
| Cache Cost Savings | 84.6%            | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 13    |
| Wasted Turns        | 0     |
| Turns to Completion | 13    |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 355,530                |
| Cached Input Tokens            | 334,080 (94.0%)        |
| Total Output Tokens            | 11,796                 |
| Avg Input/Turn                 | 27,348                 |
| Avg Output/Turn                | 907                    |
| Token Efficiency (out/in)      | 0.033                  |
| Net Cost (with Cache Discount) | $0.01196 (84.6% saved) |

## Tool Usage

| Metric            | Value                                                                   |
| ----------------- | ----------------------------------------------------------------------- |
| Total Tool Calls  | 13                                                                      |
| Unique Tools Used | edit_file, read_file, execute_command, search_files, attempt_completion |
| Redundant Reads   | 0                                                                       |
| Failed Tool Calls | 0                                                                       |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| edit_file          | 8     |
| execute_command    | 2     |
| read_file          | 1     |
| search_files       | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 48.3s |
| Avg per Turn  | 3.7s  |
| Fastest Turn  | 1.0s  |
| Slowest Turn  | 14.7s |

## Reasoning

| Metric                   | Value   |
| ------------------------ | ------- |
| Turns with Reasoning     | 13 / 13 |
| Avg Reasoning Chars/Turn | 2136    |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (85/100)
- ⚡ High Cache Efficiency: 94% KV cache hit rate (~84.6% cost savings)
- 🧠 Thinking mode active — 13 turn(s) with reasoning (2136 avg chars)
- ✅ Outcome Verification PASSED
