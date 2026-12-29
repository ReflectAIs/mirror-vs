import { describe, it, expect, vi, beforeEach } from "vitest"
import { CustomHandler } from "../custom"

const mockCreate = vi.fn()

vi.mock("openai", () => ({
	default: vi.fn().mockImplementation(() => ({
		chat: {
			completions: {
				create: mockCreate,
			},
		},
	})),
}))

describe("CustomHandler v4.1-flash reasoning & prompt_cache_key", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mockCreate.mockResolvedValue({
			[Symbol.asyncIterator]: async function* () {
				yield { choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }
			},
		})
	})

	async function drain(handler: CustomHandler, metadata?: any) {
		for await (const _ of handler.createMessage("sys", [{ role: "user", content: "hi" }], metadata)) {
			// drain stream
		}
	}

	it("defaults reasoning.effort to low for v4.1-flash when unset", async () => {
		const handler = new CustomHandler({
			customBaseUrl: "https://inference.broadnet.ai/v1",
			customApiKey: "test-key",
			customModelId: "broadnet/deepseek-v4.1-flash",
		})
		await drain(handler)
		expect(mockCreate).toHaveBeenCalledWith(
			expect.objectContaining({
				reasoning: { effort: "low" },
				reasoning_effort: "low",
			}),
		)
	})

	it("respects explicit reasoningEffort for v4.1-flash", async () => {
		const handler = new CustomHandler({
			customBaseUrl: "https://inference.broadnet.ai/v1",
			customApiKey: "test-key",
			customModelId: "broadnet/deepseek-v4.1-flash",
			reasoningEffort: "high",
		})
		await drain(handler)
		expect(mockCreate).toHaveBeenCalledWith(
			expect.objectContaining({
				reasoning: { effort: "high" },
				reasoning_effort: "high",
			}),
		)
	})

	it("does not send reasoning param for non-v4.1-flash models", async () => {
		const handler = new CustomHandler({
			customBaseUrl: "https://api.openai.com/v1",
			customApiKey: "test-key",
			customModelId: "gpt-4o",
		})
		await drain(handler)
		const callArg = mockCreate.mock.calls[0][0]
		expect(callArg.reasoning).toBeUndefined()
	})

	it("forwards prompt_cache_key from metadata.taskId", async () => {
		const handler = new CustomHandler({
			customBaseUrl: "https://inference.broadnet.ai/v1",
			customApiKey: "test-key",
			customModelId: "broadnet/deepseek-v4.1-flash",
		})
		await drain(handler, { taskId: "task-abc-123" })
		expect(mockCreate).toHaveBeenCalledWith(
			expect.objectContaining({
				prompt_cache_key: "task-abc-123",
			}),
		)
	})
})
