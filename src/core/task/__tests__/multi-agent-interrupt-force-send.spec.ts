import { describe, it, expect, vi, beforeEach } from "vitest"
import { handleForceSendQueuedMessage, handleQueueMessage } from "../../webview/handlers/queueHandler"
import { sleepTool } from "../../tools/SleepTool"
import { TerminalRegistry } from "../../../integrations/terminal/TerminalRegistry"

vi.mock("../../../integrations/terminal/TerminalRegistry", () => ({
	TerminalRegistry: {
		getTerminals: vi.fn().mockReturnValue([]),
	},
}))

vi.mock("../../webview/handlers/_helpers", () => ({
	resolveIncomingImages: vi.fn(async (_provider: any, payload: { text?: string; images?: string[] }) => ({
		text: payload.text ?? "",
		images: payload.images,
	})),
}))

function createMockTask(taskId: string, overrides: Record<string, any> = {}) {
	const messages: Array<{ id: string; text: string; images?: string[] }> = []
	return {
		taskId,
		abort: false,
		abandoned: false,
		isLoopActive: false,
		isWaitingOnAsk: false,
		_started: true,
		taskAsk: undefined as any,
		inBetweenMessages: [] as Array<{ text: string; images?: string[] }>,
		messageQueueService: {
			messages,
			addMessage: vi.fn((text: string, images?: string[]) => {
				messages.push({ id: `q-${messages.length + 1}`, text, images })
			}),
			removeMessage: vi.fn((id: string) => {
				const idx = messages.findIndex((m) => m.id === id)
				if (idx === -1) return false
				messages.splice(idx, 1)
				return true
			}),
			dequeueMessage: vi.fn(() => messages.shift()),
			updateMessage: vi.fn(),
		},
		handleWebviewAskResponse: vi.fn(),
		injectInBetweenMessage: vi.fn(async (text: string, images?: string[]) => {
			overrides.inBetweenMessages?.push({ text, images })
		}),
		say: vi.fn().mockResolvedValue(undefined),
		initiateTaskLoop: vi.fn().mockResolvedValue(undefined),
		...overrides,
	}
}

function createMockProvider(tasks: Map<string, any>, activeTaskId: string) {
	return {
		getLiveTask: vi.fn((id?: string) => (id ? tasks.get(id) : tasks.get(activeTaskId))),
		getCurrentTask: vi.fn(() => tasks.get(activeTaskId)),
		postStateToWebviewWithoutMirrorMessages: vi.fn().mockResolvedValue(undefined),
	} as any
}

describe("Multi-agent isolation, interrupt/resume, and force-send steering", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(TerminalRegistry.getTerminals).mockReturnValue([])
	})

	describe("Force-send queued messages (handleForceSendQueuedMessage)", () => {
		it("removes queued item and answers active ask immediately when isWaitingOnAsk is true", async () => {
			const task = createMockTask("task-ask", { isWaitingOnAsk: true })
			task.messageQueueService.messages.push({ id: "m1", text: "Answer right now" })
			const provider = createMockProvider(new Map([[task.taskId, task]]), task.taskId)

			await handleForceSendQueuedMessage(provider, {
				type: "forceSendQueuedMessage",
				taskId: task.taskId,
				payload: { id: "m1", text: "Answer right now" },
			} as any)

			expect(task.messageQueueService.removeMessage).toHaveBeenCalledWith("m1")
			expect(task.handleWebviewAskResponse).toHaveBeenCalledWith("messageResponse", "Answer right now", undefined)
			expect(task.injectInBetweenMessage).not.toHaveBeenCalled()
			expect(provider.postStateToWebviewWithoutMirrorMessages).toHaveBeenCalledTimes(2)
		})

		it("injects steering message immediately when isLoopActive is true", async () => {
			const task = createMockTask("task-active", { isLoopActive: true })
			task.messageQueueService.messages.push({ id: "m2", text: "Pivot to fix tests first" })
			const provider = createMockProvider(new Map([[task.taskId, task]]), task.taskId)

			await handleForceSendQueuedMessage(provider, {
				type: "forceSendQueuedMessage",
				taskId: task.taskId,
				payload: { id: "m2", text: "Pivot to fix tests first" },
			} as any)

			expect(task.messageQueueService.messages).toHaveLength(0)
			expect(task.injectInBetweenMessage).toHaveBeenCalledWith("Pivot to fix tests first", undefined)
			expect(task.initiateTaskLoop).not.toHaveBeenCalled()
			expect(provider.postStateToWebviewWithoutMirrorMessages).toHaveBeenCalled()
		})

		it("resumes an idle/interrupted task immediately when force-sending a queued message", async () => {
			const task = createMockTask("task-idle", { isLoopActive: false, isWaitingOnAsk: false, abort: true })
			task.messageQueueService.messages.push({ id: "m3", text: "Continue from step 2" })
			const provider = createMockProvider(new Map([[task.taskId, task]]), task.taskId)

			await handleForceSendQueuedMessage(provider, {
				type: "forceSendQueuedMessage",
				taskId: task.taskId,
				payload: { id: "m3", text: "Continue from step 2" },
			} as any)

			expect(task.abort).toBe(false)
			expect(task.say).toHaveBeenCalledWith("user_feedback", "Continue from step 2", undefined)
			expect(task.initiateTaskLoop).toHaveBeenCalledWith([
				expect.objectContaining({
					type: "text",
					text: "<user_message>\nContinue from step 2\n</user_message>",
				}),
			])
		})

		it("falls back to matching queued message by text when ID does not match", async () => {
			const task = createMockTask("task-fallback", { isLoopActive: true })
			task.messageQueueService.messages.push({ id: "real-id", text: "Fallback text" })
			const provider = createMockProvider(new Map([[task.taskId, task]]), task.taskId)

			await handleForceSendQueuedMessage(provider, {
				type: "forceSendQueuedMessage",
				taskId: task.taskId,
				payload: { id: "stale-id", text: "Fallback text" },
			} as any)

			expect(task.messageQueueService.messages).toHaveLength(0)
			expect(task.injectInBetweenMessage).toHaveBeenCalledWith("Fallback text", undefined)
		})
	})

	describe("Multi-agent / multi-tab isolation", () => {
		it("routes force-send and queue messages strictly to the targeted live task", async () => {
			const parentTask = createMockTask("parent-1", { isLoopActive: true })
			const childTask = createMockTask("child-1", { isLoopActive: true })
			const tasks = new Map([
				[parentTask.taskId, parentTask],
				[childTask.taskId, childTask],
			])
			const provider = createMockProvider(tasks, parentTask.taskId)

			await handleForceSendQueuedMessage(provider, {
				type: "forceSendQueuedMessage",
				taskId: childTask.taskId,
				payload: { id: "c1", text: "Child-only steering" },
			} as any)

			expect(childTask.injectInBetweenMessage).toHaveBeenCalledWith("Child-only steering", undefined)
			expect(parentTask.injectInBetweenMessage).not.toHaveBeenCalled()

			await handleQueueMessage(provider, {
				type: "queueMessage",
				taskId: parentTask.taskId,
				text: "Parent-only queued",
			} as any)

			expect(parentTask.messageQueueService.addMessage).toHaveBeenCalledWith("Parent-only queued", undefined)
			expect(childTask.messageQueueService.addMessage).not.toHaveBeenCalled()
		})
	})

	describe("Interrupt & resume behavior during sleep", () => {
		it("exits SleepTool immediately on abort and resumes cleanly on next call", async () => {
			const task = createMockTask("task-sleep")
			setTimeout(() => {
				task.abort = true
			}, 120)

			const start = Date.now()
			const results: string[] = []
			await sleepTool.execute({ seconds: 10, reason: "Waiting" }, task as any, {
				pushToolResult: (r) => results.push(String(r)),
				handleError: vi.fn(),
				askApproval: vi.fn(),
			})
			expect(Date.now() - start).toBeLessThan(1000)
			expect(results[0]).toContain("Paused for")

			// Resume after clearing abort
			task.abort = false
			const resumedResults: string[] = []
			await sleepTool.execute({ seconds: 1, reason: "Resumed" }, task as any, {
				pushToolResult: (r) => resumedResults.push(String(r)),
				handleError: vi.fn(),
				askApproval: vi.fn(),
			})
			expect(resumedResults[0]).toContain("Resumed")
		})

		it("wakes SleepTool immediately when a force-sent message lands in messageQueueService", async () => {
			const task = createMockTask("task-sleep-wake")
			setTimeout(() => {
				task.messageQueueService.messages.push({ id: "wake-1", text: "Interrupt sleep now" })
			}, 120)

			const start = Date.now()
			const results: string[] = []
			await sleepTool.execute({ seconds: 10, reason: "Waiting for server" }, task as any, {
				pushToolResult: (r) => results.push(String(r)),
				handleError: vi.fn(),
				askApproval: vi.fn(),
			})
			expect(Date.now() - start).toBeLessThan(1000)
			expect(results[0]).toContain("Paused for")
		})
	})
})
