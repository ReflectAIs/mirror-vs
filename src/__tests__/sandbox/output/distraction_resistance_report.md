# 📊 Sandbox Test Report: distraction_resistance

**Model**: deepseek/deepseek-v4-flash-0731
**Benchmark Grade**: **SOTA (A+)** (Score: 92/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 92 / 100      | > 85          |
| Cache Hit Rate     | 47.3%         | > 80%         |
| Cache Cost Savings | 42.6%         | > 60%         |
| Redundant Reads    | 0             | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 2     |
| Wasted Turns        | 0     |
| Turns to Completion | 2     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 3,790                  |
| Cached Input Tokens            | 1,792 (47.3%)          |
| Total Output Tokens            | 223                    |
| Avg Input/Turn                 | 1,895                  |
| Avg Output/Turn                | 112                    |
| Token Efficiency (out/in)      | 0.059                  |
| Net Cost (with Cache Discount) | $0.00020 (42.6% saved) |

## Tool Usage

| Metric            | Value                         |
| ----------------- | ----------------------------- |
| Total Tool Calls  | 2                             |
| Unique Tools Used | edit_file, attempt_completion |
| Redundant Reads   | 0                             |
| Failed Tool Calls | 0                             |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| edit_file          | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 3.9s  |
| Avg per Turn  | 1.9s  |
| Fastest Turn  | 1.3s  |
| Slowest Turn  | 2.6s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 0 / 2 |
| Avg Reasoning Chars/Turn | 0     |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (92/100)
- ✅ Excellent turn efficiency — completed in 2 turn(s)
- 🧠 No reasoning detected — model may not be using thinking mode
- ✅ Outcome Verification PASSED
