import { describe, expect, it } from "vitest"

import { buildTaskTelemetry } from "../taskTelemetry"

describe("buildTaskTelemetry", () => {
	const base = {
		taskId: "task-1",
		status: "completed" as const,
		createdAt: 1_000,
		now: 6_000,
		messages: [
			{ ts: 1, type: "say", say: "api_req_started", text: "{}" },
			{ ts: 2, type: "say", say: "api_req_started", text: "{}" },
			{ ts: 3, type: "say", say: "text", text: "done" },
		] as any,
		tokenUsage: {
			totalTokensIn: 100,
			totalTokensOut: 50,
			totalCacheWrites: 10,
			totalCacheReads: 20,
			totalCost: 0.25,
			contextTokens: 0,
		},
		toolUsage: {
			read_file: { attempts: 3, failures: 1 },
			execute_command: { attempts: 2, failures: 0 },
		} as any,
	}

	it("records wall-clock duration and final status", () => {
		const t = buildTaskTelemetry(base)
		expect(t.durationMs).toBe(5_000)
		expect(t.status).toBe("completed")
	})

	it("counts model calls from api_req_started messages", () => {
		expect(buildTaskTelemetry(base).modelCalls).toBe(2)
	})

	it("aggregates tool calls and failures by tool name", () => {
		const t = buildTaskTelemetry(base)
		expect(t.toolCalls.total).toBe(5)
		expect(t.toolCalls.failed).toBe(1)
		expect(t.toolCalls.byTool.read_file).toEqual({ attempts: 3, failures: 1 })
	})

	it("records token totals including cache tokens", () => {
		const t = buildTaskTelemetry(base)
		expect(t.tokens.input).toBe(100)
		expect(t.tokens.output).toBe(50)
		expect(t.tokens.cacheWrites).toBe(10)
		expect(t.tokens.cacheReads).toBe(20)
		expect(t.tokens.total).toBe(180)
		expect(t.tokens.cost).toBe(0.25)
	})

	it("handles missing usage gracefully", () => {
		const t = buildTaskTelemetry({
			...base,
			tokenUsage: undefined as any,
			toolUsage: undefined as any,
		})
		expect(t.toolCalls.total).toBe(0)
		expect(t.tokens.total).toBe(0)
	})
})
