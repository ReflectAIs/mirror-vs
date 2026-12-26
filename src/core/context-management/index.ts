import { Anthropic } from "@anthropic-ai/sdk"
import crypto from "crypto"

import { ApiHandler, ApiHandlerCreateMessageMetadata } from "../../api"
import { MAX_CONDENSE_THRESHOLD, MIN_CONDENSE_THRESHOLD, summarizeConversation, SummarizeResponse } from "../condense"
import { ApiMessage } from "../task-persistence/apiMessages"
import { ANTHROPIC_DEFAULT_MAX_TOKENS } from "@mirror-vs/types"
import { MirrorIgnoreController } from "../ignore/MirrorIgnoreController"

/**
 * Context Management
 *
 * This module provides Context Management for conversations, combining:
 * - Intelligent condensation of prior messages when approaching configured thresholds
 * - Sliding window truncation as a fallback when necessary
 *
 * Behavior and exports are preserved exactly from the previous sliding-window implementation.
 */

/** Characters of the original tool result kept in the compaction stub. */
export const STUB_SNIPPET_CHARS = 300

/**
 * Options for micro-compacting stale tool results in older conversation turns.
 */
export interface CompactStaleToolResultsOptions {
	/** Number of most recent messages to keep completely untouched (default: 12) */
	keepRecentMessages?: number
	/** Minimum character length of a tool_result before compacting (default: 4500) */
	minChars?: number
	/**
	 * Block size for quantizing the compaction cutoff index so older prefixes stay
	 * byte-for-byte identical across consecutive turns for prompt caching (default: 4).
	 */
	quantizeBlockSize?: number
}

export interface CompactStaleToolResultsResult {
	messages: ApiMessage[]
	compactedCount: number
	charsSaved: number
	cutoffIndex: number
}

/**
 * Replaces oversized `tool_result` payloads from older turns with a concise stub,
 * preserving `tool_use_id`, errors, images, and the most recent `keepRecentMessages`.
 * Advances cutoff in quantized blocks (`quantizeBlockSize = 4`) to maximize prompt-cache stability.
 */
export function compactStaleToolResults(
	messages: ApiMessage[],
	options?: CompactStaleToolResultsOptions,
): CompactStaleToolResultsResult {
	const keepRecentMessages = options?.keepRecentMessages ?? 12
	const minChars = options?.minChars ?? 4500
	const quantizeBlockSize = Math.max(1, options?.quantizeBlockSize ?? 4)

	const rawCutoff = messages.length - keepRecentMessages
	if (rawCutoff <= 0) {
		return { messages, compactedCount: 0, charsSaved: 0, cutoffIndex: 0 }
	}

	const cutoffIndex =
		quantizeBlockSize > 1 ? Math.floor(rawCutoff / quantizeBlockSize) * quantizeBlockSize : rawCutoff
	if (cutoffIndex <= 0) {
		return { messages, compactedCount: 0, charsSaved: 0, cutoffIndex: 0 }
	}

	// Index preceding tool_use names & primary target for informative stubs
	const toolUseMeta = new Map<string, string>()
	for (let i = 0; i < cutoffIndex; i++) {
		const msg = messages[i]
		if (msg.role === "assistant" && Array.isArray(msg.content)) {
			for (const b of msg.content as any[]) {
				if (b?.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string") {
					const input = b.input || {}
					const target =
						typeof input.path === "string"
							? input.path
							: typeof input.file_path === "string"
								? input.file_path
								: typeof input.command === "string"
									? input.command.slice(0, 60)
									: typeof input.query === "string"
										? input.query.slice(0, 60)
										: typeof input.url === "string"
											? input.url.slice(0, 60)
											: undefined
					toolUseMeta.set(b.id, target ? `${b.name}: ${target}` : b.name)
				}
			}
		}
	}

	// Keep a short head of the original content in the stub so the model retains the
	// shape of the result and does not have to re-read the file/tool just to recall it.
	const snippetFromToolResultContent = (content: any): string => {
		if (typeof content === "string") {
			return content.slice(0, STUB_SNIPPET_CHARS)
		}

		if (!Array.isArray(content)) {
			return ""
		}

		const parts: string[] = []
		for (const sub of content) {
			if (sub?.type === "text" && typeof sub.text === "string") {
				parts.push(sub.text)
			}
		}

		return parts.join("\n").slice(0, STUB_SNIPPET_CHARS)
	}

	let compactedCount = 0
	let charsSaved = 0

	const nextMessages = messages.map((msg, idx) => {
		if (idx >= cutoffIndex || !Array.isArray(msg.content)) {
			return msg
		}

		let blockModified = false
		const nextContent = msg.content.map((block: any) => {
			if (block?.type !== "tool_result" || block.is_error) {
				return block
			}

			let textLen = 0
			let lineCount = 0
			let hasImage = false

			if (typeof block.content === "string") {
				textLen = block.content.length
				lineCount = block.content.split("\n").length
			} else if (Array.isArray(block.content)) {
				for (const sub of block.content) {
					if (sub?.type === "image") {
						hasImage = true
					} else if (sub?.type === "text" && typeof sub.text === "string") {
						textLen += sub.text.length
						lineCount += sub.text.split("\n").length
					}
				}
			}

			if (hasImage || textLen < minChars) {
				return block
			}

			const toolLabel = typeof block.tool_use_id === "string" ? toolUseMeta.get(block.tool_use_id) : undefined
			// Never compact active skill instructions or SKILL.md reads — compacting them forces repeated re-reads
			if (toolLabel && (toolLabel.startsWith("skill") || /SKILL\.md/i.test(toolLabel))) {
				return block
			}
			const labelPart = toolLabel ? `${toolLabel}, ` : ""
			const snippet = snippetFromToolResultContent(block.content)
			const stub = snippet
				? `[Compacted tool result (${labelPart}${textLen} chars, ${lineCount} lines). Beginning of the original output:\n${snippet}\n— re-run the tool only if the omitted tail is needed]`
				: `[Compacted tool result (${labelPart}${textLen} chars, ${lineCount} lines) — re-run tool if needed]`
			if (textLen <= stub.length) {
				return block
			}

			blockModified = true
			compactedCount++
			charsSaved += textLen - stub.length
			return {
				...block,
				content: stub,
			}
		})

		return blockModified ? { ...msg, content: nextContent } : msg
	})

	return {
		messages: compactedCount > 0 ? nextMessages : messages,
		compactedCount,
		charsSaved,
		cutoffIndex,
	}
}

/**
 * Default percentage of the context window to use as a buffer when deciding when to truncate.
 * Used by Context Management to determine when to trigger condensation or (fallback) sliding window truncation.
 */
export const TOKEN_BUFFER_PERCENTAGE = 0.1

/**
 * Counts tokens for user content using the provider's token counting implementation.
 *
 * @param {Array<Anthropic.Messages.ContentBlockParam>} content - The content to count tokens for
 * @param {ApiHandler} apiHandler - The API handler to use for token counting
 * @returns {Promise<number>} A promise resolving to the token count
 */
export async function estimateTokenCount(
	content: Array<Anthropic.Messages.ContentBlockParam>,
	apiHandler: ApiHandler,
): Promise<number> {
	if (!content || content.length === 0) return 0
	return apiHandler.countTokens(content)
}

/**
 * Result of truncation operation, includes the truncation ID for UI events.
 */
export type TruncationResult = {
	messages: ApiMessage[]
	truncationId: string
	messagesRemoved: number
}

/**
 * Truncates a conversation by tagging messages as hidden instead of removing them.
 *
 * The first message is always retained, and a specified fraction (rounded to an even number)
 * of messages from the beginning (excluding the first) is tagged with truncationParent.
 * A truncation marker is inserted to track where truncation occurred.
 *
 * This implements non-destructive sliding window truncation, allowing messages to be
 * restored if the user rewinds past the truncation point.
 *
 * @param {ApiMessage[]} messages - The conversation messages.
 * @param {number} fracToRemove - The fraction (between 0 and 1) of messages (excluding the first) to hide.
 * @param {string} taskId - The task ID for the conversation
 * @returns {TruncationResult} Object containing the tagged messages, truncation ID, and count of messages removed.
 */
export function truncateConversation(messages: ApiMessage[], fracToRemove: number, taskId: string): TruncationResult {
	const truncationId = crypto.randomUUID()

	// Filter to only visible messages (those not already truncated)
	// We need to track original indices to correctly tag messages in the full array
	const visibleIndices: number[] = []
	messages.forEach((msg, index) => {
		if (!msg.truncationParent && !msg.isTruncationMarker) {
			visibleIndices.push(index)
		}
	})

	// Calculate how many visible messages to truncate (excluding first visible message)
	const visibleCount = visibleIndices.length
	const rawMessagesToRemove = Math.floor((visibleCount - 1) * fracToRemove)
	const messagesToRemove = rawMessagesToRemove - (rawMessagesToRemove % 2)

	if (messagesToRemove <= 0) {
		// Nothing to truncate
		return {
			messages,
			truncationId,
			messagesRemoved: 0,
		}
	}

	// Get the indices of visible messages to truncate (skip first visible, take next N)
	const indicesToTruncate = new Set(visibleIndices.slice(1, messagesToRemove + 1))

	// Tag messages that are being "truncated" (hidden from API calls)
	const taggedMessages = messages.map((msg, index) => {
		if (indicesToTruncate.has(index)) {
			return { ...msg, truncationParent: truncationId }
		}
		return msg
	})

	// Find the actual boundary - the index right after the last truncated message
	const lastTruncatedVisibleIndex = visibleIndices[messagesToRemove] // Last visible message being truncated
	// If all visible messages except the first are truncated, insert marker at the end
	const firstKeptVisibleIndex = visibleIndices[messagesToRemove + 1] ?? taggedMessages.length

	// Insert truncation marker at the actual boundary (between last truncated and first kept)
	const firstKeptTs = messages[firstKeptVisibleIndex]?.ts ?? Date.now()
	const truncationMarker: ApiMessage = {
		role: "user",
		content: `[Sliding window truncation: ${messagesToRemove} messages hidden to reduce context]`,
		ts: firstKeptTs - 1,
		isTruncationMarker: true,
		truncationId,
	}

	// Insert marker at the boundary position
	// Find where to insert: right before the first kept visible message
	const insertPosition = firstKeptVisibleIndex
	const result = [
		...taggedMessages.slice(0, insertPosition),
		truncationMarker,
		...taggedMessages.slice(insertPosition),
	]

	return {
		messages: result,
		truncationId,
		messagesRemoved: messagesToRemove,
	}
}

/**
 * Options for checking if context management will likely run.
 * A subset of ContextManagementOptions with only the fields needed for threshold calculation.
 */
export type WillManageContextOptions = {
	totalTokens: number
	contextWindow: number
	maxTokens?: number | null
	autoCondenseContext: boolean
	autoCondenseContextPercent: number
	profileThresholds: Record<string, number>
	currentProfileId: string
	lastMessageTokens: number
	/** Optional absolute token limit to trigger condensing early on massive context windows */
	maxContextTokensBeforeCondense?: number
}

/**
 * Checks whether context management (condensation or truncation) will likely run based on current token usage.
 *
 * This is useful for showing UI indicators before `manageContext` is actually called,
 * without duplicating the threshold calculation logic.
 *
 * @param {WillManageContextOptions} options - The options for threshold calculation
 * @returns {boolean} True if context management will likely run, false otherwise
 */
export function willManageContext({
	totalTokens,
	contextWindow,
	maxTokens,
	autoCondenseContext,
	autoCondenseContextPercent,
	profileThresholds,
	currentProfileId,
	lastMessageTokens,
	maxContextTokensBeforeCondense,
}: WillManageContextOptions): boolean {
	if (!autoCondenseContext) {
		// When auto-condense is disabled, only truncation can occur
		const reservedTokens = maxTokens || ANTHROPIC_DEFAULT_MAX_TOKENS
		const prevContextTokens = totalTokens + lastMessageTokens
		const allowedTokens = contextWindow * (1 - TOKEN_BUFFER_PERCENTAGE) - reservedTokens
		return prevContextTokens > allowedTokens
	}

	const reservedTokens = maxTokens || ANTHROPIC_DEFAULT_MAX_TOKENS
	const prevContextTokens = totalTokens + lastMessageTokens
	const allowedTokens = contextWindow * (1 - TOKEN_BUFFER_PERCENTAGE) - reservedTokens

	// Determine the effective threshold to use
	let effectiveThreshold = autoCondenseContextPercent
	const profileThreshold = profileThresholds[currentProfileId]
	if (profileThreshold !== undefined) {
		if (profileThreshold === -1) {
			effectiveThreshold = autoCondenseContextPercent
		} else if (profileThreshold >= MIN_CONDENSE_THRESHOLD && profileThreshold <= MAX_CONDENSE_THRESHOLD) {
			effectiveThreshold = profileThreshold
		}
		// Invalid values fall back to global setting (effectiveThreshold already set)
	}

	const contextPercent = (100 * prevContextTokens) / contextWindow
	const exceededAbsoluteThreshold =
		maxContextTokensBeforeCondense !== undefined && prevContextTokens >= maxContextTokensBeforeCondense
	return contextPercent >= effectiveThreshold || prevContextTokens > allowedTokens || exceededAbsoluteThreshold
}

/**
 * Context Management: Conditionally manages the conversation context when approaching limits.
 *
 * Attempts intelligent condensation of prior messages when thresholds are reached.
 * Falls back to sliding window truncation if condensation is unavailable or fails.
 *
 * @param {ContextManagementOptions} options - The options for truncation/condensation
 * @returns {Promise<ApiMessage[]>} The original, condensed, or truncated conversation messages.
 */

export type ContextManagementOptions = {
	messages: ApiMessage[]
	totalTokens: number
	contextWindow: number
	maxTokens?: number | null
	apiHandler: ApiHandler
	autoCondenseContext: boolean
	autoCondenseContextPercent: number
	systemPrompt: string
	taskId: string
	customCondensingPrompt?: string
	profileThresholds: Record<string, number>
	currentProfileId: string
	/** Optional absolute token limit to trigger condensing early on massive context windows */
	maxContextTokensBeforeCondense?: number
	/** Optional metadata to pass through to the condensing API call (tools, taskId, etc.) */
	metadata?: ApiHandlerCreateMessageMetadata
	/** Optional environment details string to include in the condensed summary */
	environmentDetails?: string
	/** Optional array of file paths read by Mirror VS during the task (will be folded via tree-sitter) */
	filesReadByMirror?: string[]
	/** Optional current working directory for resolving file paths (required if filesReadByMirror is provided) */
	cwd?: string
	/** Optional controller for file access validation */
	mirrorIgnoreController?: MirrorIgnoreController
	/** When false, do not auto-truncate on condensation failure; return needsTruncationApproval instead */
	allowTruncationFallback?: boolean
	/**
	 * When true, reduce the conversation unconditionally, ignoring the local
	 * token estimate and threshold gates. Used after the provider itself
	 * rejected the request for exceeding its context window — the provider's
	 * error is authoritative, and the local estimate may be wrong (e.g. a
	 * custom proxy whose real limit is smaller than the configured window).
	 */
	forceContextReduction?: boolean
}

export type ContextManagementResult = SummarizeResponse & {
	prevContextTokens: number
	truncationId?: string
	messagesRemoved?: number
	newContextTokensAfterTruncation?: number
	needsTruncationApproval?: boolean
}

/**
 * Conditionally manages conversation context (condense and fallback truncation).
 *
 * @param {ContextManagementOptions} options - The options for truncation/condensation
 * @returns {Promise<ContextManagementResult>} The result of context management.
 */
export async function manageContext({
	messages,
	totalTokens,
	contextWindow,
	maxTokens,
	apiHandler,
	autoCondenseContext,
	autoCondenseContextPercent,
	systemPrompt,
	taskId,
	customCondensingPrompt,
	profileThresholds,
	currentProfileId,
	maxContextTokensBeforeCondense,
	metadata,
	environmentDetails,
	filesReadByMirror,
	cwd,
	mirrorIgnoreController,
	allowTruncationFallback = true,
	forceContextReduction = false,
}: ContextManagementOptions): Promise<ContextManagementResult> {
	let error: string | undefined
	let errorDetails: string | undefined
	let cost = 0
	// Calculate the maximum tokens reserved for response
	const reservedTokens = maxTokens || ANTHROPIC_DEFAULT_MAX_TOKENS

	// Estimate tokens for the last message (which is always a user message)
	const lastMessage = messages[messages.length - 1]
	const lastMessageContent = lastMessage.content
	const lastMessageTokens = Array.isArray(lastMessageContent)
		? await estimateTokenCount(lastMessageContent, apiHandler)
		: await estimateTokenCount([{ type: "text", text: lastMessageContent as string }], apiHandler)

	// Calculate total effective tokens (totalTokens never includes the last message)
	const prevContextTokens = totalTokens + lastMessageTokens

	// Calculate available tokens for conversation history
	// Truncate if we're within TOKEN_BUFFER_PERCENTAGE of the context window
	const allowedTokens = contextWindow * (1 - TOKEN_BUFFER_PERCENTAGE) - reservedTokens

	// Determine the effective threshold to use
	let effectiveThreshold = autoCondenseContextPercent
	const profileThreshold = profileThresholds[currentProfileId]
	if (profileThreshold !== undefined) {
		if (profileThreshold === -1) {
			// Special case: -1 means inherit from global setting
			effectiveThreshold = autoCondenseContextPercent
		} else if (profileThreshold >= MIN_CONDENSE_THRESHOLD && profileThreshold <= MAX_CONDENSE_THRESHOLD) {
			// Valid custom threshold
			effectiveThreshold = profileThreshold
		} else {
			// Invalid threshold value, fall back to global setting
			console.warn(
				`Invalid profile threshold ${profileThreshold} for profile "${currentProfileId}". Using global default of ${autoCondenseContextPercent}%`,
			)
			effectiveThreshold = autoCondenseContextPercent
		}
	}
	// If no specific threshold is found for the profile, fall back to global setting

	// Micro-compact stale oversized tool results before triggering expensive condensation/truncation
	let workingMessages = messages
	if (prevContextTokens >= allowedTokens * 0.5 && messages.length > 12) {
		const compacted = compactStaleToolResults(messages)
		if (compacted.compactedCount > 0) {
			workingMessages = compacted.messages
		}
	}

	if (autoCondenseContext || forceContextReduction) {
		const contextPercent = (100 * prevContextTokens) / contextWindow
		const exceededAbsoluteThreshold =
			maxContextTokensBeforeCondense !== undefined && prevContextTokens >= maxContextTokensBeforeCondense
		if (
			forceContextReduction ||
			contextPercent >= effectiveThreshold ||
			prevContextTokens > allowedTokens ||
			exceededAbsoluteThreshold
		) {
			// Attempt to intelligently condense the context
			let result = await summarizeConversation({
				messages: workingMessages,
				apiHandler,
				systemPrompt,
				taskId,
				isAutomaticTrigger: true,
				customCondensingPrompt,
				metadata,
				environmentDetails,
				filesReadByMirror,
				cwd,
				mirrorIgnoreController,
			})

			// Never accept condensation that increased context tokens — redo without
			// optional folded-file / environment bloat, and reject if still larger.
			if (
				!result.error &&
				result.newContextTokens !== undefined &&
				prevContextTokens > 0 &&
				result.newContextTokens >= prevContextTokens
			) {
				const leanResult = await summarizeConversation({
					messages: workingMessages,
					apiHandler,
					systemPrompt,
					taskId,
					isAutomaticTrigger: true,
					customCondensingPrompt,
					metadata,
					cwd,
					mirrorIgnoreController,
				})
				if (
					!leanResult.error &&
					leanResult.newContextTokens !== undefined &&
					leanResult.newContextTokens < prevContextTokens
				) {
					result = leanResult
				} else {
					result = {
						messages,
						summary: "",
						cost: result.cost + (leanResult.cost ?? 0),
						error: "Context condensation did not reduce token count",
					}
				}
			}

			if (result.error) {
				error = result.error
				errorDetails = result.errorDetails
				cost = result.cost
			} else {
				return { ...result, prevContextTokens }
			}
		}
	}

	// Fall back to sliding window truncation if needed
	if (forceContextReduction || prevContextTokens > allowedTokens) {
		if (!allowTruncationFallback) {
			return {
				messages,
				prevContextTokens,
				summary: "",
				cost,
				error,
				errorDetails,
				needsTruncationApproval: true,
			}
		}

		const { accepted, truncationResult, newContextTokensAfterTruncation } = await truncateWithTokenReduction(
			workingMessages,
			prevContextTokens,
			systemPrompt,
			apiHandler,
			taskId,
		)

		if (!accepted) {
			return {
				messages,
				prevContextTokens,
				summary: "",
				cost,
				error,
				errorDetails,
			}
		}

		return {
			messages: truncationResult.messages,
			prevContextTokens,
			summary: "",
			cost,
			error,
			errorDetails,
			truncationId: truncationResult.truncationId,
			messagesRemoved: truncationResult.messagesRemoved,
			newContextTokensAfterTruncation,
		}
	}
	// No truncation or condensation needed (return compacted messages if any stale tool results were trimmed)
	return { messages: workingMessages, summary: "", cost, prevContextTokens, error, errorDetails }
}

async function countEffectiveContextTokens(
	messages: ApiMessage[],
	systemPrompt: string,
	apiHandler: ApiHandler,
): Promise<number> {
	const effectiveMessages = messages.filter((msg) => !msg.truncationParent && !msg.isTruncationMarker)
	const blocksToCount: Array<Anthropic.Messages.ContentBlockParam> = [{ type: "text", text: systemPrompt }]
	for (const msg of effectiveMessages) {
		const content = msg.content
		if (Array.isArray(content)) {
			blocksToCount.push(...content)
		} else if (typeof content === "string") {
			blocksToCount.push({ type: "text", text: content })
		}
	}
	return estimateTokenCount(blocksToCount, apiHandler)
}

/**
 * Truncates conversation with a strict token-reduction guarantee: if 50%
 * truncation still yields >= prevContextTokens, retries more aggressively
 * (75%, 90% + micro-compaction) and never accepts a result that increases tokens.
 */
export async function truncateWithTokenReduction(
	messages: ApiMessage[],
	prevContextTokens: number,
	systemPrompt: string,
	apiHandler: ApiHandler,
	taskId: string,
): Promise<{
	accepted: boolean
	truncationResult: TruncationResult
	newContextTokensAfterTruncation: number
}> {
	let bestResult = truncateConversation(messages, 0.5, taskId)
	let bestTokens = await countEffectiveContextTokens(bestResult.messages, systemPrompt, apiHandler)

	if (prevContextTokens <= 0 || bestTokens < prevContextTokens) {
		return { accepted: true, truncationResult: bestResult, newContextTokensAfterTruncation: bestTokens }
	}

	for (const frac of [0.75, 0.9]) {
		const candidate = truncateConversation(messages, frac, taskId)
		const compacted = compactStaleToolResults(candidate.messages, { keepRecentMessages: 2, minChars: 800 })
		const candidateMessages = compacted.compactedCount > 0 ? compacted.messages : candidate.messages
		const candidateTokens = await countEffectiveContextTokens(candidateMessages, systemPrompt, apiHandler)
		if (candidateTokens < bestTokens) {
			bestResult = { ...candidate, messages: candidateMessages }
			bestTokens = candidateTokens
		}
		if (bestTokens < prevContextTokens) {
			return { accepted: true, truncationResult: bestResult, newContextTokensAfterTruncation: bestTokens }
		}
	}

	return { accepted: false, truncationResult: bestResult, newContextTokensAfterTruncation: bestTokens }
}
