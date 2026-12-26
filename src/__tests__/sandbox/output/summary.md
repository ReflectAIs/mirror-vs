# 📋 Sandbox Test Summary & SOTA Benchmark

| Scenario                        | Grade            | Score | Cache Hit % | Cost Savings | Turns | Tools | Redundant Reads | Errors | Tokens (In/Out)  | Cost     | Status |
| ------------------------------- | ---------------- | ----- | ----------- | ------------ | ----- | ----- | --------------- | ------ | ---------------- | -------- | ------ |
| koko_long_full_hardening_pass   | **Frontier (A)** | 85    | 94.0%       | 84.6%        | 13    | 13    | 0               | 0      | 355,530 / 11,796 | $0.01196 | ✅     |
| koko_long_architecture_and_gaps | **Frontier (A)** | 83    | 41.7%       | 37.5%        | 4     | 13    | 0               | 0      | 159,335 / 15,559 | $0.02164 | ✅     |

---

# 📊 Sandbox Test Report: koko_long_full_hardening_pass

**Model**: deepseek/deepseek-v4.1-flash
**Benchmark Grade**: **Frontier (A)** (Score: 85/100)
**Status**: ✅ Completed

## 🏆 Competitive SOTA Benchmark

| Metric             | Value            | Target (SOTA) |
| ------------------ | ---------------- | ------------- |
| Benchmark Grade    | **Frontier (A)** | SOTA (A+)     |
| Efficiency Score   | 85 / 100         | > 85          |
| Cache Hit Rate     | 94.0%            | > 80%         |
| Cache Cost Savings | 84.6%            | > 60%         |
| Redundant Reads    | 0                | 0             |

## Turn Efficiency

| Metric              | Value |
| ------------------- | ----- |
| Total Turns         | 13    |
| Wasted Turns        | 0     |
| Turns to Completion | 13    |

## Token & Cache Economics

| Metric                         | Value                  |
| ------------------------------ | ---------------------- |
| Total Input Tokens             | 355,530                |
| Cached Input Tokens            | 334,080 (94.0%)        |
| Total Output Tokens            | 11,796                 |
| Avg Input/Turn                 | 27,348                 |
| Avg Output/Turn                | 907                    |
| Token Efficiency (out/in)      | 0.033                  |
| Net Cost (with Cache Discount) | $0.01196 (84.6% saved) |

## Tool Usage

| Metric            | Value                                                                   |
| ----------------- | ----------------------------------------------------------------------- |
| Total Tool Calls  | 13                                                                      |
| Unique Tools Used | edit_file, read_file, execute_command, search_files, attempt_completion |
| Redundant Reads   | 0                                                                       |
| Failed Tool Calls | 0                                                                       |

### Tool Call Breakdown

| Tool               | Count |
| ------------------ | ----- |
| edit_file          | 8     |
| execute_command    | 2     |
| read_file          | 1     |
| search_files       | 1     |
| attempt_completion | 1     |

## Latency

| Metric        | Value |
| ------------- | ----- |
| Total Latency | 48.3s |
| Avg per Turn  | 3.7s  |
| Fastest Turn  | 1.0s  |
| Slowest Turn  | 14.7s |

## Reasoning

| Metric                   | Value   |
| ------------------------ | ------- |
| Turns with Reasoning     | 13 / 13 |
| Avg Reasoning Chars/Turn | 2136    |

## Behavioral Signals

- 🏆 SOTA Benchmark Grade: Frontier (A) (85/100)
- ⚡ High Cache Efficiency: 94% KV cache hit rate (~84.6% cost savings)
- 🧠 Thinking mode active — 13 turn(s) with reasoning (2136 avg chars)
- ✅ Outcome Verification PASSED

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
