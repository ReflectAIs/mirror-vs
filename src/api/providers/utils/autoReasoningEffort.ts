import type { Anthropic } from "@anthropic-ai/sdk"

/**
 * Dynamically selects reasoning effort for `reasoningEffort: "auto"`.
 * - Turn 1 (initial prompt) or immediately after a failed tool call -> "medium"
 * - Routine follow-up turns after clean reads/edits/tests -> "low"
 *
 * Strictly generic: inspects only message count and tool-result error shape.
 */
export function resolveAutoReasoningEffort(messages: Anthropic.Messages.MessageParam[]): "low" | "medium" {
	if (!messages || messages.length <= 1) {
		return "medium"
	}

	const lastMsg = messages[messages.length - 1]
	if (lastMsg?.role === "user" && Array.isArray(lastMsg.content)) {
		for (const block of lastMsg.content) {
			if (block.type !== "tool_result") continue
			if ((block as Anthropic.Messages.ToolResultBlockParam).is_error) {
				return "medium"
			}
			const text =
				typeof block.content === "string"
					? block.content
					: Array.isArray(block.content)
						? block.content.map((p: any) => (p.type === "text" ? p.text : "")).join("\n")
						: ""
			if (/(?:Exit code:\s*[1-9]|^Error:|No sufficiently similar match)/im.test(text.slice(0, 1200))) {
				return "medium"
			}
		}
	}

	return "low"
}
