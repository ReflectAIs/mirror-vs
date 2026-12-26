# 📊 Sandbox Test Report: koko_risk_audit

**Model**: deepseek/deepseek-chat
**Benchmark Grade**: **Frontier (A)** (Score: 86/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 86 / 100         | > 85          |
| Cache Hit Rate     | 0.0%             | > 80%         |
| Cache Cost Savings | 0.0%             | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 2     |
| Wasted Turns        | 1     |
| Turns to Completion | 2     |

## Token & Cache Economics

| Metric                         | Value                 |
| ------------------------------ | --------------------- |
| Total Input Tokens             | 41,520                |
| Cached Input Tokens            | 0 (0.0%)              |
| Total Output Tokens            | 274                   |
| Avg Input/Turn                 | 20,760                |
| Avg Output/Turn                | 137                   |
| Token Efficiency (out/in)      | 0.007                 |
| Net Cost (with Cache Discount) | $0.01082 (0.0% saved) |

## Tool Usage

| Metric            | Value              |
| ----------------- | ------------------ |
| Total Tool Calls  | 1                  |
| Unique Tools Used | attempt_completion |
| Redundant Reads   | 0                  |
| Failed Tool Calls | 0                  |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 11.4s |
| Avg per Turn  | 5.7s  |
| Fastest Turn  | 3.3s  |
| Slowest Turn  | 8.1s  |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 0 / 2 |
| Avg Reasoning Chars/Turn | 0     |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (86/100)
- 🔄 1 wasted turn(s) with no useful tool calls
- ✅ Excellent turn efficiency — completed in 2 turn(s)
- 🧠 No reasoning detected — model may not be using thinking mode
- ✅ Outcome Verification PASSED
