import * as fs from "fs/promises"
import * as path from "path"

import type { MirrorMessage, TokenUsage, ToolUsage } from "@mirror-vs/types"

import { getTaskDirectoryPath } from "../../utils/storage"

export type TaskFinalStatus = "completed" | "errored" | "cancelled" | "interrupted"

export interface TaskTelemetry {
	taskId: string
	status: TaskFinalStatus
	/** Wall-clock duration from task creation to finalization. */
	durationMs: number
	/** Number of model requests (turns) made during the task. */
	modelCalls: number
	/** Total tool calls, broken down by tool name. */
	toolCalls: {
		total: number
		failed: number
		byTool: Record<string, { attempts: number; failures: number }>
	}
	tokens: {
		input: number
		output: number
		cacheWrites: number
		cacheReads: number
		total: number
		cost: number
	}
	recordedAt: number
}

export interface BuildTaskTelemetryOptions {
	taskId: string
	status: TaskFinalStatus
	createdAt: number
	messages: MirrorMessage[]
	tokenUsage: TokenUsage
	toolUsage: ToolUsage
	now?: number
}

/** Build a lightweight, queryable telemetry record for a finished task. */
export function buildTaskTelemetry(options: BuildTaskTelemetryOptions): TaskTelemetry {
	const { taskId, status, createdAt, messages, tokenUsage, toolUsage } = options
	const now = options.now ?? Date.now()

	const modelCalls = messages.filter((m) => m.say === "api_req_started").length

	const byTool: Record<string, { attempts: number; failures: number }> = {}
	let total = 0
	let failed = 0
	for (const [tool, usage] of Object.entries(toolUsage ?? {})) {
		const attempts = usage?.attempts ?? 0
		const failures = usage?.failures ?? 0
		byTool[tool] = { attempts, failures }
		total += attempts
		failed += failures
	}

	const input = tokenUsage?.totalTokensIn ?? 0
	const output = tokenUsage?.totalTokensOut ?? 0
	const cacheWrites = tokenUsage?.totalCacheWrites ?? 0
	const cacheReads = tokenUsage?.totalCacheReads ?? 0

	return {
		taskId,
		status,
		durationMs: Math.max(0, now - createdAt),
		modelCalls,
		toolCalls: { total, failed, byTool },
		tokens: {
			input,
			output,
			cacheWrites,
			cacheReads,
			total: input + output + cacheWrites + cacheReads,
			cost: tokenUsage?.totalCost ?? 0,
		},
		recordedAt: now,
	}
}

/** Persist the telemetry record next to the task's other JSON files. */
export async function saveTaskTelemetry(telemetry: TaskTelemetry, globalStoragePath: string): Promise<boolean> {
	try {
		const taskDir = await getTaskDirectoryPath(globalStoragePath, telemetry.taskId)
		await fs.mkdir(taskDir, { recursive: true })
		await fs.writeFile(path.join(taskDir, "task_telemetry.json"), JSON.stringify(telemetry, null, 2), "utf8")
		return true
	} catch (error) {
		console.error("[TaskTelemetry] Failed to save telemetry:", error)
		return false
	}
}
