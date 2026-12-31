import * as vscode from "vscode"

import { MirrorVSEventName, type HistoryItem } from "@mirror-vs/types"

import { Task } from "../task/Task"
import { formatResponse } from "../prompts/responses"
import { Package } from "../../shared/package"
import type { ToolUse } from "../../shared/tools"
import { t } from "../../i18n"

import { BaseTool, ToolCallbacks } from "./BaseTool"
import { WorktreeSandboxManager } from "../../integrations/git/WorktreeSandboxManager"

interface AttemptCompletionParams {
	result: string
	command?: string
}

export interface AttemptCompletionCallbacks extends ToolCallbacks {
	askFinishSubTaskApproval: () => Promise<boolean>
	toolDescription: () => string
}

/**
 * Interface for provider methods needed by AttemptCompletionTool for delegation handling.
 */
interface DelegationProvider {
	getTaskWithId(id: string): Promise<{ historyItem: HistoryItem }>
	reopenParentFromDelegation(params: {
		parentTaskId: string
		childTaskId: string
		completionResultSummary: string
	}): Promise<void>
}

export class AttemptCompletionTool extends BaseTool<"attempt_completion"> {
	readonly name = "attempt_completion" as const

	async execute(params: AttemptCompletionParams, task: Task, callbacks: AttemptCompletionCallbacks): Promise<void> {
		const { result } = params
		const { handleError, pushToolResult, askFinishSubTaskApproval } = callbacks

		// Prevent attempt_completion if any tool failed in the current turn
		if (task.didToolFailInCurrentTurn) {
			const errorMsg = t("common:errors.attempt_completion_tool_failed")

			await task.say("error", errorMsg)
			pushToolResult(formatResponse.toolError(errorMsg))
			return
		}

		const preventCompletionWithOpenTodos = vscode.workspace
			.getConfiguration(Package.name)
			.get<boolean>("preventCompletionWithOpenTodos", false)

		const hasIncompleteTodos = task.todoList && task.todoList.some((todo) => todo.status !== "completed")

		if (preventCompletionWithOpenTodos && hasIncompleteTodos) {
			task.consecutiveMistakeCount++
			task.recordToolError("attempt_completion")

			pushToolResult(
				formatResponse.toolError(
					"Cannot complete task while there are incomplete todos. Please finish all todos before attempting completion.",
				),
			)

			return
		}

		try {
			if (!result) {
				task.consecutiveMistakeCount++
				task.recordToolError("attempt_completion")
				pushToolResult(await task.sayAndCreateMissingParamError("attempt_completion", "result"))
				return
			}

			// If there are pending in-between messages (e.g. force-sent queued messages) or queued messages,
			// do NOT complete the task. Drain the message immediately and return it as user feedback so the model processes it.
			const pendingInBetween = task.inBetweenMessages?.find((m) => m.sayType === "user_feedback" || !m.sayType)
			if (pendingInBetween) {
				const idx = task.inBetweenMessages.indexOf(pendingInBetween)
				task.inBetweenMessages.splice(idx, 1)
				const feedbackText = `<user_message>\n${pendingInBetween.text}\n</user_message>`
				pushToolResult(formatResponse.toolResult(feedbackText, pendingInBetween.images))
				return
			}

			if (task.messageQueueService && !task.messageQueueService.isEmpty()) {
				const queued = task.messageQueueService.dequeueMessage()
				if (queued) {
					await task.say("user_feedback", queued.text, queued.images)
					const feedbackText = `<user_message>\n${queued.text}\n</user_message>`
					pushToolResult(formatResponse.toolResult(feedbackText, queued.images))
					return
				}
			}

			task.consecutiveMistakeCount = 0

			const finalResult = result

			// Prevent duplicate summaries when the model emits normal assistant prose
			// immediately before calling attempt_completion in the same turn.
			const prevMsg = task.mirrorMessages?.at(-1)
			if (prevMsg?.type === "say" && prevMsg.say === "text" && prevMsg.text?.trim()) {
				const a = prevMsg.text.trim()
				const b = finalResult.trim()
				let isDuplicate = a === b
				if (!isDuplicate) {
					const toWords = (s: string) =>
						new Set(
							s
								.toLowerCase()
								.replace(/[^a-z0-9_]+/g, " ")
								.split(" ")
								.filter((w) => w.length >= 3),
						)
					const wordsA = toWords(a)
					const wordsB = toWords(b)
					if (wordsA.size >= 8 && wordsB.size >= 8) {
						let overlap = 0
						for (const w of wordsA) {
							if (wordsB.has(w)) overlap++
						}
						const union = wordsA.size + wordsB.size - overlap
						isDuplicate = union > 0 && overlap / union >= 0.55
					}
				}
				if (isDuplicate) {
					task.mirrorMessages.pop()
					await task.mirrorMessagesManager?.saveMirrorMessages?.()
					await task.providerRef?.deref()?.postStateToWebview?.()
				}
			}

			await task.say("completion_result", finalResult, undefined, false)

			// Check for subtask using parentTaskId (metadata-driven delegation)
			if (task.parentTaskId) {
				// Check if this subtask has already completed and returned to parent
				// to prevent duplicate tool_results when user revisits from history
				const provider = task.providerRef.deref() as DelegationProvider | undefined
				if (provider) {
					try {
						const { historyItem } = await provider.getTaskWithId(task.taskId)
						const status = historyItem?.status

						if (status === "completed") {
							// Subtask already completed - skip delegation flow entirely
							// Fall through to normal completion ask flow below (outside this if block)
							// This shows the user the completion result and waits for acceptance
							// without injecting another tool_result to the parent
						} else if (status === "active") {
							// Normal subtask completion - do delegation
							const delegation = await this.delegateToParent(
								task,
								result,
								provider,
								askFinishSubTaskApproval,
								pushToolResult,
							)
							if (delegation === "delegated") {
								this.emitTaskCompleted(task)
							}
							if (delegation !== "continue") return
						} else {
							// Unexpected status (undefined or "delegated") - log error and skip delegation
							// undefined indicates a bug in status persistence during child creation
							// "delegated" would mean this child has its own grandchild pending (shouldn't reach attempt_completion)
							console.error(
								`[AttemptCompletionTool] Unexpected child task status "${status}" for task ${task.taskId}. ` +
									`Expected "active" or "completed". Skipping delegation to prevent data corruption.`,
							)
							// Fall through to normal completion ask flow
						}
					} catch (err) {
						// If we can't get the history, log error and skip delegation
						console.error(
							`[AttemptCompletionTool] Failed to get history for task ${task.taskId}: ${(err as Error)?.message ?? String(err)}. ` +
								`Skipping delegation.`,
						)
						// Fall through to normal completion ask flow
					}
				}
			}

			const { response, text, images } = await task.ask("completion_result", "", false)

			if (response === "yesButtonClicked") {
				// Safety check: if an in-between or queued message arrived while waiting on ask, do NOT complete!
				const pendingInBetweenAfterAsk = task.inBetweenMessages?.find(
					(m) => m.sayType === "user_feedback" || !m.sayType,
				)
				if (pendingInBetweenAfterAsk) {
					const idx = task.inBetweenMessages.indexOf(pendingInBetweenAfterAsk)
					task.inBetweenMessages.splice(idx, 1)
					const feedbackText = `<user_message>\n${pendingInBetweenAfterAsk.text}\n</user_message>`
					pushToolResult(formatResponse.toolResult(feedbackText, pendingInBetweenAfterAsk.images))
					return
				}

				if (task.messageQueueService && !task.messageQueueService.isEmpty()) {
					const queued = task.messageQueueService.dequeueMessage()
					if (queued) {
						await task.say("user_feedback", queued.text, queued.images)
						const feedbackText = `<user_message>\n${queued.text}\n</user_message>`
						pushToolResult(formatResponse.toolResult(feedbackText, queued.images))
						return
					}
				}

				if (task.sandboxPath && task.workspacePath) {
					const mergeRes = await WorktreeSandboxManager.applySandboxToWorkspace(
						task.workspacePath,
						task.taskId,
					)
					if (mergeRes.success) {
						task.sandboxPath = undefined
						await task.say(
							"text",
							`✅ **Sandbox Merged**: Successfully applied sandbox changes to the primary repository.\n\n${mergeRes.message}`,
						)
					} else {
						await task.say(
							"error",
							`⚠️ **Sandbox Merge Warning**: ${mergeRes.message}\n\nYou can manually review and merge branch \`${WorktreeSandboxManager.getBranchName(task.taskId)}\` into \`${task.workspacePath}\`.`,
						)
					}
				}

				console.log(
					`[AttemptCompletion] yesButtonClicked → emitTaskCompleted for task ${task.taskId}, queue size: ${task.messageQueueService?.messages?.length ?? 0}`,
				)
				this.emitTaskCompleted(task)
				return
			}

			// User provided feedback - push tool result to continue the conversation
			const lastMsg = task.mirrorMessages?.at(-1)
			const alreadySaid = lastMsg?.say === "user_feedback" && lastMsg?.text === text
			if (!alreadySaid) {
				await task.say("user_feedback", text ?? "", images)
			}

			const feedbackText = `The user reviewed your completion result and sent a new follow-up message. Do NOT repeat the previous completion result — address their new request below.\n\n<user_message>\n${text}\n</user_message>`
			pushToolResult(formatResponse.toolResult(feedbackText, images))
		} catch (error) {
			await handleError("inspecting site", error as Error)
		}
	}

	/**
	 * Handles the common delegation flow when a subtask completes.
	 * Returns:
	 * - "delegated" when completion was approved and parent resumed
	 * - "denied" when user denied finishing the subtask
	 * - "continue" when caller should fall through to normal completion ask flow
	 */
	private async delegateToParent(
		task: Task,
		result: string,
		provider: DelegationProvider,
		askFinishSubTaskApproval: () => Promise<boolean>,
		pushToolResult: (result: string) => void,
	): Promise<"delegated" | "denied" | "continue"> {
		const didApprove = await askFinishSubTaskApproval()

		if (!didApprove) {
			pushToolResult(formatResponse.toolDenied())
			return "denied"
		}

		pushToolResult("")

		await provider.reopenParentFromDelegation({
			parentTaskId: task.parentTaskId!,
			childTaskId: task.taskId,
			completionResultSummary: result,
		})

		return "delegated"
	}

	override async handlePartial(task: Task, block: ToolUse<"attempt_completion">): Promise<void> {
		const result: string | undefined = block.params.result
		const command: string | undefined = block.params.command

		const lastMessage = task.mirrorMessages.at(-1)

		if (command) {
			if (lastMessage && lastMessage.ask === "command") {
				await task.ask("command", command ?? "", block.partial).catch(() => {})
			} else {
				await task.say("completion_result", result ?? "", undefined, false)
				await task.ask("command", command ?? "", block.partial).catch(() => {})
			}
		} else {
			await task.say("completion_result", result ?? "", undefined, block.partial)
		}
	}

	private emitTaskCompleted(task: Task): void {
		// Force final token usage update before emitting TaskCompleted.
		// This ensures the latest stats are captured regardless of throttle timer.
		task.emitFinalTokenUsageUpdate()
		task.lifecycleManager?.recordTelemetry("completed")
		task.emit(MirrorVSEventName.TaskCompleted, task.taskId, task.getTokenUsage(), task.toolUsage)
	}
}

export const attemptCompletionTool = new AttemptCompletionTool()
