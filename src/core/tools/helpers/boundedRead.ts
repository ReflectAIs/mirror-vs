/**
 * Bounded default read for large files.
 *
 * An unbounded `read_file` on a large file dumps thousands of lines into context
 * (one 2000-line read is ~15k tokens, re-sent on every later turn until folded).
 * The tool description already asks the model to use `skeleton` first on large
 * files, but that is a prompt hint the model ignores. Instead, when the caller
 * gives no range on a large file, return a bounded preview plus the file's
 * declaration anchors so the model can request the exact ranges it needs.
 */
import { buildReadDigest } from "../../task/pruneHistoricalToolResults"

/** Files longer than this get the bounded default preview when no range is requested. */
export const LARGE_FILE_THRESHOLD_LINES = 600

/** Lines returned by the bounded default preview. */
export const DEFAULT_LARGE_FILE_PREVIEW_LINES = 250

export interface BoundedReadResult {
	/** True when the preview was applied instead of a full read. */
	bounded: boolean
	/** Line-numbered preview of the head of the file. */
	content: string
	/** Total lines in the file. */
	totalLines: number
	/** Last line included in the preview. */
	endLine: number
}

/**
 * Returns a bounded preview for an unbounded read of a large file, or `undefined`
 * when the caller should get the normal slice (small file, or an explicit range).
 */
export function buildBoundedLargeFilePreview(
	content: string,
	options?: { previewLines?: number; thresholdLines?: number; path?: string },
): BoundedReadResult | undefined {
	const threshold = options?.thresholdLines ?? LARGE_FILE_THRESHOLD_LINES
	const previewLines = options?.previewLines ?? DEFAULT_LARGE_FILE_PREVIEW_LINES
	const lines = content.split(/\r?\n/)
	const totalLines = lines.length
	if (totalLines <= threshold) return undefined

	const endLine = Math.min(previewLines, totalLines)
	const numbered = lines
		.slice(0, endLine)
		.map((line, i) => `${i + 1} | ${line}`)
		.join("\n")

	const digest = buildReadDigest(content, undefined, { shownThroughLine: endLine })
	const header = [
		`IMPORTANT: '${options?.path ?? "file"}' has ${totalLines} lines, so the default read returned a bounded preview.`,
		`Showing lines 1-${endLine} of ${totalLines}.`,
		`To read more: call read_file with path: "${options?.path ?? ""}", offset: ${endLine + 1} and a limit (or use mode: "skeleton" for the full outline).`,
		`Call read_file with offset/limit for the exact function you need — do not re-read the whole file.`,
	].join("\n")

	return {
		bounded: true,
		content: `${header}\n\n${numbered}\n\n${digest}`,
		totalLines,
		endLine,
	}
}
