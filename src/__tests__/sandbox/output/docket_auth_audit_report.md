# 📊 Sandbox Test Report: docket_auth_audit

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **SOTA (A+)** (Score: 91/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value         | Target (SOTA) |
| ------------------ | ------------- | ------------- |
| Benchmark Grade    | **SOTA (A+)** | SOTA (A+)     |
| Efficiency Score   | 91 / 100      | > 85          |
| Cache Hit Rate     | 60.5%         | > 80%         |
| Cache Cost Savings | 54.5%         | > 60%         |
| Redundant Reads    | 0             | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 3     |
| Wasted Turns        | 0     |
| Turns to Completion | 3     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 54,153                 |
| Cached Input Tokens            | 32,768 (60.5%)         |
| Total Output Tokens            | 6,647                  |
| Avg Input/Turn                 | 18,051                 |
| Avg Output/Turn                | 2,216                  |
| Token Efficiency (out/in)      | 0.123                  |
| Net Cost (with Cache Discount) | $0.01052 (54.5% saved) |

## Tool Usage

| Metric            | Value                            |
| ----------------- | -------------------------------- |
| Total Tool Calls  | 9                                |
| Unique Tools Used | search_files, attempt_completion |
| Redundant Reads   | 0                                |
| Failed Tool Calls | 0                                |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| search_files       | 8     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 23.6s |
| Avg per Turn  | 7.9s  |
| Fastest Turn  | 1.7s  |
| Slowest Turn  | 11.1s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 3 / 3 |
| Avg Reasoning Chars/Turn | 5464  |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: SOTA (A+) (91/100)
- ⚡ High Cache Efficiency: 60.5% KV cache hit rate (~54.5% cost savings)
- ✅ Excellent turn efficiency — completed in 3 turn(s)
- 🧠 Thinking mode active — 3 turn(s) with reasoning (5464 avg chars)
- ⚡ 2 turn(s) batched multiple read-only tools
- ✅ Outcome Verification PASSED
