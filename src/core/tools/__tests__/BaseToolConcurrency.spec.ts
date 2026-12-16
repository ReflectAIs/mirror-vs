import { describe, expect, it, vi } from "vitest"

import { TerminalRegistry } from "../../../integrations/terminal/TerminalRegistry"
import { BaseTool, type ToolCallbacks } from "../BaseTool"
import type { Task } from "../../task/Task"

describe("BaseTool file edit serialization", () => {
	it("blocks a file mutation while a terminal command is still running", async () => {
		const execute = vi.fn().mockResolvedValue(undefined)
		class WriteTool extends BaseTool<"write_to_file"> {
			readonly name = "write_to_file" as const
			execute = execute
		}
		vi.spyOn(TerminalRegistry, "getTerminals").mockReturnValue([])
		const callbacks = {
			handleError: vi.fn().mockResolvedValue(undefined),
			pushToolResult: vi.fn(),
			askApproval: vi.fn(),
		} as unknown as ToolCallbacks
		const task = { taskId: "task-1", terminalProcess: { isCompleted: false } } as unknown as Task
		const block = {
			type: "tool_use",
			id: "write-1",
			name: "write_to_file",
			partial: false,
			nativeArgs: { path: "src/file.ts", content: "replacement" },
		} as any

		await new WriteTool().handle(task, block, callbacks)

		expect(execute).not.toHaveBeenCalled()
		expect(callbacks.handleError).toHaveBeenCalledWith(
			"waiting to edit with write_to_file",
			expect.objectContaining({ message: expect.stringContaining("terminal command is still running") }),
		)
	})

	it("allows a file mutation after the terminal command exits", async () => {
		const execute = vi.fn().mockResolvedValue(undefined)
		class WriteTool extends BaseTool<"write_to_file"> {
			readonly name = "write_to_file" as const
			execute = execute
		}
		vi.spyOn(TerminalRegistry, "getTerminals").mockReturnValue([])
		const callbacks = {
			handleError: vi.fn().mockResolvedValue(undefined),
			pushToolResult: vi.fn(),
			askApproval: vi.fn(),
		} as unknown as ToolCallbacks
		const task = { taskId: "task-1", terminalProcess: { isCompleted: true } } as unknown as Task
		const block = {
			type: "tool_use",
			id: "write-1",
			name: "write_to_file",
			partial: false,
			nativeArgs: { path: "src/file.ts", content: "replacement" },
		} as any

		await new WriteTool().handle(task, block, callbacks)

		expect(execute).toHaveBeenCalledWith(block.nativeArgs, task, callbacks)
		expect(callbacks.handleError).not.toHaveBeenCalled()
	})
})
