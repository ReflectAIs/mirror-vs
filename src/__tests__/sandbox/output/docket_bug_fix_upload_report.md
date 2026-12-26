# 📊 Sandbox Test Report: docket_bug_fix_upload

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 96/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 96 / 100      | > 85          |
| Cache Hit Rate     | 51.7%         | > 80%         |
| Cache Cost Savings | 46.6%         | > 60%         |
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
| Total Input Tokens             | 26,478                 |
| Cached Input Tokens            | 13,696 (51.7%)         |
| Total Output Tokens            | 301                    |
| Avg Input/Turn                 | 13,239                 |
| Avg Output/Turn                | 151                    |
| Token Efficiency (out/in)      | 0.011                  |
| Net Cost (with Cache Discount) | $0.00161 (46.6% saved) |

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
| Total Latency | 2.1s  |
| Avg per Turn  | 1.0s  |
| Fastest Turn  | 0.9s  |
| Slowest Turn  | 1.2s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 1 / 2 |
| Avg Reasoning Chars/Turn | 20    |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (96/100)
- ⚡ High Cache Efficiency: 51.7% KV cache hit rate (~46.6% cost savings)
- ✅ Excellent turn efficiency — completed in 2 turn(s)
- 🧠 Thinking mode active — 1 turn(s) with reasoning (20 avg chars)
- ✅ Outcome Verification PASSED
