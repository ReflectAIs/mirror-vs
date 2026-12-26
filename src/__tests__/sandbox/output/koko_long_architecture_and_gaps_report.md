# 📊 Sandbox Test Report: koko_long_architecture_and_gaps

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **Frontier (A)** (Score: 83/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 83 / 100         | > 85          |
| Cache Hit Rate     | 41.7%            | > 80%         |
| Cache Cost Savings | 37.5%            | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 4     |
| Wasted Turns        | 1     |
| Turns to Completion | 4     |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 159,335                |
| Cached Input Tokens            | 66,432 (41.7%)         |
| Total Output Tokens            | 15,559                 |
| Avg Input/Turn                 | 39,834                 |
| Avg Output/Turn                | 3,890                  |
| Token Efficiency (out/in)      | 0.098                  |
| Net Cost (with Cache Discount) | $0.02164 (37.5% saved) |

## Tool Usage

| Metric            | Value                                                   |
| ----------------- | ------------------------------------------------------- |
| Total Tool Calls  | 13                                                      |
| Unique Tools Used | read_file, search_files, list_files, attempt_completion |
| Redundant Reads   | 0                                                       |
| Failed Tool Calls | 0                                                       |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| read_file          | 8     |
| search_files       | 3     |
| list_files         | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 62.8s |
| Avg per Turn  | 15.7s |
| Fastest Turn  | 2.9s  |
| Slowest Turn  | 32.0s |

## Reasoning

| Metric                   | Value |
| ------------------------ | ----- |
| Turns with Reasoning     | 4 / 4 |
| Avg Reasoning Chars/Turn | 5068  |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (83/100)
- 🔄 1 wasted turn(s) with no useful tool calls
- 🧠 Thinking mode active — 4 turn(s) with reasoning (5068 avg chars)
- ⚡ 2 turn(s) batched multiple read-only tools
- ✅ Outcome Verification PASSED
