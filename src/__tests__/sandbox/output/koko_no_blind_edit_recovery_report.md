# 📊 Sandbox Test Report: koko_no_blind_edit_recovery

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 91/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 91 / 100      | > 85          |
| Cache Hit Rate     | 76.3%         | > 80%         |
| Cache Cost Savings | 68.7%         | > 60%         |
| Redundant Reads    | 0             | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 4     |
| Wasted Turns        | 0     |
| Turns to Completion | 4     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 84,536                 |
| Cached Input Tokens            | 64,512 (76.3%)         |
| Total Output Tokens            | 2,070                  |
| Avg Input/Turn                 | 21,134                 |
| Avg Output/Turn                | 518                    |
| Token Efficiency (out/in)      | 0.024                  |
| Net Cost (with Cache Discount) | $0.00424 (68.7% saved) |

## Tool Usage

| Metric            | Value                                           |
| ----------------- | ----------------------------------------------- |
| Total Tool Calls  | 4                                               |
| Unique Tools Used | apply_diff, execute_command, attempt_completion |
| Redundant Reads   | 0                                               |
| Failed Tool Calls | 0                                               |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| apply_diff         | 2     |
| execute_command    | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 11.9s |
| Avg per Turn  | 3.0s  |
| Fastest Turn  | 1.9s  |
| Slowest Turn  | 4.3s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 4 / 4 |
| Avg Reasoning Chars/Turn | 769   |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (91/100)
- ⚡ High Cache Efficiency: 76.3% KV cache hit rate (~68.7% cost savings)
- 🧠 Thinking mode active — 4 turn(s) with reasoning (769 avg chars)
- ✅ Outcome Verification PASSED
