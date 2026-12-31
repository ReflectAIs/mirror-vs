import type { Anthropic } from "@anthropic-ai/sdk"

const COMPLEX_TASK_RE =
	/\b(?:architect(?:ure)?|root[\s-]+cause|security\s+audit|vulnerabilit(?:y|ies)|race\s+condition|deadlock|memory\s+leak|bottleneck|trade-?offs?|migrate|refactor\s+(?:across|all|multiple)|redesign|design\s+(?:a|the)\s+system)\b/i

const SIMPLE_UI_OR_CONFIRM_RE =
	/^(?:yes|yep|yeah|ok|okay|sure|go\s+ahead|proceed|fix\s+it|do\s+it|apply\s+it|looks?\s+good|confirmed?)\b|\b(?:css|color|colour|contrast|padding|margin|font|typo|spelling|rename|label|tooltip|hover|opacity)\b/i

function extractMessageText(msg: Anthropic.Messages.MessageParam | undefined): string {
	if (!msg) return ""
	const raw =
		typeof msg.content === "string"
			? msg.content
			: Array.isArray(msg.content)
				? msg.content
						.filter((p): p is Anthropic.Messages.TextBlockParam => p.type === "text")
						.map((p) => p.text)
						.join("\n")
				: ""
	return raw.replace(/<environment_details>[\s\S]*?<\/environment_details>/gi, "").trim()
}

function countRecentToolErrors(messages: Anthropic.Messages.MessageParam[]): number {
	let errors = 0
	let checkedUserTurns = 0
	for (let i = messages.length - 1; i >= 0 && checkedUserTurns < 2; i--) {
		const msg = messages[i]
		if (msg?.role !== "user" || !Array.isArray(msg.content)) continue
		let hasToolResult = false
		for (const block of msg.content) {
			if (block.type !== "tool_result") continue
			hasToolResult = true
			if ((block as Anthropic.Messages.ToolResultBlockParam).is_error) {
				errors++
				continue
			}
			const text =
				typeof block.content === "string"
					? block.content
					: Array.isArray(block.content)
						? block.content.map((p: any) => (p.type === "text" ? p.text : "")).join("\n")
						: ""
			if (
				/(?:Exit code:\s*[1-9]|^Error:|No sufficiently similar match|\[SYNTAX ERROR)/im.test(
					text.slice(0, 1600),
				)
			) {
				errors++
			}
		}
		if (hasToolResult) checkedUserTurns++
	}
	return errors
}

/**
 * Dynamically selects reasoning effort for `reasoningEffort: "auto"` based on
 * the task itself (not single one-off tool failures):
 * - Genuinely complex task (architecture, root cause, security audit, race condition,
 *   migration, or long multi-requirement prompt) -> "medium"
 * - Repeated tool failures (2+ in the last 2 tool turns, i.e. stuck) -> "medium"
 * - Routine tasks and single one-off tool errors -> "low"
 */
export function resolveAutoReasoningEffort(messages: Anthropic.Messages.MessageParam[]): "low" | "medium" {
	if (!messages || messages.length === 0) {
		return "low"
	}

	// Inspect the user's latest non-tool prompt (or the initial task prompt)
	const latestUserPrompt = [...messages]
		.reverse()
		.find(
			(m) => m.role === "user" && !(Array.isArray(m.content) && m.content.every((b) => b.type === "tool_result")),
		)
	const firstUserPrompt = messages.find((m) => m.role === "user")

	const taskText = extractMessageText(latestUserPrompt) || extractMessageText(firstUserPrompt)
	// A single tool error (typo, missing path) stays on "low"; escalate only on repeated failures.
	if (countRecentToolErrors(messages) >= 2) {
		return "medium"
	}

	// Straightforward UI/CSS/typo tweaks and short post-confirmation edit turns stay on "low".
	if (taskText.length < 220 && SIMPLE_UI_OR_CONFIRM_RE.test(taskText) && !COMPLEX_TASK_RE.test(taskText)) {
		return "low"
	}

	const isComplexTask =
		COMPLEX_TASK_RE.test(taskText) || (taskText.length >= 320 && /\n\s*(?:[-*]|\d+\.)\s+/m.test(taskText))

	if (isComplexTask) {
		return "medium"
	}

	return "low"
}
