import { describe, it, expect, vi } from "vitest"
import { compactStaleToolResults, manageContext, truncateWithTokenReduction } from "../index"
import type { ApiMessage } from "../../task-persistence/apiMessages"
import type { ApiHandler } from "../../../api"

function makeToolResultMsg(id: string, text: string, isError = false): ApiMessage {
	return {
		role: "user",
		content: [
			{
				type: "tool_result",
				tool_use_id: id,
				content: text,
				...(isError ? { is_error: true } : {}),
			},
		],
	}
}

function makeAssistantMsg(text: string): ApiMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
	}
}

describe("compactStaleToolResults (token-saving micro-compaction)", () => {
	it("compacts oversized tool_result blocks older than keepRecentMessages while preserving recent turns", () => {
		const largeOutput = Array.from({ length: 120 }, (_, i) => `line ${i}: const x_${i} = ${i};`).join("\n")
		const recentOutput = Array.from({ length: 120 }, (_, i) => `recent ${i}: value = ${i};`).join("\n")

		const messages: ApiMessage[] = [
			makeToolResultMsg("tool_old_1", largeOutput),
			makeAssistantMsg("ack 1"),
			makeToolResultMsg("tool_old_2", largeOutput),
			makeAssistantMsg("ack 2"),
			// Recent window (last 4 messages)
			makeToolResultMsg("tool_recent_1", recentOutput),
			makeAssistantMsg("ack recent 1"),
			makeToolResultMsg("tool_recent_2", recentOutput),
			makeAssistantMsg("ack recent 2"),
		]

		const beforeChars = JSON.stringify(messages).length
		const result = compactStaleToolResults(messages, { keepRecentMessages: 4, minChars: 1000 })
		const afterChars = JSON.stringify(result.messages).length

		expect(result.compactedCount).toBe(2)
		expect(result.charsSaved).toBeGreaterThan(5000)
		expect(afterChars).toBeLessThan(beforeChars * 0.65)

		// Old tool results compacted with metadata stub & preserved tool_use_id
		const oldBlock1 = (result.messages[0].content as any[])[0]
		expect(oldBlock1.tool_use_id).toBe("tool_old_1")
		expect(oldBlock1.content).toContain("[Compacted tool result")
		expect(oldBlock1.content).toContain("120 lines")

		// Recent tool results untouched
		const recentBlock1 = (result.messages[4].content as any[])[0]
		expect(recentBlock1.content).toBe(recentOutput)
	})

	it("preserves error tool_result blocks, small results, and image tool_results", () => {
		const largeError = "E".repeat(3000)
		const smallResult = "ok"
		const messages: ApiMessage[] = [
			makeToolResultMsg("err_1", largeError, true),
			makeToolResultMsg("small_1", smallResult),
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "img_1",
						content: [
							{ type: "text", text: "A".repeat(2500) },
							{ type: "image", source: { type: "base64", media_type: "image/png", data: "abc" } },
						],
					},
				],
			},
			makeAssistantMsg("recent"),
		]

		const result = compactStaleToolResults(messages, { keepRecentMessages: 1, minChars: 1500 })
		expect(result.compactedCount).toBe(0)
		expect(result.charsSaved).toBe(0)
		expect(result.messages).toBe(messages)
	})

	it("runs automatically in manageContext when conversation approaches context limit without needing full condensation", async () => {
		const largeOutput = "x".repeat(5000)
		const messages: ApiMessage[] = []
		for (let i = 0; i < 8; i++) {
			messages.push(makeToolResultMsg(`t_${i}`, largeOutput))
			messages.push(makeAssistantMsg(`ok_${i}`))
		}

		const mockApiHandler = {
			countTokens: vi.fn().mockResolvedValue(100),
		} as unknown as ApiHandler

		const res = await manageContext({
			messages,
			totalTokens: 70_000,
			contextWindow: 128_000,
			apiHandler: mockApiHandler,
			autoCondenseContext: true,
			autoCondenseContextPercent: 85,
			systemPrompt: "system",
			taskId: "task-compact-test",
			profileThresholds: {},
			currentProfileId: "default",
		})

		// Should compact older tool_results without firing condensation
		expect(res.summary).toBe("")
		const oldBlock = (res.messages[0].content as any[])[0]
		expect(oldBlock.content).toContain("[Compacted tool result")
		// Recent messages remain intact
		const latestToolBlock = (res.messages[res.messages.length - 2].content as any[])[0]
		expect(latestToolBlock.content).toBe(largeOutput)
	})

	it("quantizes compaction cutoff across consecutive turns to preserve prompt-cache prefix stability", () => {
		const largeOutput = "z".repeat(2500)
		const messages: ApiMessage[] = [
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "read_1", name: "read_file", input: { path: "src/auth.ts" } }],
			},
			makeToolResultMsg("read_1", largeOutput),
			makeAssistantMsg("turn 1 done"),
			{ role: "user", content: "next" },
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "read_2", name: "read_file", input: { path: "src/db.ts" } }],
			},
			makeToolResultMsg("read_2", largeOutput),
			makeAssistantMsg("turn 2 done"),
			{ role: "user", content: "keep going" },
			makeAssistantMsg("working"),
		]

		const r1 = compactStaleToolResults(messages, { keepRecentMessages: 4, minChars: 1000, quantizeBlockSize: 4 })
		// rawCutoff = 9 - 4 = 5 -> quantized cutoffIndex = 4 (includes src/auth.ts stub)
		expect(r1.cutoffIndex).toBe(4)
		expect((r1.messages[1].content as any[])[0].content).toContain("read_file: src/auth.ts")

		// Adding 2 more messages (length = 11 -> rawCutoff = 7 -> still quantized cutoffIndex = 4!)
		const messagesPlusOneTurn: ApiMessage[] = [
			...messages,
			{ role: "user", content: "more" },
			makeAssistantMsg("still working"),
		]
		const r2 = compactStaleToolResults(messagesPlusOneTurn, {
			keepRecentMessages: 4,
			minChars: 1000,
			quantizeBlockSize: 4,
		})
		expect(r2.cutoffIndex).toBe(4)
		// Byte-for-byte identical compacted prefix for prompt cache hit
		expect(JSON.stringify(r2.messages.slice(0, 4))).toBe(JSON.stringify(r1.messages.slice(0, 4)))
	})

	it("preserves files under default 4500 chars and never compacts SKILL.md or skill outputs", () => {
		const smallFile = "x".repeat(3000)
		const largeSkill = "s".repeat(8000)
		const messages: ApiMessage[] = [
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "read_small", name: "read_file", input: { path: "src/App.tsx" } }],
			},
			makeToolResultMsg("read_small", smallFile),
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "read_skill", name: "read_file", input: { path: "skills/ui/SKILL.md" } },
				],
			},
			makeToolResultMsg("read_skill", largeSkill),
			makeAssistantMsg("done"),
			{ role: "user", content: "next" },
			makeAssistantMsg("working"),
			{ role: "user", content: "continue" },
		]

		const result = compactStaleToolResults(messages, { keepRecentMessages: 4, quantizeBlockSize: 4 })
		expect(result.compactedCount).toBe(0)
		expect((result.messages[1].content as any[])[0].content).toBe(smallFile)
		expect((result.messages[3].content as any[])[0].content).toBe(largeSkill)
	})

	it("retries truncation more aggressively and never accepts a result that increases tokens", async () => {
		const messages: ApiMessage[] = [
			makeToolResultMsg("t_0", "a".repeat(200)),
			makeAssistantMsg("ok 0"),
			makeToolResultMsg("t_1", "b".repeat(200)),
			makeAssistantMsg("ok 1"),
			makeToolResultMsg("t_2", "c".repeat(200)),
			makeAssistantMsg("ok 2"),
			makeToolResultMsg("t_3", "d".repeat(2000)),
			makeAssistantMsg("ok 3"),
		]

		// First call (50% truncation) returns 5000 tokens (> prevContextTokens 3000),
		// second call (75% truncation) returns 2000 tokens (< prevContextTokens 3000).
		const countTokens = vi.fn().mockResolvedValueOnce(5000).mockResolvedValueOnce(2000)
		const mockHandler = { countTokens } as unknown as ApiHandler

		const res = await truncateWithTokenReduction(messages, 3000, "sys", mockHandler, "task-1")
		expect(res.accepted).toBe(true)
		expect(res.newContextTokensAfterTruncation).toBe(2000)

		// If even 90% + compaction still exceeds prevContextTokens, reject it
		const alwaysLargerHandler = { countTokens: vi.fn().mockResolvedValue(9999) } as unknown as ApiHandler
		const rejected = await truncateWithTokenReduction(messages, 3000, "sys", alwaysLargerHandler, "task-1")
		expect(rejected.accepted).toBe(false)
	})
})
