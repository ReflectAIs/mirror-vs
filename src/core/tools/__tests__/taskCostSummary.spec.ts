import { describe, it, expect } from "vitest"

import { buildTaskCostSummary, phaseForTool, type ToolCallRecord } from "../taskCostSummary"

describe("taskCostSummary", () => {
	describe("phaseForTool", () => {
		it("maps execute_command to Execution", () => {
			expect(phaseForTool("execute_command")).toBe("Execution")
		})

		it("maps read tools to Exploration", () => {
			expect(phaseForTool("read_file")).toBe("Exploration")
			expect(phaseForTool("search_files")).toBe("Exploration")
		})

		it("maps edit tools to Editing", () => {
			expect(phaseForTool("apply_diff")).toBe("Editing")
			expect(phaseForTool("write_to_file")).toBe("Editing")
		})

		it("maps unknown tools to Other", () => {
			expect(phaseForTool("mystery_tool")).toBe("Other")
		})
	})

	describe("buildTaskCostSummary", () => {
		const calls: ToolCallRecord[] = [
			{ tool: "read_file", durationMs: 100, tokens: 500 },
			{ tool: "read_file", durationMs: 120, tokens: 400 },
			{ tool: "execute_command", durationMs: 1_020_000, tokens: 200, label: "git filter-repo | tail -30" },
			{ tool: "execute_command", durationMs: 5_000, tokens: 15_000, label: "cat payload.js" },
			{ tool: "apply_diff", durationMs: 300, tokens: 800 },
		]

		it("totals duration, tokens, and calls", () => {
			const s = buildTaskCostSummary(calls)
			expect(s.totalCalls).toBe(5)
			expect(s.totalTokens).toBe(16_900)
			expect(s.totalDurationMs).toBe(1_025_520)
		})

		it("groups by phase and sorts by duration", () => {
			const s = buildTaskCostSummary(calls)
			expect(s.byPhase[0].phase).toBe("Execution")
			expect(s.byPhase[0].callCount).toBe(2)
			expect(s.byPhase.map((p) => p.phase)).toContain("Exploration")
			expect(s.byPhase.map((p) => p.phase)).toContain("Editing")
		})

		it("surfaces the 17-minute stall as the costliest call", () => {
			const s = buildTaskCostSummary(calls)
			expect(s.topCostliest[0].label).toBe("git filter-repo | tail -30")
		})

		it("surfaces the payload dump as a top cost", () => {
			const s = buildTaskCostSummary(calls)
			const labels = s.topCostliest.map((c) => c.label)
			expect(labels).toContain("cat payload.js")
		})

		it("respects topN", () => {
			const s = buildTaskCostSummary(calls, 2)
			expect(s.topCostliest).toHaveLength(2)
		})

		it("produces a readable report", () => {
			const s = buildTaskCostSummary(calls)
			expect(s.report).toContain("Task cost:")
			expect(s.report).toContain("By phase:")
			expect(s.report).toContain("Top")
		})

		it("handles an empty call list", () => {
			const s = buildTaskCostSummary([])
			expect(s.totalCalls).toBe(0)
			expect(s.byPhase).toHaveLength(0)
		})
	})
})
