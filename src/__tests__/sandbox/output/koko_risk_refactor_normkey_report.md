# 📊 Sandbox Test Report: koko_risk_refactor_normkey

**Model**: deepseek/deepseek-chat
**Benchmark Grade**: **Frontier (A)** (Score: 81/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 81 / 100         | > 85          |
| Cache Hit Rate     | 0.0%             | > 80%         |
| Cache Cost Savings | 0.0%             | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 3     |
| Wasted Turns        | 1     |
| Turns to Completion | 3     |

## Token & Cache Economics

| Metric                         | Value                 |
| ------------------------------ | --------------------- |
| Total Input Tokens             | 64,216                |
| Cached Input Tokens            | 0 (0.0%)              |
| Total Output Tokens            | 1,200                 |
| Avg Input/Turn                 | 21,405                |
| Avg Output/Turn                | 400                   |
| Token Efficiency (out/in)      | 0.019                 |
| Net Cost (with Cache Discount) | $0.01729 (0.0% saved) |

## Tool Usage

| Metric            | Value                         |
| ----------------- | ----------------------------- |
| Total Tool Calls  | 3                             |
| Unique Tools Used | edit_file, attempt_completion |
| Redundant Reads   | 0                             |
| Failed Tool Calls | 0                             |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| edit_file          | 2     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 33.9s |
| Avg per Turn  | 11.3s |
| Fastest Turn  | 1.9s  |
| Slowest Turn  | 19.7s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 0 / 3 |
| Avg Reasoning Chars/Turn | 0     |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (81/100)
- 🔄 1 wasted turn(s) with no useful tool calls
- ✅ Excellent turn efficiency — completed in 3 turn(s)
- 🧠 No reasoning detected — model may not be using thinking mode
- ✅ Outcome Verification PASSED
