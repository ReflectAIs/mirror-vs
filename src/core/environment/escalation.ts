/**
 * Harness-enforced turn discipline.
 *
 * Two behaviours here are enforced by the harness instead of trusted to prompt
 * obedience, because weak models routinely ignore prose rules:
 *
 * 1. Repeated identical failure — after the second identical failed tool call the
 *    model is told to change approach. Without this a model re-runs the same command
 *    (or re-applies the same diff) many times, and every retry re-sends the whole
 *    conversation.
 * 2. Plan gate — a multi-step task with no todo list after a few tool calls gets a
 *    reminder to write one. A todo list is what keeps later turns from re-planning.
 *
 * Nothing here knows about languages, OSes, shells, or repo types: it only looks at
 * tool names, argument shapes, and result text.
 */

import { looksLikeFailure } from "./findings"

/** How many identical failed calls before the harness escalates. */
export const ESCALATION_THRESHOLD = 2

/**
 * Tool calls allowed before the harness asks for a todo list.
 * Kept high enough that small read-only tasks never pay planning ceremony;
 * only broader exploration or multi-file work reaches it.
 */
export const PLAN_GATE_TOOL_CALLS = 8

export interface ToolCallTracker {
	/** Total tool results seen this task. */
	total: number
	/** Signature of the most recent tool call. */
	lastSignature: string
	/** How many times in a row the most recent signature failed. */
	identicalFailures: number
	/** Short, already-sanitized signature for the reminder text. */
	lastLabel: string
}

export const EMPTY_TOOL_CALL_TRACKER: ToolCallTracker = {
	total: 0,
	lastSignature: "",
	identicalFailures: 0,
	lastLabel: "",
}

/** Stable, order-independent signature for a tool call. */
export function signatureForToolCall(toolName: string, input: Record<string, unknown> | undefined): string {
	const entries = Object.entries(input ?? {})
		.filter(([, value]) => value !== undefined && value !== null)
		.map(([key, value]) => {
			const serialized =
				typeof value === "string"
					? value
					: (() => {
							try {
								return JSON.stringify(value)
							} catch {
								return String(value)
							}
						})()
			return `${key}=${(serialized ?? "").slice(0, 200)}`
		})
		.sort()
	return `${toolName}|${entries.join("&")}`
}

/** Human-readable, bounded label for a tool call, used in the reminder text. */
export function labelForToolCall(toolName: string, input: Record<string, unknown> | undefined): string {
	const raw =
		(input as any)?.command ??
		(input as any)?.path ??
		(input as any)?.file_path ??
		(input as any)?.query ??
		(input as any)?.key ??
		""
	const detail = String(raw).replace(/\s+/g, " ").trim().slice(0, 120)
	return detail ? `${toolName} (${detail})` : toolName
}

/**
 * Record a completed tool result and return the updated tracker.
 * `record_finding` and `update_todo_list` are bookkeeping, not work, so they do not
 * count toward the plan gate or the failure streak.
 */
export function trackToolCall(
	tracker: ToolCallTracker | undefined,
	toolName: string,
	input: Record<string, unknown> | undefined,
	resultText: string,
): ToolCallTracker {
	const previous = tracker ?? EMPTY_TOOL_CALL_TRACKER
	const signature = signatureForToolCall(toolName, input)
	const failed = looksLikeFailure(resultText ?? "")

	if (toolName === "record_finding" || toolName === "update_todo_list") {
		return previous
	}

	const identicalFailures =
		failed && previous.lastSignature === signature ? previous.identicalFailures + 1 : failed ? 1 : 0

	return {
		total: previous.total + 1,
		lastSignature: signature,
		identicalFailures,
		lastLabel: labelForToolCall(toolName, input),
	}
}

/**
 * Build the harness reminder block. Returns an empty string when nothing applies,
 * so a well-behaved task adds zero tokens.
 */
export function buildEscalationReminder(
	tracker: ToolCallTracker | undefined,
	options: { hasTodoList: boolean } = { hasTodoList: true },
): string {
	if (!tracker) return ""
	const blocks: string[] = []

	if (tracker.identicalFailures >= ESCALATION_THRESHOLD) {
		blocks.push(
			`REPEATED FAILURE — the same call failed ${tracker.identicalFailures}×: ${tracker.lastLabel}. Do not repeat it unchanged. Read the actual error, fix the root cause, or use ask_followup_question.`,
		)
	}

	if (!options.hasTodoList && tracker.total >= PLAN_GATE_TOOL_CALLS) {
		blocks.push(
			`PLAN GATE — ${tracker.total} tool calls and still no todo list. Call update_todo_list now with the concrete remaining steps and keep it current.`,
		)
	}

	if (blocks.length === 0) return ""
	return `\n# Harness Reminders\n${blocks.map((block) => `- ${block}`).join("\n")}\n`
}
