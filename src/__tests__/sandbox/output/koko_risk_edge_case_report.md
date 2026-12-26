# 📊 Sandbox Test Report: koko_risk_edge_case

**Model**: deepseek/deepseek-chat
**Benchmark Grade**: **Competent (B)** (Score: 70/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value             | Target (SOTA) |
| ------------------ | ----------------- | ------------- |
| Benchmark Grade    | **Competent (B)** | SOTA (A+)     |
| Efficiency Score   | 70 / 100          | > 85          |
| Cache Hit Rate     | 0.0%              | > 80%         |
| Cache Cost Savings | 0.0%              | > 60%         |
| Redundant Reads    | 1                 | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 5     |
| Wasted Turns        | 1     |
| Turns to Completion | 5     |

## Token & Cache Economics

| Metric                         | Value                 |
| ------------------------------ | --------------------- |
| Total Input Tokens             | 118,397               |
| Cached Input Tokens            | 0 (0.0%)              |
| Total Output Tokens            | 1,006                 |
| Avg Input/Turn                 | 23,679                |
| Avg Output/Turn                | 201                   |
| Token Efficiency (out/in)      | 0.008                 |
| Net Cost (with Cache Discount) | $0.03103 (0.0% saved) |

## Tool Usage

| Metric            | Value                                    |
| ----------------- | ---------------------------------------- |
| Total Tool Calls  | 5                                        |
| Unique Tools Used | read_file, edit_file, attempt_completion |
| Redundant Reads   | 1                                        |
| Failed Tool Calls | 0                                        |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| read_file          | 2     |
| edit_file          | 2     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 31.8s |
| Avg per Turn  | 6.4s  |
| Fastest Turn  | 2.3s  |
| Slowest Turn  | 12.1s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 0 / 5 |
| Avg Reasoning Chars/Turn | 0     |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Competent (B) (70/100)
- ⚠️ Read the same file 1 extra time(s) — wasted tokens
- 🔄 1 wasted turn(s) with no useful tool calls
- 🧠 No reasoning detected — model may not be using thinking mode
- 📖 Read before edit pattern on: server/risk.ts
- ✅ Outcome Verification PASSED
