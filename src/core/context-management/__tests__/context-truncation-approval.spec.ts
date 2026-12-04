import { describe, expect, it, vi } from "vitest"
import { checkAutoApproval } from "../../auto-approval"
import { manageContext } from "../index"
import * as condenseModule from "../../condense"
import type { ApiMessage } from "../../task-persistence/apiMessages"

describe("context_truncation approval and 60s autonomous timeout", () => {
	it("does not remove messages when allowTruncationFallback is false and condensation fails", async () => {
		const summarizeSpy = vi.spyOn(condenseModule, "summarizeConversation").mockResolvedValueOnce({
			messages: [],
			summary: "",
			cost: 0,
			error: "Condense API timeout",
		})

		const messages: ApiMessage[] = Array.from({ length: 20 }, (_, i) => ({
			role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
			content: `Message ${i} `.repeat(200),
			ts: i + 1,
		}))

		const mockApiHandler = {
			countTokens: vi.fn(async () => 500),
		} as any

		const result = await manageContext({
			messages,
			totalTokens: 190_000,
			contextWindow: 200_000,
			maxTokens: 8_192,
			apiHandler: mockApiHandler,
			autoCondenseContext: true,
			autoCondenseContextPercent: 80,
			systemPrompt: "sys",
			taskId: "task-1",
			profileThresholds: {},
			currentProfileId: "default",
			allowTruncationFallback: false,
		})

		expect(result.needsTruncationApproval).toBe(true)
		expect(result.error).toBe("Condense API timeout")
		expect(result.messages).toBe(messages)
		expect(result.truncationId).toBeUndefined()
		summarizeSpy.mockRestore()
	})

	it("requires manual user approval when autonomousMode is off", async () => {
		const decision = await checkAutoApproval({
			ask: "context_truncation",
			state: {
				autoApprovalEnabled: true,
				autonomousMode: false,
			},
		})
		expect(decision).toEqual({ decision: "ask" })
	})

	it("schedules 60s auto-approval timeout when autonomousMode is on", async () => {
		const decision = await checkAutoApproval({
			ask: "context_truncation",
			state: {
				autoApprovalEnabled: true,
				autonomousMode: true,
			},
		})
		expect(decision.decision).toBe("timeout")
		if (decision.decision === "timeout") {
			expect(decision.timeout).toBe(60_000)
			expect(decision.fn()).toEqual({ askResponse: "yesButtonClicked" })
		}
	})
})
