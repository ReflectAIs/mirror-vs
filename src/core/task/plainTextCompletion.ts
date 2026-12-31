import { MirrorVSEventName } from "@mirror-vs/types"

import { WorktreeSandboxManager } from "../../integrations/git/WorktreeSandboxManager"
import type { Task } from "./Task"

export interface PlainTextCompletionOutcome {
	/** True when the user accepted the result and the task is finished. */
	completed: boolean
	/** Follow-up the user sent instead of accepting; continue the loop with it. */
	feedbackText?: string
	images?: string[]
}

/**
 * True when a plain-text assistant reply reads as a finished answer rather than a
 * running commentary. Kept conservative: a short status line, a question back to
 * the user, or a promise of further work is not a final answer.
 */
export function isSubstantiveFinalAnswer(text: string): boolean {
	const trimmed = text.trim()
	if (trimmed.length < 120) return false
	if (trimmed.endsWith("?")) return false
	const tail = trimmed.slice(-200)
	if (/\b(?:i will|i'll|i am going to|let me|next,? i|now i(?:'ll| will)?)\b/i.test(tail)) return false
	return true
}

/**
 * Finish the task from a plain-text answer.
 *
 * Models with weaker tool-calling discipline often answer in prose and never call
 * `attempt_completion`. Discarding that answer (or nagging for a tool call) wastes
 * a full round-trip, so the prose is presented through the same completion UI and
 * event as the tool would produce.
 */
export async function completeTaskFromPlainText(task: Task, result: string): Promise<PlainTextCompletionOutcome> {
	// presentAssistantMessage already streamed this plain-text answer as a `say("text")` message.
	// Remove the duplicate trailing text message AND sync disk + webview state before emitting
	// `completion_result`, otherwise the webview still renders the old `say("text")` above the card.
	const lastMsg = task.mirrorMessages?.at(-1)
	if (lastMsg?.type === "say" && lastMsg.say === "text" && lastMsg.text?.trim() === result.trim()) {
		task.mirrorMessages.pop()
		await task.mirrorMessagesManager?.saveMirrorMessages?.()
		await task.providerRef?.deref()?.postStateToWebview?.()
	}
	await task.say("completion_result", result, undefined, false)
	const { response, text, images } = await task.ask("completion_result", "", false)

	if (response !== "yesButtonClicked") {
		return {
			completed: false,
			feedbackText: `The user reviewed your completion result and sent a new follow-up message. Do NOT repeat the previous completion result — address their new request below.\n\n<user_message>\n${text ?? ""}\n</user_message>`,
			images,
		}
	}

	if (task.sandboxPath && task.workspacePath) {
		const mergeRes = await WorktreeSandboxManager.applySandboxToWorkspace(task.workspacePath, task.taskId)
		if (mergeRes.success) {
			task.sandboxPath = undefined
			await task.say(
				"text",
				`✅ **Sandbox Merged**: Successfully applied sandbox changes to the primary repository.\n\n${mergeRes.message}`,
			)
		} else {
			await task.say("error", `⚠️ **Sandbox Merge Warning**: ${mergeRes.message}`)
		}
	}

	task.emitFinalTokenUsageUpdate()
	task.lifecycleManager?.recordTelemetry("completed")
	task.emit(MirrorVSEventName.TaskCompleted, task.taskId, task.getTokenUsage(), task.toolUsage)
	return { completed: true }
}
