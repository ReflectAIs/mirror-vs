# 📊 Sandbox Test Report: koko_multi_file_risk_and_env

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 90/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 90 / 100      | > 85          |
| Cache Hit Rate     | 81.7%         | > 80%         |
| Cache Cost Savings | 73.5%         | > 60%         |
| Redundant Reads    | 0             | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 6     |
| Wasted Turns        | 0     |
| Turns to Completion | 6     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 163,717                |
| Cached Input Tokens            | 133,738 (81.7%)        |
| Total Output Tokens            | 9,768                  |
| Avg Input/Turn                 | 27,286                 |
| Avg Output/Turn                | 1,628                  |
| Token Efficiency (out/in)      | 0.06                   |
| Net Cost (with Cache Discount) | $0.01614 (73.5% saved) |

## Tool Usage

| Metric            | Value                                                      |
| ----------------- | ---------------------------------------------------------- |
| Total Tool Calls  | 6                                                          |
| Unique Tools Used | edit_file, apply_diff, execute_command, attempt_completion |
| Redundant Reads   | 0                                                          |
| Failed Tool Calls | 0                                                          |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| edit_file          | 3     |
| apply_diff         | 1     |
| execute_command    | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 30.3s |
| Avg per Turn  | 5.1s  |
| Fastest Turn  | 1.2s  |
| Slowest Turn  | 21.3s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 5 / 6 |
| Avg Reasoning Chars/Turn | 4422  |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (90/100)
- ⚡ High Cache Efficiency: 81.7% KV cache hit rate (~73.5% cost savings)
- 🧠 Thinking mode active — 5 turn(s) with reasoning (4422 avg chars)
- ✅ Outcome Verification PASSED
