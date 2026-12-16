/**
 * Post-task cost summary.
 *
 * In the baseline session the 17-minute stall and the three payload dumps would
 * have stood out immediately in a per-phase cost breakdown. This module builds
 * that breakdown from the task's tool-call history.
 */

export interface ToolCallRecord {
	/** Tool name, e.g. "execute_command". */
	tool: string
	/** Wall-clock duration in ms. */
	durationMs: number
	/** Tokens attributable to this call's result, when known. */
	tokens?: number
	/** Short description, e.g. the command or file path. */
	label?: string
}

export interface PhaseSummary {
	phase: string
	durationMs: number
	tokens: number
	callCount: number
}

export interface TaskCostSummary {
	totalDurationMs: number
	totalTokens: number
	totalCalls: number
	byPhase: PhaseSummary[]
	topCostliest: ToolCallRecord[]
	/** Human-readable report. */
	report: string
}

/** Map a tool name to a coarse phase. */
export function phaseForTool(tool: string): string {
	switch (tool) {
		case "execute_command":
			return "Execution"
		case "read_file":
		case "search_files":
		case "list_files":
		case "codebase_search":
			return "Exploration"
		case "apply_diff":
		case "write_to_file":
			return "Editing"
		case "attempt_completion":
			return "Wrap-up"
		default:
			return "Other"
	}
}

/** Build a cost summary from recorded tool calls. */
export function buildTaskCostSummary(calls: ToolCallRecord[], topN = 5): TaskCostSummary {
	const phaseMap = new Map<string, PhaseSummary>()

	let totalDurationMs = 0
	let totalTokens = 0

	for (const call of calls) {
		const phase = phaseForTool(call.tool)
		const entry = phaseMap.get(phase) ?? { phase, durationMs: 0, tokens: 0, callCount: 0 }
		entry.durationMs += call.durationMs
		entry.tokens += call.tokens ?? 0
		entry.callCount += 1
		phaseMap.set(phase, entry)

		totalDurationMs += call.durationMs
		totalTokens += call.tokens ?? 0
	}

	const byPhase = [...phaseMap.values()].sort((a, b) => b.durationMs - a.durationMs)
	const topCostliest = [...calls]
		.sort((a, b) => b.durationMs + (b.tokens ?? 0) * 10 - (a.durationMs + (a.tokens ?? 0) * 10))
		.slice(0, topN)

	const report = [
		`Task cost: ${formatDuration(totalDurationMs)} wall time, ${totalTokens.toLocaleString()} tokens, ${calls.length} tool calls.`,
		"",
		"By phase:",
		...byPhase.map(
			(p) =>
				`  ${p.phase}: ${formatDuration(p.durationMs)} (${p.callCount} calls, ${p.tokens.toLocaleString()} tokens)`,
		),
		"",
		`Top ${topCostliest.length} costliest calls:`,
		...topCostliest.map(
			(c, i) =>
				`  ${i + 1}. ${c.tool}${c.label ? ` (${c.label})` : ""}: ${formatDuration(c.durationMs)}` +
				(c.tokens ? `, ${c.tokens.toLocaleString()} tokens` : ""),
		),
	].join("\n")

	return { totalDurationMs, totalTokens, totalCalls: calls.length, byPhase, topCostliest, report }
}

function formatDuration(ms: number): string {
	const totalSec = Math.floor(ms / 1000)
	const h = Math.floor(totalSec / 3600)
	const m = Math.floor((totalSec % 3600) / 60)
	const s = totalSec % 60
	if (h > 0) return `${h}h ${m}m`
	if (m > 0) return `${m}m ${s}s`
	return `${s}s`
}
