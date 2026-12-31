import { Anthropic } from "@anthropic-ai/sdk"
import { ApiMessage } from "../task-persistence/apiMessages"
import { isShellReadCommand } from "../tools/helpers/readBudget"

export interface PruneHistoricalToolResultsOptions {
	/**
	 * Number of recent turns (user/assistant pairs) to keep 100% unpruned in active working memory.
	 * Default: 6 turns. A larger window means short (7-9 turn) tasks never fold the turn-0 read
	 * and re-send it verbatim on every later request.
	 */
	keepRecentTurns?: number
	/**
	 * Size-aware hot window: a tool result larger than `maxHotToolResultChars` is folded once it is
	 * older than this many turns, even if it still sits inside `keepRecentTurns`. One 2000-line read
	 * is ~15k tokens, so leaving it in the window dominates the cost of every later turn.
	 * Default: 2 turns. Set to 0 to disable the size-aware fold.
	 */
	hotResultTurns?: number
	/**
	 * Character threshold above which a tool result is considered "hot" (see `hotResultTurns`).
	 * Kept well above `maxToolResultChars` so ordinary small outputs stay byte-identical.
	 * Default: 8000 characters (~2000 tokens).
	 */
	maxHotToolResultChars?: number
	/**
	 * Maximum character length for a historical tool result before it is folded.
	 * Default: 4000 characters (~1000 tokens).
	 */
	maxToolResultChars?: number
	/**
	 * Step size (in turns) for quantizing the pruning cutoff.
	 * Instead of advancing the pruning cutoff by 1 turn on every single turn (which invalidates
	 * the LLM prompt prefix cache on every request after keepRecentTurns), pruning advances in stable
	 * quantized blocks. This keeps the historical prefix byte-for-byte identical across consecutive
	 * turns, maximizing prompt cache hit rates (>90%) and drastically lowering multi-turn cost.
	 * Default: 6 turns (or keepRecentTurns if smaller).
	 */
	pruneBlockSize?: number
	/**
	 * Whether to prune heavy base64 historical screenshots from older turns.
	 * When true, image blocks in historical turns older than keepRecentTurns are replaced with a lightweight
	 * text summary, conserving thousands of vision tokens while preserving active turns in full fidelity.
	 * Default: true.
	 */
	pruneHistoricalScreenshots?: boolean
	/**
	 * Maximum number of most recent screenshot tool results to keep in full image fidelity
	 * across the entire conversation (including active turns). Older screenshots are folded
	 * to text placeholders to prevent vision token bloat during GUI/device loops.
	 * Default: 2.
	 */
	maxRecentScreenshots?: number
	/**
	 * Protect small, non-superseded `read_file` slices under this many lines from folding
	 * while they are within `smallReadKeepTurns` turns or belong to one of the last
	 * `recentDistinctReadFiles` distinct files read.
	 * Default: 150 lines.
	 */
	smallReadMaxLines?: number
	/**
	 * Number of recent turns to protect small `read_file` slices (< `smallReadMaxLines`).
	 * Default: 12 turns.
	 */
	smallReadKeepTurns?: number
	/**
	 * Number of most recently read distinct file paths whose small slices (< `smallReadMaxLines`)
	 * are protected from folding.
	 * Default: 3 files.
	 */
	recentDistinctReadFiles?: number
}

const DEFAULT_KEEP_RECENT_TURNS = 6
const DEFAULT_MAX_TOOL_RESULT_CHARS = 4000
const DEFAULT_PRUNE_BLOCK_SIZE = 2
export const DEFAULT_HOT_RESULT_TURNS = 2
export const DEFAULT_MAX_HOT_TOOL_RESULT_CHARS = 8000
const DEFAULT_PRUNE_HISTORICAL_SCREENSHOTS = true
const DEFAULT_SMALL_READ_MAX_LINES = 250
const DEFAULT_SMALL_READ_KEEP_TURNS = 12
const DEFAULT_RECENT_DISTINCT_READ_FILES = 3
/**
 * Superseded reads below this size are kept verbatim: folding a tiny file to a
 * digest saves ~nothing and destroys the only copy of small file contents the
 * model may need (e.g. a 7-line test file it later overwrites).
 */
const MIN_SUPERSEDED_FOLD_CHARS = 1200

/**
 * Prunes large, superseded historical tool results from older conversation turns.
 *
 * Designed to be called exclusively in the API request projection (`TaskApiRequest`).
 * Does NOT mutate the stored conversation history in `this.task.apiConversationHistory`,
 * preserving full rewind capability, checkpoints, and UI chat fidelity.
 *
 * Rules:
 * 1. The last `keepRecentTurns` turns are preserved in full fidelity.
 * 2. Error tool results (`is_error: true`) are NEVER pruned (the model must remember what failed).
 * 3. Results containing images in historical turns have base64 image data folded to preserve context (unless pruneHistoricalScreenshots is false).
 * 4. Small tool results under `maxToolResultChars` are left completely untouched.
 * 5. Large tool results are folded to preserve the initial snippet/header while dropping the bulk body.
 * 6. Pruning cutoff advances in quantized blocks (`pruneBlockSize`) to preserve prefix prompt caching.
 */
function capRecentScreenshots(
	messages: ApiMessage[],
	pruneHistoricalScreenshots: boolean,
	maxRecentScreenshots: number,
): ApiMessage[] {
	if (!pruneHistoricalScreenshots || maxRecentScreenshots < 0) {
		return messages
	}

	let keptScreenshots = 0
	const result = [...messages]
	for (let i = result.length - 1; i >= 0; i--) {
		const msg = result[i]
		if (msg.role !== "user" || !Array.isArray(msg.content)) continue

		let modifiedMsg = false
		const updatedContent = [...msg.content]
		for (let j = updatedContent.length - 1; j >= 0; j--) {
			const block = updatedContent[j]
			if (block.type !== "tool_result") continue
			const tr = block as Anthropic.Messages.ToolResultBlockParam
			if (!Array.isArray(tr.content) || !tr.content.some((p) => p.type === "image")) continue

			if (keptScreenshots < maxRecentScreenshots) {
				keptScreenshots++
			} else {
				modifiedMsg = true
				const textParts = tr.content.filter((p) => p.type === "text") as Anthropic.Messages.TextBlockParam[]
				updatedContent[j] = {
					...tr,
					content: [
						...textParts,
						{ type: "text", text: "[... Earlier screenshot folded to conserve vision tokens ...]" },
					],
				}
			}
		}

		if (modifiedMsg) {
			result[i] = { ...msg, content: updatedContent }
		}
	}

	return result
}

/**
 * Build a compact digest of a previously-read file so the model can decide whether
 * it needs to re-read. Keeps the file's shape (line count, exports, key anchors)
 * without the full body.
 */
export function buildReadDigest(content: string, maxAnchors = 12, options?: { shownThroughLine?: number }): string {
	if (!content) return "(empty)"
	const rawLines = content.split("\n")

	// read_file returns line-numbered output ("123 | const x = 1") with a truncation header.
	// Strip the "N | " prefix so symbol/anchor detection actually matches the code, and track
	// the original line number for anchors.
	const numbered = rawLines.some((l) => /^\s*\d+\s*\|/.test(l))
	const lineNoRe = /^\s*(\d+)\s*\|\s?(.*)$/
	const lines: string[] = []
	const lineNumbers: number[] = []
	for (const raw of rawLines) {
		if (numbered) {
			const m = raw.match(lineNoRe)
			// Skip unnumbered preview headers/digests when parsing line-numbered read_file output
			// so they don't inflate the line count or pollute symbol/anchor detection.
			if (!m) continue
			lines.push(m[2])
			lineNumbers.push(Number(m[1]))
		} else {
			lines.push(raw)
			lineNumbers.push(lines.length)
		}
	}
	const total = lines.length

	// Function/class declarations with their line numbers: the most actionable orientation
	// signal (the model can jump straight to the right range instead of re-reading).
	const allAnchors: Array<{ lineNo: number; text: string }> = []
	const declRe =
		/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:pub\s+)?(?:function|class|def|func|fn)\s+([A-Za-z_$][\w$]*)/
	const jsxRe = /^\s*(?:export\s+)?(?:function|const)\s+[A-Z][\w$]*\s*[=(]/
	const seenAnchors = new Set<string>()
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]
		const m = line.match(declRe)
		const isJsx = jsxRe.test(line)
		if (!m && !isJsx) continue
		const name = m
			? m[1]
			: line
					.trim()
					.split(/[\s=(]+/)
					.slice(0, 3)
					.join(" ")
		if (seenAnchors.has(name)) continue
		seenAnchors.add(name)
		allAnchors.push({ lineNo: lineNumbers[i], text: `L${lineNumbers[i]}: ${line.trim().slice(0, 80)}` })
	}
	// When a file has more declarations than fit, rank by SUBSTANCE (how many lines the
	// declaration owns) instead of position. A file's biggest functions are the ones a
	// reader is usually asked about; position-based head/tail sampling fills the outline
	// with tiny helpers and drops the real entry points, so the model spends a whole turn
	// searching for a symbol the outline already had in hand. One slot is reserved for the
	// last declaration so the file's tail (exports, trailing helpers) stays visible.
	let anchors: Array<{ lineNo: number; text: string }>
	if (allAnchors.length > maxAnchors) {
		const spans = allAnchors.map((a, i) => {
			const next = allAnchors[i + 1]
			return { ...a, span: (next ? next.lineNo : total + 1) - a.lineNo }
		})
		const tail = spans[spans.length - 1]
		const ranked = spans
			.slice(0, -1)
			.sort((a, b) => b.span - a.span || a.lineNo - b.lineNo)
			.slice(0, maxAnchors - 1)
		anchors = [...ranked, tail].sort((a, b) => a.lineNo - b.lineNo)
	} else {
		anchors = allAnchors
	}

	// Keep the symbol list too (for files with few anchors), capped.
	const symbols: string[] = []
	const symbolRe =
		/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/
	for (const line of lines) {
		const m = line.match(symbolRe)
		if (m && !symbols.includes(m[1])) symbols.push(m[1])
		if (symbols.length >= maxAnchors) break
	}

	const parts = [`${total} lines.`]
	if (symbols.length > 0) parts.push(`Symbols: ${symbols.join(", ")}.`)
	// When the digest is appended to a bounded preview, the model has ALREADY been shown the
	// head of the file verbatim. Label those anchors so it does not spend a turn re-reading
	// lines that are sitting right above the digest.
	const shownThrough = options?.shownThroughLine ?? 0
	if (anchors.length > 0) {
		if (shownThrough > 0) {
			const shown = anchors.filter((a) => a.lineNo <= shownThrough)
			const unread = anchors.filter((a) => a.lineNo > shownThrough)
			if (shown.length > 0) {
				parts.push(
					`Anchors already in the text above (do NOT re-read these lines):\n${shown.map((a) => `  ${a.text}`).join("\n")}`,
				)
			}
			if (unread.length > 0) {
				parts.push(`Anchors not yet read:\n${unread.map((a) => `  ${a.text}`).join("\n")}`)
			}
		} else {
			parts.push(`Anchors:\n${anchors.map((a) => `  ${a.text}`).join("\n")}`)
		}
	}
	return parts.join("\n")
}

export function pruneHistoricalToolResults(
	messages: ApiMessage[],
	options: PruneHistoricalToolResultsOptions = {},
): ApiMessage[] {
	if (!messages || messages.length === 0) {
		return messages
	}

	const keepRecentTurns = options.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS
	const maxToolResultChars = options.maxToolResultChars ?? DEFAULT_MAX_TOOL_RESULT_CHARS
	const pruneBlockSize = Math.max(
		1,
		options.pruneBlockSize ?? Math.min(DEFAULT_PRUNE_BLOCK_SIZE, Math.max(1, keepRecentTurns)),
	)
	const pruneHistoricalScreenshots = options.pruneHistoricalScreenshots ?? DEFAULT_PRUNE_HISTORICAL_SCREENSHOTS
	const hotResultTurns = options.hotResultTurns ?? DEFAULT_HOT_RESULT_TURNS
	const maxHotToolResultChars = options.maxHotToolResultChars ?? DEFAULT_MAX_HOT_TOOL_RESULT_CHARS
	const smallReadMaxLines = options.smallReadMaxLines ?? DEFAULT_SMALL_READ_MAX_LINES
	const smallReadKeepTurns = options.smallReadKeepTurns ?? DEFAULT_SMALL_READ_KEEP_TURNS
	const recentDistinctReadFiles = options.recentDistinctReadFiles ?? DEFAULT_RECENT_DISTINCT_READ_FILES

	// 0. Always sanitize degenerated assistant tool_use diffs across messages to prevent autoregressive priming loops
	const sanitizedMessages = messages.map((msg) => {
		if (msg.role !== "assistant" || !Array.isArray(msg.content)) {
			return msg
		}

		let didModifyAssistant = false
		const newContent = msg.content.map((block) => {
			if (block.type === "tool_use" && (block as any).name === "apply_diff") {
				const input = (block as any).input
				if (input && typeof input.diff === "string") {
					const diff = input.diff
					const sepCount = (diff.match(/=======/g) || []).length
					const searchCount = (diff.match(/<<<<<<< SEARCH/g) || []).length
					const hasConsecutiveSeps = /=======\s*\n\s*=======/.test(diff)
					const hasUnmatchedSepBurst = sepCount > 2 && sepCount !== searchCount
					const hasDegenerateLines = /(?:^|\n)(.+)\n(?:\1\n){3,}/.test(diff)
					const hasStemLoop = /([a-zA-Z0-9_$]{2,30})\1{5,}/.test(diff)

					// Legitimate multi-hunk apply_diff calls routinely have 3-12 matched hunks;
					// only treat consecutive/unmatched separator bursts or >12 hunks as degeneration.
					if (
						hasConsecutiveSeps ||
						hasUnmatchedSepBurst ||
						sepCount > 12 ||
						hasDegenerateLines ||
						hasStemLoop
					) {
						didModifyAssistant = true
						return {
							...block,
							input: {
								...input,
								diff: "[Failed diff content contained repetitive degeneration - sanitized to prevent context poisoning]",
							},
						}
					}
				}
			}
			return block
		})

		return didModifyAssistant ? { ...msg, content: newContent } : msg
	})

	const maxRecentScreenshots = options.maxRecentScreenshots ?? 2

	// Count total user messages (turns)
	let totalUserTurns = 0
	for (const msg of sanitizedMessages) {
		if (msg.role === "user") {
			totalUserTurns++
		}
	}

	const excessTurns = totalUserTurns - keepRecentTurns
	// Quantize into stable blocks so historical messages stay byte-for-byte identical in prompt cache
	const prunedTurnCount = excessTurns <= 0 ? 0 : Math.floor(excessTurns / pruneBlockSize) * pruneBlockSize

	// Find the cutoff index for prunedTurnCount starting from the beginning of the conversation.
	// Only the first prunedTurnCount user turns will have their historical tool results folded.
	let userTurnsSeen = 0
	let cutoffIndex = 0

	for (let i = 0; i < sanitizedMessages.length; i++) {
		if (sanitizedMessages[i].role === "user") {
			userTurnsSeen++
			if (userTurnsSeen === prunedTurnCount) {
				cutoffIndex = i + 1
				break
			}
		}
	}

	// Size-aware hot window: a single huge result (e.g. a 2000-line read) dominates the cost of
	// every later request, so it is folded once it is older than `hotResultTurns` turns even while
	// it still sits inside `keepRecentTurns`. Messages before this cutoff are candidates; only
	// results larger than `maxHotToolResultChars` are actually folded.
	let hotCutoffIndex = 0
	if (hotResultTurns > 0 && totalUserTurns > hotResultTurns) {
		// Quantize the hot cutoff with the same block size so the folded prefix stays
		// byte-for-byte stable across consecutive turns (prompt-cache friendly).
		const rawHotTurns = totalUserTurns - hotResultTurns
		const hotTurnCount = Math.floor(rawHotTurns / pruneBlockSize) * pruneBlockSize
		let seen = 0
		for (let i = 0; i < sanitizedMessages.length; i++) {
			if (sanitizedMessages[i].role === "user") {
				seen++
				if (seen === hotTurnCount) {
					hotCutoffIndex = i + 1
					break
				}
			}
		}
	}

	if (cutoffIndex === 0 && hotCutoffIndex === 0) {
		return capRecentScreenshots(sanitizedMessages, pruneHistoricalScreenshots, maxRecentScreenshots)
	}

	// Map tool_use_id to tool name and input path to detect superseded reads
	const toolUseMap = new Map<string, { name: string; path?: string; command?: string; completionResult?: string }>()
	const readCalls: Array<{
		id: string
		path: string
		msgIndex: number
		start: number
		end: number
		isOutline: boolean
	}> = []
	// Edits per path, so supersession is time-ordered AND range-aware: a read is only
	// superseded by an edit that happened AFTER it AND overlaps the lines it read.
	//  - Path-only invalidation folded post-edit reads into digests, so the model re-read the
	//    file it had just fetched (the post-edit verification loop).
	//  - Range-only invalidation (ignoring the edit's own range) folded an untouched read of
	//    lines 1-120 to a digest after an edit at line 2601, so the model lost the function it
	//    was comparing against and re-read it.
	// Each entry carries the edited region parsed from the edit tool result ("lines N-M of T");
	// when no range is available the edit invalidates the whole path (the safe fallback).
	const editsByPath = new Map<string, Array<{ msgIndex: number; start?: number; end?: number; full?: boolean }>>()
	const editCallIds = new Map<string, { path: string; msgIndex: number }>()

	for (let i = 0; i < sanitizedMessages.length; i++) {
		const msg = sanitizedMessages[i]
		if (msg.role === "assistant" && Array.isArray(msg.content)) {
			for (const block of msg.content) {
				if (block.type === "tool_use") {
					const toolUse = block as Anthropic.Messages.ToolUseBlockParam
					const input = (toolUse.input as any) || {}
					const rawPath = typeof input.path === "string" ? input.path.trim() : undefined
					const rawCommand =
						toolUse.name === "execute_command" && typeof input.command === "string"
							? input.command.trim()
							: undefined
					const completionResult =
						toolUse.name === "attempt_completion" && typeof input.result === "string"
							? input.result
							: undefined
					toolUseMap.set(toolUse.id, {
						name: toolUse.name,
						path: rawPath,
						command: rawCommand,
						completionResult,
					})

					if (rawPath) {
						if (toolUse.name === "read_file") {
							// Range-aware supersession: reading lines 51-80 must NOT supersede an
							// earlier read of lines 1-50 (disjoint ranges). Without this, alternating
							// range reads ping-pong: each read folds the previous one, so the model
							// re-reads forever.
							const isOutline = input.mode === "skeleton" || input.mode === "indentation"
							const startRaw = input.start_line ?? input.offset
							const start =
								startRaw !== undefined && Number.isFinite(Number(startRaw))
									? Math.max(1, Number(startRaw))
									: 1
							const endRaw = input.end_line
							const limitRaw = input.limit
							let end = Number.POSITIVE_INFINITY
							if (endRaw !== undefined && Number.isFinite(Number(endRaw))) {
								end = Number(endRaw)
							} else if (limitRaw !== undefined && Number.isFinite(Number(limitRaw))) {
								end = start + Math.max(1, Number(limitRaw)) - 1
							} else if (startRaw !== undefined) {
								// Only a start was given: open-ended to EOF.
								end = Number.POSITIVE_INFINITY
							}
							readCalls.push({ id: toolUse.id, path: rawPath, msgIndex: i, start, end, isOutline })
						} else if (
							toolUse.name === "apply_diff" ||
							toolUse.name === "write_to_file" ||
							toolUse.name === "search_and_replace" ||
							toolUse.name === "edit_file" ||
							toolUse.name === "insert_content"
						) {
							const edits = editsByPath.get(rawPath) ?? []
							// write_to_file replaces the whole file, so every prior read of the path
							// is stale regardless of line ranges.
							edits.push({ msgIndex: i, full: toolUse.name === "write_to_file" })
							editsByPath.set(rawPath, edits)
							editCallIds.set(toolUse.id, { path: rawPath, msgIndex: i })
						}
					}
				}
			}
		}
	}

	// Parse ALL edited regions out of each edit tool result ("lines N-M of T"), including
	// secondary hunks ("Also edited — lines S2-E2 of T:"), so every hunk invalidates the
	// prior reads it actually overlaps. Also tighten unbounded read_file calls to the actual
	// range returned when a bounded preview header ("Showing lines 1-250 of 3345") is present.
	const editedRangeRe = /lines (\d+)-(\d+) of \d+/g
	const showingRangeRe = /Showing lines (\d+)-(\d+) of \d+/
	const readCallsById = new Map(readCalls.map((c) => [c.id, c]))
	for (const msg of sanitizedMessages) {
		if (msg.role !== "user" || !Array.isArray(msg.content)) continue
		for (const block of msg.content) {
			if (block.type !== "tool_result") continue
			const toolResult = block as Anthropic.Messages.ToolResultBlockParam
			const text =
				typeof toolResult.content === "string"
					? toolResult.content
					: Array.isArray(toolResult.content)
						? toolResult.content.map((p: any) => (p.type === "text" ? p.text : "")).join("\n")
						: ""

			const readCall = readCallsById.get(toolResult.tool_use_id)
			if (readCall && readCall.end === Number.POSITIVE_INFINITY) {
				const showingMatch = text.match(showingRangeRe)
				if (showingMatch) {
					readCall.start = Math.max(1, Number(showingMatch[1]))
					readCall.end = Math.max(readCall.start, Number(showingMatch[2]))
				}
			}

			const edit = editCallIds.get(toolResult.tool_use_id)
			if (!edit) continue
			const matches = [...text.matchAll(editedRangeRe)]
			if (matches.length === 0) continue
			const existing = editsByPath.get(edit.path) ?? []
			const idx = existing.findIndex((e) => e.msgIndex === edit.msgIndex)
			if (idx !== -1) {
				const isFull = existing[idx].full === true
				const newEntries = matches.map((m) => ({
					msgIndex: edit.msgIndex,
					start: Number(m[1]),
					end: Number(m[2]),
					...(isFull ? { full: true } : {}),
				}))
				existing.splice(idx, 1, ...newEntries)
				editsByPath.set(edit.path, existing)
			}
		}
	}

	let smallReadCutoffIndex = Number.POSITIVE_INFINITY
	if (smallReadKeepTurns > 0) {
		if (totalUserTurns <= smallReadKeepTurns) {
			smallReadCutoffIndex = 0
		} else {
			const rawSmallTurns = totalUserTurns - smallReadKeepTurns
			const smallTurnCount = Math.floor(rawSmallTurns / pruneBlockSize) * pruneBlockSize
			let seen = 0
			for (let i = 0; i < sanitizedMessages.length; i++) {
				if (sanitizedMessages[i].role === "user") {
					seen++
					if (seen === smallTurnCount) {
						smallReadCutoffIndex = i + 1
						break
					}
				}
			}
		}
	}

	const supersededToolUseIds = new Set<string>()
	// Last N distinct file paths read, so small slices of actively worked files stay intact.
	const recentReadPaths = new Set<string>()
	for (let i = readCalls.length - 1; i >= 0 && recentReadPaths.size < recentDistinctReadFiles; i--) {
		recentReadPaths.add(readCalls[i].path)
	}
	// Per path, the ranges covered by later reads (only content reads, not outlines).
	const coveredRangesByPath = new Map<string, Array<{ start: number; end: number }>>()

	for (let i = readCalls.length - 1; i >= 0; i--) {
		const call = readCalls[i]
		const covered = coveredRangesByPath.get(call.path) ?? []
		// A read is superseded when an edit AFTER it touched the lines it read, or when a later
		// read covers its entire range. Disjoint ranges (1-50 then 51-80) stay in context
		// together, and a read taken after the last edit is the freshest copy — never fold it.
		// An edit whose region is unknown invalidates the whole path (safe fallback).
		const editedAfterRead = (editsByPath.get(call.path) ?? []).some((edit) => {
			if (edit.msgIndex <= call.msgIndex) return false
			if (edit.full) return true
			if (edit.start === undefined || edit.end === undefined) return true
			return edit.start <= call.end && edit.end >= call.start
		})
		const coveredByLaterRead = !call.isOutline && covered.some((r) => r.start <= call.start && r.end >= call.end)
		if (editedAfterRead || coveredByLaterRead) {
			supersededToolUseIds.add(call.id)
		}
		if (!call.isOutline) {
			covered.push({ start: call.start, end: call.end })
			coveredRangesByPath.set(call.path, covered)
		}
	}

	const prunedMessages = sanitizedMessages.map((msg, index) => {
		// Normal fold applies before cutoffIndex; the size-aware hot fold applies before hotCutoffIndex
		// (and only to results larger than maxHotToolResultChars).
		const inNormalFold = index < cutoffIndex
		const inHotFold = index < hotCutoffIndex
		if ((!inNormalFold && !inHotFold) || msg.role !== "user" || !Array.isArray(msg.content)) {
			return msg
		}

		let didModify = false
		const newContent = msg.content.map((block) => {
			// Fold historical environment details in intermediate turns to conserve thousands of tokens.
			// We preserve turn 0 (initial request) to retain workspace root and baseline instructions.
			if (block.type === "text" && typeof (block as any).text === "string") {
				const text = (block as any).text as string
				if (
					inNormalFold &&
					index > 0 &&
					text.includes("<environment_details>") &&
					text.includes("</environment_details>")
				) {
					const foldedText = text.replace(
						/<environment_details>[\s\S]*?<\/environment_details>/g,
						"<environment_details>\n[... Historical environment details folded to conserve context ...]\n</environment_details>",
					)
					if (foldedText !== text && foldedText.length < text.length) {
						didModify = true
						return {
							...block,
							text: foldedText,
						}
					}
				}
				return block
			}

			if (block.type !== "tool_result") {
				return block
			}

			const toolResult = block as Anthropic.Messages.ToolResultBlockParam

			// Never prune errors
			if (toolResult.is_error) {
				return block
			}

			// Extract string content
			let textContent = ""
			let hasImages = false

			if (typeof toolResult.content === "string") {
				textContent = toolResult.content
			} else if (Array.isArray(toolResult.content)) {
				for (const part of toolResult.content) {
					if (part.type === "image") {
						hasImages = true
						break
					}
					if (part.type === "text") {
						textContent += part.text + "\n"
					}
				}
			}

			// If historical screenshot pruning is disabled, never prune results containing images
			if (hasImages && !pruneHistoricalScreenshots) {
				return block
			}

			// If historical screenshot pruning is enabled, fold heavy base64 image blocks in older turns
			if (hasImages && pruneHistoricalScreenshots) {
				didModify = true
				const toolMeta = toolUseMap.get(toolResult.tool_use_id)
				const toolName = toolMeta?.name || "browser"
				const placeholder = `[Historical ${toolName} screenshot from earlier turn folded to conserve context. Latest screenshot available in recent turns.]`

				if (Array.isArray(toolResult.content)) {
					const folded = toolResult.content.map((part) => {
						if (part.type === "image") {
							return {
								type: "text" as const,
								text: placeholder,
							}
						}
						return part
					})
					return {
						...toolResult,
						content: folded,
					}
				}

				return {
					...toolResult,
					content: placeholder,
				}
			}

			// attempt_completion tool results echo the assistant's own `result` argument verbatim
			// ("[TASK_COMPLETED] <result>"), so the same text is sent twice on every later turn.
			// Fold the echo to a pointer at the assistant message that already carries it — the
			// information is unchanged, the duplication is not. Only fold a true echo: a result
			// carrying user feedback or an error is a distinct message, not a duplicate.
			const completionMeta = toolUseMap.get(toolResult.tool_use_id)
			if (completionMeta?.name === "attempt_completion" && completionMeta.completionResult) {
				const expected = completionMeta.completionResult.trim()
				const trimmed = textContent.trim()
				const echoBody = trimmed.startsWith("[TASK_COMPLETED]")
					? trimmed.slice("[TASK_COMPLETED]".length).trim()
					: trimmed
				if (echoBody === expected) {
					didModify = true
					return {
						...toolResult,
						content:
							"[TASK_COMPLETED] (earlier completion result — the full text is in the assistant's attempt_completion argument above.)",
					}
				}
			}

			const isSuperseded = supersededToolUseIds.has(toolResult.tool_use_id)
			// In the normal fold zone use the regular threshold; in the hot-only zone (still inside
			// keepRecentTurns) only fold results above the much higher hot threshold.
			const foldThreshold = inNormalFold ? maxToolResultChars : maxHotToolResultChars
			// Inside keepRecentTurns (hot-only zone), do not retroactively fold moderate
			// superseded reads — mutating an earlier message right after an edit wipes out
			// the provider's KV prefix cache hit on the very next turn.
			const shouldFoldSuperseded = isSuperseded && (inNormalFold || textContent.length > maxHotToolResultChars)

			// Protect small, non-superseded read_file slices read recently or belonging to one
			// of the last few distinct files read so the model does not lose target lines and
			// hallucinate or re-read mid-task.
			const currentToolMeta = toolUseMap.get(toolResult.tool_use_id)
			const lineCount = textContent.split("\n").length
			const isProtectedSmallRead =
				!isSuperseded &&
				currentToolMeta?.name === "read_file" &&
				lineCount < smallReadMaxLines &&
				(index >= smallReadCutoffIndex ||
					(currentToolMeta.path !== undefined && recentReadPaths.has(currentToolMeta.path)))
			if (isProtectedSmallRead) {
				return block
			}

			// If not superseded (or deferred to preserve KV cache), leave results under threshold untouched
			if (!shouldFoldSuperseded && textContent.length <= foldThreshold) {
				return block
			}
			// Never fold a tiny superseded read: the digest saves nothing and the model
			// loses the only copy of a small file's contents.
			if (shouldFoldSuperseded && textContent.length < MIN_SUPERSEDED_FOLD_CHARS) {
				return block
			}

			didModify = true

			if (shouldFoldSuperseded) {
				const toolMeta = toolUseMap.get(toolResult.tool_use_id)
				const pathDisplay = toolMeta?.path ? ` for '${toolMeta.path}'` : ""
				// Return a compact DIGEST rather than a bare "superseded" notice.
				// A bare notice gives the model no content, so it re-reads the file and
				// pays twice. The digest keeps the shape of the file (line count, exports,
				// key line anchors) so the model can decide whether it truly needs a re-read.
				const digest = buildReadDigest(textContent)
				const foldedContent = `[File content${pathDisplay} read previously; superseded by a later edit or re-read. Digest below — re-read with offset/limit only if you need exact text.]\n${digest}`
				return {
					...toolResult,
					content: foldedContent,
				}
			}

			const originalCharCount = textContent.length
			const lines = textContent.split("\n")
			const originalLineCount = lines.length

			// Keep first 3 lines (e.g. file header or command snippet)
			const snippetHeader = lines.slice(0, 3).join("\n")
			const foldedHeader = `${snippetHeader}\n\n[... Historical Output folded (${originalLineCount} lines, ${originalCharCount} characters) to conserve context. Use the information already gathered in previous turns ...]`

			// For read_file results (and large shell-read execute_command outputs like
			// grep/sed/cat/awk/head/tail/nl), the 3-line header gives little orientation.
			// Append the digest (symbols + line anchors) so the model can jump directly to
			// a range instead of blindly re-reading.
			const toolMeta = toolUseMap.get(toolResult.tool_use_id)
			const isShellRead =
				toolMeta?.name === "execute_command" &&
				Boolean(toolMeta.command) &&
				isShellReadCommand(toolMeta.command!)
			if (toolMeta?.name === "read_file" || isShellRead) {
				const digest = buildReadDigest(textContent)
				return {
					...toolResult,
					content: `${foldedHeader}\n${digest}`,
				}
			}

			return {
				...toolResult,
				content: foldedHeader,
			}
		})

		if (!didModify) {
			return msg
		}

		return {
			...msg,
			content: newContent,
		}
	})

	return capRecentScreenshots(prunedMessages, pruneHistoricalScreenshots, maxRecentScreenshots)
}
