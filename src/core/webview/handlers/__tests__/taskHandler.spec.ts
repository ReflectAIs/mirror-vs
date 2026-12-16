import { describe, it, expect, vi, beforeEach } from "vitest"
import { handleAskResponse } from "../taskHandler"
import { MirrorProvider } from "../../MirrorProvider"
import type { WebviewMessage } from "@mirror-vs/types"

describe("handleAskResponse", () => {
	let mockProvider: any

	beforeEach(() => {
		vi.clearAllMocks()
		mockProvider = {
			getState: vi.fn().mockResolvedValue({}),
			getCurrentTask: vi.fn(),
			getLiveTask: vi.fn((id) => mockProvider.getCurrentTask()),
		}
	})

	it("immediately initiates task loop on messageResponse when task is idle and not waiting on ask", async () => {
		const sayMock = vi.fn().mockResolvedValue(undefined)
		const initiateTaskLoopMock = vi.fn().mockResolvedValue(undefined)
		const handleWebviewAskResponseMock = vi.fn()

		const mockTask = {
			taskId: "task-123",
			_started: true,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: undefined,
			idleAsk: undefined,
			resumableAsk: undefined,
			interactiveAsk: undefined,
			askResponse: undefined,
			mirrorMessages: [],
			say: sayMock,
			initiateTaskLoop: initiateTaskLoopMock,
			handleWebviewAskResponse: handleWebviewAskResponseMock,
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		const message: WebviewMessage = {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "Check this project for malware.",
			images: [],
		}

		await handleAskResponse(mockProvider as unknown as MirrorProvider, message)

		// Must NOT call handleWebviewAskResponse (which would swallow the message)
		expect(handleWebviewAskResponseMock).not.toHaveBeenCalled()

		// Must announce user_feedback and kick off initiateTaskLoop
		expect(sayMock).toHaveBeenCalledWith("user_feedback", "Check this project for malware.", [])
		expect(initiateTaskLoopMock).toHaveBeenCalledTimes(1)
		expect(initiateTaskLoopMock).toHaveBeenCalledWith([
			{
				type: "text",
				text: "<user_message>\nCheck this project for malware.\n</user_message>",
			},
		])
	})

	it("routes to handleWebviewAskResponse when task is actively waiting on an ask (isWaitingOnAsk is true)", async () => {
		const handleWebviewAskResponseMock = vi.fn()
		const initiateTaskLoopMock = vi.fn()

		const mockTask = {
			taskId: "task-123",
			_started: true,
			isLoopActive: true,
			isWaitingOnAsk: true,
			taskAsk: undefined,
			mirrorMessages: [{ type: "ask", ask: "followup", text: "What should I do?", isAnswered: false }],
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: vi.fn().mockResolvedValue(undefined),
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		const message: WebviewMessage = {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "User response to ask",
			images: [],
		}

		await handleAskResponse(mockProvider as unknown as MirrorProvider, message)

		expect(handleWebviewAskResponseMock).toHaveBeenCalledWith("messageResponse", "User response to ask", [])
		// AskFollowupQuestionTool records the response after ask() resolves.
		// Recording it here too would create two transcript entries.
		expect(mockTask.say).not.toHaveBeenCalled()
		expect(initiateTaskLoopMock).not.toHaveBeenCalled()
	})

	it("resumes the task with a custom message when an ask is stale and no longer waiting", async () => {
		const lastAsk = { type: "ask", ask: "followup", text: "What should I do?", isAnswered: false }
		const sayMock = vi.fn().mockResolvedValue(undefined)
		const initiateTaskLoopMock = vi.fn().mockResolvedValue(undefined)
		const handleWebviewAskResponseMock = vi.fn()
		const mockTask = {
			taskId: "task-stale-ask",
			_started: true,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: lastAsk,
			idleAsk: lastAsk,
			mirrorMessages: [lastAsk],
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: sayMock,
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		await handleAskResponse(mockProvider as unknown as MirrorProvider, {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "Use the fallback approach and continue.",
			images: [],
		})

		expect(lastAsk.isAnswered).toBe(true)
		expect(mockTask.idleAsk).toBeUndefined()
		expect(sayMock).toHaveBeenCalledTimes(1)
		expect(sayMock).toHaveBeenCalledWith("user_feedback", "Use the fallback approach and continue.", [])
		expect(handleWebviewAskResponseMock).not.toHaveBeenCalled()
		expect(initiateTaskLoopMock).toHaveBeenCalledWith([
			{
				type: "text",
				text: "<user_message>\nUse the fallback approach and continue.\n</user_message>",
			},
		])
	})

	it("starts a fresh turn instead of answering a stale ask flag after the ask was already answered", async () => {
		const sayMock = vi.fn().mockResolvedValue(undefined)
		const initiateTaskLoopMock = vi.fn().mockResolvedValue(undefined)
		const handleWebviewAskResponseMock = vi.fn()
		const lastAsk = { type: "ask", ask: "followup", text: "What should I do?", isAnswered: true }
		const mockTask = {
			taskId: "task-stale-answered-ask",
			_started: true,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: lastAsk,
			idleAsk: lastAsk,
			mirrorMessages: [lastAsk],
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: sayMock,
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		await handleAskResponse(mockProvider as unknown as MirrorProvider, {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "Continue with the other option.",
			images: [],
		})

		expect(sayMock).toHaveBeenCalledTimes(1)
		expect(handleWebviewAskResponseMock).not.toHaveBeenCalled()
		expect(initiateTaskLoopMock).toHaveBeenCalledTimes(1)
	})

	it("persists a custom response to a live command-output ask exactly once", async () => {
		const sayMock = vi.fn().mockResolvedValue(undefined)
		const handleWebviewAskResponseMock = vi.fn()
		const mockTask = {
			taskId: "task-command-output",
			_started: true,
			isLoopActive: true,
			isWaitingOnAsk: true,
			taskAsk: { type: "ask", ask: "command_output", text: "" },
			mirrorMessages: [{ type: "ask", ask: "command_output", text: "" }],
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			say: sayMock,
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		await handleAskResponse(mockProvider as unknown as MirrorProvider, {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "Stop the process if it is still blocked.",
			images: [],
		})

		expect(sayMock).toHaveBeenCalledTimes(1)
		expect(handleWebviewAskResponseMock).toHaveBeenCalledWith(
			"messageResponse",
			"Stop the process if it is still blocked.",
			[],
		)
	})

	it("routes to handleWebviewAskResponse on button response (yesButtonClicked)", async () => {
		const handleWebviewAskResponseMock = vi.fn()
		const initiateTaskLoopMock = vi.fn()

		const mockTask = {
			taskId: "task-123",
			_started: true,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: undefined,
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: vi.fn(),
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		const message: WebviewMessage = {
			type: "askResponse",
			askResponse: "yesButtonClicked",
		}

		await handleAskResponse(mockProvider as unknown as MirrorProvider, message)

		expect(handleWebviewAskResponseMock).toHaveBeenCalledWith("yesButtonClicked", "", [])
		expect(initiateTaskLoopMock).not.toHaveBeenCalled()
	})

	it("injects in-between message when task loop is active and not waiting on ask", async () => {
		const injectInBetweenMessageMock = vi.fn().mockResolvedValue(undefined)
		const initiateTaskLoopMock = vi.fn()

		const mockTask = {
			taskId: "task-123",
			_started: true,
			isLoopActive: true,
			isWaitingOnAsk: false,
			taskAsk: undefined,
			handleWebviewAskResponse: vi.fn(),
			initiateTaskLoop: initiateTaskLoopMock,
			injectInBetweenMessage: injectInBetweenMessageMock,
			say: vi.fn(),
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		const message: WebviewMessage = {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "Steering message while task is running",
			images: [],
		}

		await handleAskResponse(mockProvider as unknown as MirrorProvider, message)

		expect(injectInBetweenMessageMock).toHaveBeenCalledWith(
			"Steering message while task is running",
			[],
			"user_feedback",
		)
		expect(initiateTaskLoopMock).not.toHaveBeenCalled()
	})

	it("resumes interrupted/restored task when Run (yesButtonClicked) is clicked with no live ask awaiting without wiping history", async () => {
		const initiateTaskLoopMock = vi.fn()
		const startWithContentMock = vi.fn()
		const handleWebviewAskResponseMock = vi.fn()
		const lastMsg = { type: "ask", ask: "command", text: "npm run test:live", isAnswered: false }

		const mockTask = {
			taskId: "task-interrupted",
			_started: false,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: undefined,
			mirrorMessages: [lastMsg],
			handleWebviewAskResponse: handleWebviewAskResponseMock,
			startWithContent: startWithContentMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: vi.fn().mockResolvedValue(undefined),
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		await handleAskResponse(mockProvider as unknown as MirrorProvider, {
			type: "askResponse",
			askResponse: "yesButtonClicked",
		})

		expect(handleWebviewAskResponseMock).not.toHaveBeenCalled()
		expect(startWithContentMock).not.toHaveBeenCalled()
		expect(lastMsg.isAnswered).toBe(true)
		expect(initiateTaskLoopMock).toHaveBeenCalledWith([
			{
				type: "text",
				text: expect.stringContaining("npm run test:live"),
			},
		])
	})

	it("preserves existing chat history when sending a new text message on a restored task (_started === false)", async () => {
		const initiateTaskLoopMock = vi.fn()
		const startWithContentMock = vi.fn()
		const sayMock = vi.fn().mockResolvedValue(undefined)

		const mockTask = {
			taskId: "task-restored",
			_started: false,
			isLoopActive: false,
			isWaitingOnAsk: false,
			taskAsk: undefined,
			mirrorMessages: [{ type: "say", say: "text", text: "Previous chat message", ts: 1000 }],
			handleWebviewAskResponse: vi.fn(),
			startWithContent: startWithContentMock,
			initiateTaskLoop: initiateTaskLoopMock,
			say: sayMock,
		}
		mockProvider.getCurrentTask.mockReturnValue(mockTask)

		await handleAskResponse(mockProvider as unknown as MirrorProvider, {
			type: "askResponse",
			askResponse: "messageResponse",
			text: "All done now?",
			images: [],
		})

		expect(startWithContentMock).not.toHaveBeenCalled()
		expect(sayMock).toHaveBeenCalledWith("user_feedback", "All done now?", [])
		expect(initiateTaskLoopMock).toHaveBeenCalledWith([
			{
				type: "text",
				text: "<user_message>\nAll done now?\n</user_message>",
			},
		])
	})
})
