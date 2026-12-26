# 📊 Sandbox Test Report: docket_feature_download

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 90/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 90 / 100      | > 85          |
| Cache Hit Rate     | 16.7%         | > 80%         |
| Cache Cost Savings | 15.0%         | > 60%         |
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
| Total Input Tokens             | 26,879                 |
| Cached Input Tokens            | 4,480 (16.7%)          |
| Total Output Tokens            | 710                    |
| Avg Input/Turn                 | 13,440                 |
| Avg Output/Turn                | 355                    |
| Token Efficiency (out/in)      | 0.026                  |
| Net Cost (with Cache Discount) | $0.00318 (15.0% saved) |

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
| Avg per Turn  | 2.0s  |
| Fastest Turn  | 1.4s  |
| Slowest Turn  | 2.5s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 2 / 2 |
| Avg Reasoning Chars/Turn | 376   |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (90/100)
- ✅ Excellent turn efficiency — completed in 2 turn(s)
- 🧠 Thinking mode active — 2 turn(s) with reasoning (376 avg chars)
- ✅ Outcome Verification PASSED
