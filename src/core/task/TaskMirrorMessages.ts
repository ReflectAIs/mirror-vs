import debounce from "lodash.debounce"

import { MirrorVSEventName } from "@mirror-vs/types"
import type { FileEditRecord, MirrorMessage, TokenUsage, ToolUsage } from "@mirror-vs/types"

import { defaultModeSlug } from "../../shared/modes"

import {
	readTaskMessages,
	saveTaskMessages,
	readTaskFileEdits,
	saveTaskFileEdits,
	taskMetadata,
	readFindings,
	saveFindings as writeFindings,
} from "../task-persistence"
import type { Finding } from "../environment/findings"
import { restoreTodoListForTask } from "../tools/UpdateTodoListTool"

import type { Task } from "./Task"

/**
 * Manages Mirror Message persistence for a Task.
 *
 * Handles:
 * - Loading/saving mirror messages to disk
 * - Loading/saving fileEdits (local-only edit history) to disk
 * - Adding, overwriting, and updating messages
 * - Finding messages by timestamp
 * - Emitting token/tool usage updates via debounced function
 */
export class TaskMirrorMessages {
	constructor(private readonly task: Task) {}

	// ── Private helpers ──

	private get mirrorMessages(): MirrorMessage[] {
		return this.task.mirrorMessages
	}

	private set mirrorMessages(value: MirrorMessage[]) {
		this.task.mirrorMessages = value
	}

	private get fileEdits(): FileEditRecord[] {
		return this.task.fileEdits
	}

	private set fileEdits(value: FileEditRecord[]) {
		this.task.fileEdits = value
	}

	private get taskId(): string {
		return this.task.taskId
	}

	private get globalStoragePath(): string {
		return this.task.globalStoragePath
	}

	private get cwd(): string | undefined {
		return this.task.cwd
	}

	private get rootTaskId(): string | undefined {
		return this.task.rootTaskId
	}

	private get parentTaskId(): string | undefined {
		return this.task.parentTaskId
	}

	private get taskNumber(): number {
		return this.task.taskNumber
	}

	private get sessionId(): string | undefined {
		return this.task.sessionId
	}

	// ── Public API ──

	async getSavedMirrorMessages(): Promise<MirrorMessage[]> {
		return readTaskMessages({ taskId: this.taskId, globalStoragePath: this.globalStoragePath })
	}

	async getSavedFileEdits(): Promise<FileEditRecord[]> {
		return readTaskFileEdits({ taskId: this.taskId, globalStoragePath: this.globalStoragePath })
	}

	async addToMirrorMessages(message: MirrorMessage) {
		if (!message.apiProvider && this.task.apiConfiguration?.apiProvider) {
			message.apiProvider = this.task.apiConfiguration.apiProvider
		}
		if (!message.modelId && this.task.api) {
			try {
				message.modelId = this.task.api.getModel().id
			} catch {}
		}
		this.mirrorMessages.push(message)
		const provider = this.task.providerRef.deref()
		if (provider) {
			// If this task is the currently focused tab, send only the new message incrementally
			// once the task already has messages so long chats don't re-serialize the entire
			// mirrorMessages array over Electron IPC on every single say/ask.
			if (!provider.getCurrentTask || provider.getCurrentTask()?.taskId === this.taskId) {
				if (
					this.mirrorMessages.length > 1 &&
					provider.postMessageToWebview &&
					provider.postStateToWebviewWithoutMirrorMessages
				) {
					await provider.postMessageToWebview({
						type: "messageUpdated",
						taskId: this.taskId,
						mirrorMessage: message,
					})
					await provider.postStateToWebviewWithoutMirrorMessages()
				} else {
					await provider.postStateToWebviewWithoutTaskHistory?.()
				}
			} else {
				await provider.postStateToWebviewWithoutMirrorMessages?.()
			}
		}
		this.task.emit(MirrorVSEventName.Message, { action: "created", message })
		await this.saveMirrorMessages()
	}

	async overwriteMirrorMessages(newMessages: MirrorMessage[]) {
		this.mirrorMessages = newMessages
		restoreTodoListForTask(this.task)
		await this.restoreFindings()
		await this.saveMirrorMessages()
	}

	/**
	 * Restore the persisted findings scratchpad. On resume this is what stops the
	 * model from re-deriving facts it already established before the restart.
	 */
	async restoreFindings(): Promise<void> {
		try {
			const saved = await readFindings({ taskId: this.taskId, globalStoragePath: this.globalStoragePath })
			if (saved.length > 0) {
				;(this.task as any).findings = saved
			}
		} catch (error) {
			console.warn("[TaskMirrorMessages] Failed to restore findings:", error)
		}
	}

	/** Persist the findings scratchpad. Best-effort so it never breaks a tool result. */
	async saveFindings(): Promise<void> {
		try {
			const findings = ((this.task as any).findings as Finding[] | undefined) ?? []
			if (findings.length === 0) {
				return
			}
			await writeFindings({ findings, taskId: this.taskId, globalStoragePath: this.globalStoragePath })
		} catch (error) {
			console.warn("[TaskMirrorMessages] Failed to save findings:", error)
		}
	}

	private lastPartialEmitTime = 0
	private lastPartialEmitTs: number | undefined
	private pendingPartialMessage: MirrorMessage | undefined
	private partialEmitTimer: ReturnType<typeof setTimeout> | undefined

	private debouncedSaveMirrorMessages = debounce(async () => {
		try {
			await this.saveMirrorMessages()
		} catch (err) {
			console.error("Failed to save mirror messages in debounced update:", err)
		}
	}, 1000)

	async updateMirrorMessage(message: MirrorMessage) {
		if (!message.apiProvider && this.task.apiConfiguration?.apiProvider) {
			message.apiProvider = this.task.apiConfiguration.apiProvider
		}
		if (!message.modelId && this.task.api) {
			try {
				message.modelId = this.task.api.getModel().id
			} catch {}
		}
		const provider = this.task.providerRef.deref()

		// Throttle partial streaming updates to ~20fps (50ms) so fast token streams
		// don't flood Electron IPC and freeze/OOM the webview in long chats.
		if (message.partial) {
			const now = Date.now()
			const sameMessage = this.lastPartialEmitTs === message.ts
			if (sameMessage && now - this.lastPartialEmitTime < 50) {
				this.pendingPartialMessage = message
				if (!this.partialEmitTimer) {
					const delay = Math.max(10, 50 - (now - this.lastPartialEmitTime))
					this.partialEmitTimer = setTimeout(() => {
						this.partialEmitTimer = undefined
						const pending = this.pendingPartialMessage
						this.pendingPartialMessage = undefined
						if (pending) {
							this.lastPartialEmitTime = Date.now()
							this.lastPartialEmitTs = pending.ts
							void this.task.providerRef.deref()?.postMessageToWebview?.({
								type: "messageUpdated",
								taskId: this.taskId,
								mirrorMessage: pending,
							})
						}
					}, delay)
				}
				this.task.emit(MirrorVSEventName.Message, { action: "updated", message })
				this.debouncedSaveMirrorMessages()
				return
			}
			this.lastPartialEmitTime = now
			this.lastPartialEmitTs = message.ts
		} else {
			if (this.partialEmitTimer) {
				clearTimeout(this.partialEmitTimer)
				this.partialEmitTimer = undefined
			}
			this.pendingPartialMessage = undefined
		}

		await provider?.postMessageToWebview?.({
			type: "messageUpdated",
			taskId: this.taskId,
			mirrorMessage: message,
		})
		this.task.emit(MirrorVSEventName.Message, { action: "updated", message })
		this.debouncedSaveMirrorMessages()
	}

	/**
	 * Add a single FileEditRecord to the local edit history and persist.
	 * This is called from presentAssistantMessage after each successful edit tool.
	 */
	async addFileEdit(record: FileEditRecord) {
		this.fileEdits.push(record)
		await this.saveFileEdits()
	}

	async saveFileEdits(): Promise<boolean> {
		try {
			await saveTaskFileEdits({
				fileEdits: structuredClone(this.fileEdits),
				taskId: this.taskId,
				globalStoragePath: this.globalStoragePath,
			})
			return true
		} catch (error) {
			console.error("Failed to save file edits:", error)
			return false
		}
	}

	async saveMirrorMessages(): Promise<boolean> {
		try {
			await saveTaskMessages({
				messages: structuredClone(this.mirrorMessages),
				taskId: this.taskId,
				globalStoragePath: this.globalStoragePath,
			})

			// Also persist fileEdits alongside mirrorMessages
			await this.saveFileEdits()

			if (this.task._taskApiConfigName === undefined) {
				await this.task.taskApiConfigReady
			}

			const { historyItem, tokenUsage } = await taskMetadata({
				taskId: this.taskId,
				rootTaskId: this.rootTaskId,
				parentTaskId: this.parentTaskId,
				taskNumber: this.taskNumber,
				messages: this.mirrorMessages,
				globalStoragePath: this.globalStoragePath,
				workspace: this.task.workspacePath || this.cwd || "",
				worktreePath: this.task.worktreePath,
				mode: this.task._taskMode || defaultModeSlug,
				apiConfigName: this.task._taskApiConfigName,
				initialStatus: this.task.initialStatus,
				sessionId: this.sessionId,
			})

			// Emit token/tool usage updates using debounced function
			// The debounce with maxWait ensures:
			// - Immediate first emit (leading: true)
			// - At most one emit per interval during rapid updates (maxWait)
			// - Final state is emitted when updates stop (trailing: true)
			this.task.debouncedEmitTokenUsage(tokenUsage, this.task.toolUsage)

			// Only persist to taskHistory if the task has actual content/messages or is a resumed history item.
			// Blank/idle draft tasks (e.g. from clicking "+" or "New Session") must NOT pollute history.
			const hasContent =
				this.mirrorMessages.length > 0 ||
				Boolean(this.task.metadata?.task && this.task.metadata.task.trim().length > 0) ||
				Boolean(this.task.historyItem)

			if (hasContent) {
				await this.task.providerRef.deref()?.updateTaskHistory(historyItem)
			}
			return true
		} catch (error) {
			console.error("Failed to save Mirror VS messages:", error)
			return false
		}
	}

	findMessageByTimestamp(ts: number): MirrorMessage | undefined {
		for (let i = this.mirrorMessages.length - 1; i >= 0; i--) {
			if (this.mirrorMessages[i].ts === ts) {
				return this.mirrorMessages[i]
			}
		}

		return undefined
	}
}
