// Regression guard for the risky-command confirmation surface.
//
// The impact summary of a risky command is model-facing context: it must ride
// along with the tool result and must never be rendered inside the approval
// prompt the user sees. In full autonomous mode nothing extra is surfaced.

import type { AskApproval, HandleError, PushToolResult } from "../../shared/tools"
import type { Task } from "../../core/task/Task"

vitest.mock("execa", () => ({
	execa: vitest.fn(),
}))

vitest.mock("fs/promises", () => ({
	default: {
		access: vitest.fn().mockResolvedValue(undefined),
	},
}))

vitest.mock("../../integrations/terminal/TerminalRegistry", () => ({
	TerminalRegistry: {
		getOrCreateTerminal: vitest.fn().mockResolvedValue({
			runCommand: vitest.fn().mockResolvedValue(undefined),
			getCurrentWorkingDirectory: vitest.fn().mockReturnValue("/test/workspace"),
		}),
		cleanupLingeringVsCodeTerminals: vitest.fn(),
	},
}))

vitest.mock("../../core/task/Task")

import * as executeCommandModule from "../../core/tools/ExecuteCommandTool"

const { executeCommandTool } = executeCommandModule

interface FakeTaskOptions {
	autonomous?: boolean
}

function makeTask({ autonomous = false }: FakeTaskOptions = {}) {
	const provider = {
		getState: vitest.fn().mockResolvedValue({
			terminalOutputLineLimit: 500,
			terminalOutputCharacterLimit: 100_000,
			terminalShellIntegrationDisabled: true,
			terminalOutputPreviewSize: undefined,
		}),
		postMessageToWebview: vitest.fn(),
		postStateToWebviewWithoutTaskHistory: vitest.fn(),
		contextProxy: {
			getValue: vitest.fn((key: string) => {
				if (key === "autonomousMode") return autonomous
				return undefined
			}),
		},
		context: {},
	}

	return {
		taskId: "task-risky-banner",
		cwd: "/test/workspace",
		consecutiveMistakeCount: 0,
		didRejectTool: false,
		lastMessageTs: Date.now(),
		ask: vitest.fn().mockResolvedValue(undefined),
		say: vitest.fn().mockResolvedValue(undefined),
		sayAndCreateMissingParamError: vitest.fn().mockResolvedValue("missing parameter"),
		mirrorIgnoreController: { validateCommand: vitest.fn().mockReturnValue(null) },
		recordToolUsage: vitest.fn(),
		recordToolError: vitest.fn(),
		recordPitfall: vitest.fn(),
		supersedePendingAsk: vitest.fn(),
		terminalProcess: undefined,
		api: { getModel: vitest.fn().mockReturnValue({ id: "test-model" }) },
		providerRef: { deref: vitest.fn().mockResolvedValue(provider) },
	}
}

function makeToolUse(command: string) {
	return {
		type: "tool_use" as const,
		name: "execute_command" as const,
		params: { command },
		nativeArgs: { command },
		partial: false,
	}
}

async function runCommand(command: string, options: FakeTaskOptions = {}) {
	const task = makeTask(options)
	const askApproval = vitest.fn().mockResolvedValue(true)
	const handleError = vitest.fn().mockResolvedValue(undefined)
	const pushToolResult = vitest.fn()

	await executeCommandTool.handle(task as unknown as Task, makeToolUse(command) as never, {
		askApproval: askApproval as unknown as AskApproval,
		handleError: handleError as unknown as HandleError,
		pushToolResult: pushToolResult as unknown as PushToolResult,
	})

	const approvalText = askApproval.mock.calls.length > 0 ? String(askApproval.mock.calls[0][1]) : ""
	const resultText = pushToolResult.mock.calls.length > 0 ? String(pushToolResult.mock.calls[0][0]) : ""
	return { task, askApproval, handleError, pushToolResult, approvalText, resultText }
}

describe("risky command confirmation surface", () => {
	beforeEach(() => {
		vitest.clearAllMocks()
		vitest.spyOn(executeCommandModule, "executeCommandInTerminal").mockResolvedValue([false, "Command executed"])
	})

	it("keeps the risk summary out of the approval prompt", async () => {
		const { approvalText, askApproval, resultText } = await runCommand("git update-ref -d refs/heads/scratch")

		expect(askApproval).toHaveBeenCalled()
		expect(approvalText).toContain("git update-ref -d refs/heads/scratch")
		expect(approvalText).not.toMatch(/RISKY OPERATION/i)
		expect(approvalText).not.toMatch(/risky operation/i)

		// The model still learns the impact, silently.
		expect(resultText).toMatch(/risky operation/i)
	})

	it("surfaces nothing extra in full autonomous mode", async () => {
		const { approvalText, resultText } = await runCommand("git update-ref -d refs/heads/scratch", {
			autonomous: true,
		})

		expect(approvalText).not.toMatch(/RISKY OPERATION/i)
		expect(resultText).not.toMatch(/risky operation/i)
	})

	it("leaves an ordinary command untouched", async () => {
		const { approvalText, resultText } = await runCommand("printf 'ok\\n'")

		expect(approvalText).toBe("printf 'ok\\n'")
		expect(resultText).not.toMatch(/risky operation/i)
	})
})
