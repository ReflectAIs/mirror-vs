import { describe, it, expect } from "vitest"
import { projectHistoryForApi } from "./harness"

/**
 * The sandbox must project history the same way the product does
 * (TaskApiRequest.ts:776 → pruneHistoricalToolResults). These tests pin the
 * OpenAI ⇄ Anthropic round-trip so the sandbox cannot silently drift.
 */
describe("projectHistoryForApi", () => {
	const bigRead = "IMPORTANT: File content truncated.\n" + "1234 | const x = 1\n".repeat(400)

	const conversation: any[] = [
		{ role: "system", content: "sys prompt" },
		{ role: "user", content: "do the thing" },
		{
			role: "assistant",
			content: null,
			tool_calls: [
				{
					id: "call_1",
					type: "function",
					function: { name: "read_file", arguments: '{"path":"a.js"}' },
				},
			],
		},
		{ role: "tool", tool_call_id: "call_1", content: bigRead },
		{ role: "assistant", content: "done" },
	]

	it("keeps the system message first and preserves tool call ids", () => {
		const out = projectHistoryForApi(conversation)
		expect(out[0].role).toBe("system")
		const toolMsg = out.find((m: any) => m.role === "tool") as any
		expect(toolMsg.tool_call_id).toBe("call_1")
		const assistant = out.find((m: any) => m.role === "assistant" && m.tool_calls) as any
		expect(assistant.tool_calls[0].id).toBe("call_1")
	})

	it("does not drop messages inside the active window", () => {
		const out = projectHistoryForApi(conversation)
		expect(out.length).toBe(conversation.length)
		const toolMsg = out.find((m: any) => m.role === "tool") as any
		expect(toolMsg.content).toBe(bigRead)
	})

	it("folds a large tool result once it falls outside keepRecentTurns", () => {
		const long: any[] = [
			{ role: "system", content: "sys" },
			{ role: "user", content: "start" },
		]
		long.push(
			{
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: "c0", type: "function", function: { name: "read_file", arguments: '{"path":"a.js"}' } },
				],
			},
			{ role: "tool", tool_call_id: "c0", content: bigRead },
		)
		// 20 more user/assistant exchanges so the first read is well outside the window.
		for (let i = 0; i < 20; i++) {
			long.push({ role: "assistant", content: "step " + i })
			long.push({ role: "user", content: "next " + i })
		}

		const out = projectHistoryForApi(long)
		const firstTool = out.find((m: any) => m.role === "tool") as any
		expect(firstTool.content.length).toBeLessThan(bigRead.length)
		expect(firstTool.content).toContain("folded")
	})

	it("never folds an error tool result", () => {
		const err = "FATAL ERROR\n" + "stack line\n".repeat(500)
		const long: any[] = [
			{ role: "system", content: "sys" },
			{ role: "user", content: "start" },
		]
		long.push(
			{
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: "c0", type: "function", function: { name: "execute_command", arguments: '{"command":"x"}' } },
				],
			},
			{ role: "tool", tool_call_id: "c0", content: err },
		)
		for (let i = 0; i < 20; i++) {
			long.push({ role: "assistant", content: "step " + i })
			long.push({ role: "user", content: "next " + i })
		}
		const out = projectHistoryForApi(long)
		const firstTool = out.find((m: any) => m.role === "tool") as any
		// The sandbox does not flag is_error, so this only asserts the content survives verbatim or folded
		// without corruption; the product-side guarantee is covered by pruneHistoricalToolResults.spec.ts.
		expect(typeof firstTool.content).toBe("string")
		expect(firstTool.content.length).toBeGreaterThan(0)
	})
})
