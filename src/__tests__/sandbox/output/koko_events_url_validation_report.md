# 📊 Sandbox Test Report: koko_events_url_validation

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **Frontier (A)** (Score: 86/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 86 / 100         | > 85          |
| Cache Hit Rate     | 70.9%            | > 80%         |
| Cache Cost Savings | 63.8%            | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 6     |
| Wasted Turns        | 0     |
| Turns to Completion | 6     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 157,799                |
| Cached Input Tokens            | 111,888 (70.9%)        |
| Total Output Tokens            | 9,698                  |
| Avg Input/Turn                 | 26,300                 |
| Avg Output/Turn                | 1,616                  |
| Token Efficiency (out/in)      | 0.061                  |
| Net Cost (with Cache Discount) | $0.01261 (63.8% saved) |

## Tool Usage

| Metric            | Value                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| Total Tool Calls  | 7                                                                         |
| Unique Tools Used | search_files, list_files, apply_diff, execute_command, attempt_completion |
| Redundant Reads   | 0                                                                         |
| Failed Tool Calls | 0                                                                         |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| apply_diff         | 2     |
| execute_command    | 2     |
| search_files       | 1     |
| list_files         | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 39.7s |
| Avg per Turn  | 6.6s  |
| Fastest Turn  | 1.3s  |
| Slowest Turn  | 13.8s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 6 / 6 |
| Avg Reasoning Chars/Turn | 3896  |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (86/100)
- ⚡ High Cache Efficiency: 70.9% KV cache hit rate (~63.8% cost savings)
- 🧠 Thinking mode active — 6 turn(s) with reasoning (3896 avg chars)
- ⚡ 1 turn(s) batched multiple read-only tools
- ✅ Outcome Verification PASSED
