/**
 * Post-edit excerpt for tool results.
 *
 * A file-edit tool result that only says "applied" gives the model no evidence of
 * the new file state, so it verifies by re-reading the file (one extra round-trip
 * per edit, and on large files a full re-read). Including the edited region with
 * its NEW line numbers lets the model confirm the change landed without a read.
 */
import * as diff from "diff"

export interface EditedExcerpt {
	/** Numbered excerpt of the edited region, using the file's current line numbers. */
	text: string
	startLine: number
	endLine: number
	/** Total line count of the current file. */
	totalLines: number
}

/**
 * Files at or below this many lines are included in full in the edit result.
 * A whole small file is cheaper than the extra round-trip the model spends
 * re-reading it to write an accurate follow-up edit or test.
 */
export const SMALL_FILE_FULL_EXCERPT_LINES = 60

/**
 * A column-0 declaration line: the boundary of a top-level block.
 */
const BLOCK_START_RE = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|module\.exports)\b/

/**
 * Grows a changed-line range to the enclosing top-level block (the function or
 * class that contains the edit). The model needs the whole block to confirm the
 * edit is consistent — e.g. a changed SQL `conditions` array is only verifiable
 * when the `const sql = ...` template below it is visible too. Showing just
 * ±3 lines forces another read_file round-trip.
 */
function expandToEnclosingBlock(lines: string[], start: number, end: number): [number, number] {
	let blockStart = start
	for (let i = start - 1; i >= 1; i--) {
		const line = lines[i - 1]
		if (BLOCK_START_RE.test(line)) {
			blockStart = i
			break
		}
		// A column-0 statement that is not a declaration ends the search.
		if (line.trim() !== "" && !/^[\t }]/.test(line)) break
	}

	let blockEnd = end
	for (let i = end + 1; i <= lines.length; i++) {
		const line = lines[i - 1]
		if (/^\}/.test(line)) {
			blockEnd = i
			break
		}
		if (BLOCK_START_RE.test(line)) {
			blockEnd = i - 1
			break
		}
	}

	return [Math.min(blockStart, start), Math.max(blockEnd, end)]
}

function countLines(value: string): number {
	const trimmed = value.endsWith("\n") ? value.slice(0, -1) : value
	if (trimmed === "") return 0
	return trimmed.split("\n").length
}

function formatExcerpt(
	lines: string[],
	startLine: number,
	endLine: number,
	totalLines: number,
	path?: string,
): EditedExcerpt {
	const numbered = lines
		.slice(startLine - 1, endLine)
		.map((line, i) => `${startLine + i} | ${line}`)
		.join("\n")
	const header = `Edited region of ${path ? `'${path}' ` : ""}now reads (lines ${startLine}-${endLine} of ${totalLines}):`
	return { text: `${header}\n${numbered}`, startLine, endLine, totalLines }
}

/**
 * Builds a compact, line-numbered excerpt of the region changed between
 * `originalContent` and `newContent`.
 *
 * Returns `undefined` when there is nothing to show (no current content).
 */
export function buildEditedLinesExcerpt(
	originalContent: string | undefined,
	newContent: string | undefined,
	options?: { contextLines?: number; maxLines?: number; path?: string },
): EditedExcerpt | undefined {
	if (newContent === undefined) return undefined
	// Strip a single trailing newline so the file's line count matches editor line numbers
	// (a file ending in "\n" has no extra phantom last line).
	const normalizedNew = newContent.endsWith("\r\n")
		? newContent.slice(0, -2)
		: newContent.endsWith("\n")
			? newContent.slice(0, -1)
			: newContent
	const newLines = normalizedNew.split(/\r?\n/)
	if (newLines.length === 0) return undefined

	const context = Math.max(0, options?.contextLines ?? 3)
	const maxLines = Math.max(1, options?.maxLines ?? 40)

	// Small files: include the WHOLE file (numbered). It costs less than the extra turn the
	// model spends re-reading the file to write a test or a follow-up edit accurately, and the
	// edit result becomes the single source of truth for the file's current state.
	if (newLines.length <= SMALL_FILE_FULL_EXCERPT_LINES) {
		return formatExcerpt(newLines, 1, newLines.length, newLines.length, options?.path)
	}

	// New file (or no baseline to diff against): show the head of the file.
	if (originalContent === undefined || originalContent === "") {
		const end = Math.min(newLines.length, maxLines)
		return formatExcerpt(newLines, 1, end, newLines.length, options?.path)
	}

	const parts = diff.diffLines(originalContent, newContent)
	const ranges: Array<[number, number]> = []
	let cursor = 1
	for (const part of parts) {
		const count = countLines(part.value)
		if (part.added) {
			const start = cursor
			const end = Math.max(start, cursor + count - 1)
			ranges.push([Math.max(1, start - context), Math.min(newLines.length, end + context)])
			cursor += count
		} else if (part.removed) {
			// Removed lines do not advance the new-file cursor, but the seam is a change point.
			ranges.push([Math.max(1, cursor - context), Math.min(newLines.length, cursor + context)])
		} else {
			cursor += count
		}
	}

	if (ranges.length === 0) {
		// No textual change detected; show the head so the caller still has evidence.
		const end = Math.min(newLines.length, maxLines)
		return formatExcerpt(newLines, 1, end, newLines.length, options?.path)
	}

	// Merge overlapping/adjacent ranges so the excerpt is one contiguous block.
	ranges.sort((a, b) => a[0] - b[0])
	const merged: Array<[number, number]> = []
	for (const r of ranges) {
		const last = merged[merged.length - 1]
		if (last && r[0] <= last[1] + 1) {
			last[1] = Math.max(last[1], r[1])
		} else {
			merged.push([r[0], r[1]])
		}
	}

	// Grow each change window to its enclosing top-level block so the model can verify
	// the edit in context (e.g. the SQL template right after an edited conditions array)
	// instead of spending a turn on read_file. Only expand when the block fits the cap.
	const windows = merged.map(([s, e]) => {
		const [blockStart, blockEnd] = expandToEnclosingBlock(newLines, s, e)
		const [start, rawEnd] = blockEnd - blockStart + 1 <= maxLines ? [blockStart, blockEnd] : [s, e]
		return [start, Math.min(rawEnd, start + maxLines - 1, newLines.length)] as [number, number]
	})

	// Emit EVERY edited region. A multi-hunk apply_diff that reported only its first hunk
	// hid the second change, so the model re-read the file to see what else changed.
	const blocks: string[] = []
	let budget = maxLines * 2
	const [firstStart, firstEnd] = windows[0]
	blocks.push(formatExcerpt(newLines, firstStart, firstEnd, newLines.length, options?.path).text)
	budget -= firstEnd - firstStart + 1
	for (let i = 1; i < windows.length && budget > 0; i++) {
		const [s, e] = windows[i]
		const capped = Math.min(e, s + budget - 1)
		const body = newLines
			.slice(s - 1, capped)
			.map((line, idx) => `${s + idx} | ${line}`)
			.join("\n")
		blocks.push(`Also edited — lines ${s}-${capped} of ${newLines.length}:\n${body}`)
		budget -= capped - s + 1
	}

	return { text: blocks.join("\n\n"), startLine: firstStart, endLine: firstEnd, totalLines: newLines.length }
}

const BRACE_CHECK_EXT_RE = /\.(?:[cm]?[jt]sx?|go|rs|java|c|cc|cpp|h|hpp|cs)$/i

/**
 * Fast, zero-dependency syntax sanity check executed after every file edit.
 * - JSON files: validates with JSON.parse.
 * - Brace-delimited source files: checks balanced (), [], {} while skipping
 *   line comments, block comments, single/double-quoted strings, and backticks.
 * Returns a concise error string if broken, or `undefined` when valid/unsupported.
 */
export function checkEditedSyntax(content: string | undefined, filePath?: string): string | undefined {
	if (content === undefined || !filePath) return undefined
	const lower = filePath.toLowerCase()

	if (lower.endsWith(".json")) {
		try {
			JSON.parse(content)
			return undefined
		} catch (err) {
			return err instanceof Error ? err.message : "Invalid JSON"
		}
	}

	if (!BRACE_CHECK_EXT_RE.test(lower)) return undefined

	const stack: Array<{ ch: string; line: number }> = []
	const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" }
	let line = 1
	let i = 0
	const len = content.length
	let inSingle = false
	let inDouble = false
	let inBacktick = false
	let inLineComment = false
	let inBlockComment = false

	while (i < len) {
		const ch = content[i]
		const next = i + 1 < len ? content[i + 1] : ""

		if (ch === "\n") {
			line++
			inLineComment = false
			i++
			continue
		}

		if (inLineComment) {
			i++
			continue
		}
		if (inBlockComment) {
			if (ch === "*" && next === "/") {
				inBlockComment = false
				i += 2
				continue
			}
			i++
			continue
		}
		if (inSingle) {
			if (ch === "\\") {
				i += 2
				continue
			}
			if (ch === "'") inSingle = false
			i++
			continue
		}
		if (inDouble) {
			if (ch === "\\") {
				i += 2
				continue
			}
			if (ch === '"') inDouble = false
			i++
			continue
		}
		if (inBacktick) {
			if (ch === "\\") {
				i += 2
				continue
			}
			if (ch === "`") inBacktick = false
			i++
			continue
		}

		if (ch === "/" && next === "/") {
			inLineComment = true
			i += 2
			continue
		}
		if (ch === "/" && next === "*") {
			inBlockComment = true
			i += 2
			continue
		}
		// Skip JS/TS regex literals (e.g. /[^\]]/) so character classes do not trigger false unmatched brackets.
		if (ch === "/") {
			let j = i - 1
			while (
				j >= 0 &&
				(content[j] === " " || content[j] === "\t" || content[j] === "\n" || content[j] === "\r")
			) {
				j--
			}
			const prev = j >= 0 ? content[j] : ""
			const canStartRegex =
				prev === "" ||
				"([,{;:!=?&|^~+-*%<>".includes(prev) ||
				(prev >= "a" &&
					prev <= "z" &&
					/\b(?:return|throw|case|in|of|typeof|instanceof|void|delete|new|else|await|yield)$/.test(
						content.slice(Math.max(0, j - 12), j + 1),
					))
			if (canStartRegex) {
				let k = i + 1
				let inCharClass = false
				let closed = false
				while (k < len && content[k] !== "\n") {
					if (content[k] === "\\") {
						k += 2
						continue
					}
					if (content[k] === "[") inCharClass = true
					else if (content[k] === "]") inCharClass = false
					else if (content[k] === "/" && !inCharClass) {
						closed = true
						break
					}
					k++
				}
				if (closed) {
					i = k + 1
					continue
				}
			}
		}
		if (ch === "'") {
			inSingle = true
			i++
			continue
		}
		if (ch === '"') {
			inDouble = true
			i++
			continue
		}
		if (ch === "`") {
			inBacktick = true
			i++
			continue
		}

		if (ch === "(" || ch === "[" || ch === "{") {
			stack.push({ ch, line })
		} else if (ch === ")" || ch === "]" || ch === "}") {
			const top = stack.pop()
			if (!top || top.ch !== pairs[ch]) {
				return (
					`Unmatched '${ch}' at line ${line}` +
					(top ? ` (expected closing for '${top.ch}' opened at line ${top.line})` : "")
				)
			}
		}
		i++
	}

	if (stack.length > 0) {
		const unclosed = stack[stack.length - 1]
		return `Unclosed '${unclosed.ch}' opened at line ${unclosed.line}`
	}
	return undefined
}

/** One-line summary + excerpt, ready to append to a tool result. */
export function formatEditedLinesExcerpt(
	originalContent: string | undefined,
	newContent: string | undefined,
	options?: { contextLines?: number; maxLines?: number; path?: string },
): string {
	const excerpt = buildEditedLinesExcerpt(originalContent, newContent, options)
	if (!excerpt) return ""
	const syntaxError = checkEditedSyntax(newContent, options?.path)
	// Only surface a syntax warning when this edit introduced it (never blame the model
	// for a pre-existing pattern like complex regex/JSX outside the edited hunk).
	const prevError = originalContent !== undefined ? checkEditedSyntax(originalContent, options?.path) : undefined
	if (syntaxError && syntaxError !== prevError) {
		return `${excerpt.text}\n\n[SYNTAX ERROR in ${options?.path ?? "file"}: ${syntaxError} — fix this immediately before running builds/tests or completing the task.]`
	}
	return `${excerpt.text}\n\n[Applied cleanly — proceed directly to the next edit, test, or final answer without re-reading or re-analyzing these lines.]`
}
