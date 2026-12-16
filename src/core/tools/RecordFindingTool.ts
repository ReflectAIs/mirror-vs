import { Task } from "../task/Task"
import { formatResponse } from "../prompts/responses"
import { BaseTool, ToolCallbacks } from "./BaseTool"
import { recordFinding, formatFindings, type Finding } from "../environment/findings"

interface RecordFindingParams {
	key: string
	text: string
}

/**
 * `record_finding` — persist a fact so the model never re-derives it.
 *
 * Findings are injected into every environment-details block, which removes the
 * re-derivation loop observed in the baseline session (~35 repeats of one fact).
 */
export class RecordFindingTool extends BaseTool<"record_finding"> {
	readonly name = "record_finding" as const

	async execute(params: RecordFindingParams, task: Task, callbacks: ToolCallbacks): Promise<void> {
		const { pushToolResult, handleError } = callbacks

		try {
			const key = (params.key ?? "").trim()
			const text = (params.text ?? "").trim()

			if (!key || !text) {
				task.consecutiveMistakeCount++
				task.recordToolError("record_finding")
				task.didToolFailInCurrentTurn = true
				pushToolResult(formatResponse.toolError("Both `key` and `text` are required and must be non-empty."))
				return
			}

			const existing = ((task as any).findings as Finding[] | undefined) ?? []
			const next = recordFinding(existing, key, text)
			;(task as any).findings = next

			task.consecutiveMistakeCount = 0

			const summary = formatFindings(next)
			pushToolResult(formatResponse.toolResult(`Finding recorded. Current findings:\n${summary || "(none)"}`))
		} catch (error) {
			await handleError("record finding", error as Error)
		}
	}
}

export const recordFindingTool = new RecordFindingTool()
