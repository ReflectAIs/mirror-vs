# 📊 Sandbox Test Report: docket_refactor_auth

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 96/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 96 / 100      | > 85          |
| Cache Hit Rate     | 52.1%         | > 80%         |
| Cache Cost Savings | 46.9%         | > 60%         |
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
| Total Input Tokens             | 26,777                 |
| Cached Input Tokens            | 13,952 (52.1%)         |
| Total Output Tokens            | 987                    |
| Avg Input/Turn                 | 13,389                 |
| Avg Output/Turn                | 494                    |
| Token Efficiency (out/in)      | 0.037                  |
| Net Cost (with Cache Discount) | $0.00228 (46.9% saved) |

## Tool Usage

| Metric            | Value                          |
| ----------------- | ------------------------------ |
| Total Tool Calls  | 2                              |
| Unique Tools Used | apply_diff, attempt_completion |
| Redundant Reads   | 0                              |
| Failed Tool Calls | 0                              |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| apply_diff         | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 4.5s  |
| Avg per Turn  | 2.2s  |
| Fastest Turn  | 1.9s  |
| Slowest Turn  | 2.6s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 2 / 2 |
| Avg Reasoning Chars/Turn | 852   |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (96/100)
- ⚡ High Cache Efficiency: 52.1% KV cache hit rate (~46.9% cost savings)
- ✅ Excellent turn efficiency — completed in 2 turn(s)
- 🧠 Thinking mode active — 2 turn(s) with reasoning (852 avg chars)
- ✅ Outcome Verification PASSED
