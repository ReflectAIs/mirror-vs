import * as fs from "fs"
import * as path from "path"

import { TerminalOutputPreviewSize, TERMINAL_PREVIEW_BYTES, PersistedCommandOutput } from "@mirror-vs/types"

/**
 * Default per-line cap for the model-facing preview.
 *
 * A single 20 KB minified/obfuscated line costs ~5k tokens and tells the model
 * almost nothing. Capping each line keeps the preview readable while the full,
 * unmodified output stays available in the artifact for `read_command_output`.
 */
export const DEFAULT_PREVIEW_LINE_CAP = 300

/** Lines longer than this are flagged as suspicious (common malware/obfuscation shape). */
export const SUSPICIOUS_LINE_LENGTH = 2000

export interface LineCapOptions {
	/** Maximum characters per line in the preview. */
	maxLineChars?: number
	/** Flag lines longer than this as high-entropy/suspicious. */
	suspiciousLineLength?: number
}

/**
 * Cap each line of a preview string, appending a truncation marker that names the
 * line number and original length. Also flags suspiciously long lines.
 */
export function capPreviewLines(text: string, options: LineCapOptions = {}): string {
	const maxLineChars = options.maxLineChars ?? DEFAULT_PREVIEW_LINE_CAP
	const suspiciousLineLength = options.suspiciousLineLength ?? SUSPICIOUS_LINE_LENGTH

	const lines = text.split("\n")
	let changed = false

	const capped = lines.map((line, idx) => {
		if (line.length <= maxLineChars) return line
		changed = true
		// The cap applies to every long line regardless of content. The marker
		// states only the measured fact (length), not a guess about the content.
		const veryLong = line.length > suspiciousLineLength
		const marker = veryLong
			? ` [line ${idx + 1}: ${line.length.toLocaleString()} chars truncated, very long line]`
			: ` [line ${idx + 1}: ${line.length.toLocaleString()} chars truncated]`
		return line.slice(0, maxLineChars) + marker
	})

	return changed ? capped.join("\n") : text
}

/**
 * Configuration options for creating an OutputInterceptor instance.
 */
export interface OutputInterceptorOptions {
	/** Unique identifier for this command execution (typically a timestamp) */
	executionId: string
	/** ID of the task that initiated this command */
	taskId: string
	/** The command string being executed */
	command: string
	/** Directory path where command output artifacts will be stored */
	storageDir: string
	/** Size category for the preview buffer (small/medium/large) */
	previewSize: TerminalOutputPreviewSize
	/**
	 * When true, writes all output directly to disk log file regardless of preview threshold,
	 * ensuring logs are always available for LLM inspection.
	 */
	alwaysPersistLog?: boolean
	/** Maximum characters per line in the model-facing preview (default 300). */
	maxPreviewLineChars?: number
	/** Lines longer than this are flagged as high-entropy/suspicious (default 2000). */
	suspiciousLineLength?: number
}

/**
 * OutputInterceptor buffers terminal command output and spills to disk when threshold exceeded.
 *
 * This implements a "persisted output" pattern where large command outputs are saved to disk
 * files, with only a preview shown to the LLM. The LLM can then use the `read_command_output`
 * tool to retrieve full contents or search through the output.
 *
 * The interceptor uses a **head/tail buffer** strategy (inspired by Codex):
 * - 50% of the preview budget is allocated to the "head" (beginning of output)
 * - 50% of the preview budget is allocated to the "tail" (end of output)
 * - Middle content is dropped when output exceeds the preview threshold
 *
 * This approach ensures the LLM sees both:
 * - The beginning (command startup, environment info, early errors)
 * - The end (final results, exit codes, error summaries)
 *
 * @example
 * ```typescript
 * const interceptor = new OutputInterceptor({
 *   executionId: Date.now().toString(),
 *   taskId: 'task-123',
 *   command: 'npm test',
 *   storageDir: '/path/to/task/command-output',
 *   previewSize: 'medium',
 * });
 *
 * // Write output chunks as they arrive
 * interceptor.write('Running tests...\n');
 * interceptor.write('Test 1 passed\n');
 *
 * // Finalize and get the result
 * const result = interceptor.finalize();
 * // result.preview contains head + [omitted] + tail for display
 * // result.artifactPath contains path to full output if truncated
 * ```
 */
export class OutputInterceptor {
	/** Buffer for the head (beginning) of output */
	private headBuffer: string = ""
	/** Buffer for the tail (end) of output - rolling buffer that drops front when full */
	private tailBuffer: string = ""
	/** Number of bytes currently in the head buffer */
	private headBytes: number = 0
	/** Number of bytes currently in the tail buffer */
	private tailBytes: number = 0
	/** Number of bytes omitted from the middle */
	private omittedBytes: number = 0

	/**
	 * Pending chunks accumulated before spilling to disk.
	 * These contain ALL content (lossless) until we decide to spill.
	 * Once spilled, this array is cleared and subsequent writes go directly to disk.
	 */
	private pendingChunks: string[] = []

	private writeStream: fs.WriteStream | null = null
	private artifactPath: string
	private totalBytes: number = 0
	private spilledToDisk: boolean = false
	private readonly previewBytes: number
	/** Budget for the head buffer (50% of total preview) */
	private readonly headBudget: number
	/** Budget for the tail buffer (50% of total preview) */
	private readonly tailBudget: number

	/** Lightweight ring of unique diagnostic/error lines seen past the head buffer */
	private lineRemainder: string = ""
	private diagnosticHighlights: string[] = []
	private diagnosticHighlightsBytes: number = 0
	private seenHighlights: Set<string> = new Set()
	/** Coarse counts across the full output for the compact summary. */
	private errorCount: number = 0
	private warningCount: number = 0
	private static readonly MAX_DIAGNOSTIC_HIGHLIGHTS = 15
	private static readonly MAX_DIAGNOSTIC_BYTES = 2048
	private static readonly DIAGNOSTIC_LINE_REGEX =
		/(?:\b(?:error|failed|failure|exception|fatal|panic|traceback|assertionerror|typeerror|syntaxerror|referenceerror|err!|enoent|econnrefused|eacces|ts\d{4,5}|fail)\b|^\s*(?:×|✗|✖)\s+)/i
	private static readonly ZERO_COUNT_REGEX = /\b0\s+(?:errors?|failed|failures?|warnings?)\b/i

	/**
	 * Creates a new OutputInterceptor instance.
	 *
	 * @param options - Configuration options for the interceptor
	 */
	constructor(private readonly options: OutputInterceptorOptions) {
		this.previewBytes = TERMINAL_PREVIEW_BYTES[options.previewSize]
		this.headBudget = Math.floor(this.previewBytes / 2)
		this.tailBudget = this.previewBytes - this.headBudget
		this.artifactPath = path.join(options.storageDir, `cmd-${options.executionId}.txt`)
	}

	/**
	 * Write a chunk of output to the interceptor.
	 *
	 * Output is first added to the head buffer until it's full (50% of preview budget).
	 * Subsequent output goes to a rolling tail buffer that keeps the most recent content.
	 *
	 * If the total output exceeds the preview threshold, the interceptor spills to disk
	 * for full output storage while maintaining head/tail buffers for the preview.
	 *
	 * @param chunk - The output string to write
	 *
	 * @example
	 * ```typescript
	 * interceptor.write('Building project...\n');
	 * interceptor.write('Compiling 42 files\n');
	 * ```
	 */
	write(chunk: string): void {
		const chunkBytes = Buffer.byteLength(chunk, "utf8")
		this.totalBytes += chunkBytes

		// Coarse error/warning counts for the compact summary (approximate per chunk).
		this.errorCount += (
			chunk.match(
				/(?:^|\s)(?:error:|error\[|fatal:|panic:|traceback\b|uncaught\b|unhandled\b|ERR!|FAIL\b|(?:[A-Za-z]*Error|Exception):)/gim,
			) ?? []
		).length
		this.warningCount += (chunk.match(/\bwarn(?:ing)?\b/gi) ?? []).length

		// Always update the head/tail preview buffers
		this.addToPreviewBuffers(chunk)

		// Capture key diagnostic lines once past head buffer so omitted middle errors stay visible
		if (this.headBytes >= this.headBudget) {
			this.scanDiagnosticLines(chunk)
		}

		// When alwaysPersistLog is enabled, immediately start persisting all chunks to disk
		if (this.options.alwaysPersistLog && !this.spilledToDisk) {
			this.pendingChunks.push(chunk)
			this.spillToDisk()
			return
		}

		// Handle disk spilling for full output preservation
		if (!this.spilledToDisk) {
			// Accumulate ALL chunks for lossless disk storage
			this.pendingChunks.push(chunk)

			if (this.totalBytes > this.previewBytes) {
				this.spillToDisk()
			}
		} else {
			// Already spilling - write directly to disk
			this.writeStream?.write(chunk)
		}
	}

	/**
	 * Add a chunk to the head/tail preview buffers using 50/50 split strategy.
	 *
	 * Fill head first until budget exhausted, then maintain a rolling tail buffer.
	 *
	 * @private
	 */
	private addToPreviewBuffers(chunk: string): void {
		let remaining = chunk
		let remainingBytes = Buffer.byteLength(chunk, "utf8")

		// First, fill the head buffer if there's mirrorm
		if (this.headBytes < this.headBudget) {
			const headMirrorm = this.headBudget - this.headBytes
			if (remainingBytes <= headMirrorm) {
				// Entire chunk fits in head
				this.headBuffer += remaining
				this.headBytes += remainingBytes
				return
			}
			// Split: part goes to head, rest goes to tail
			const headPortion = this.sliceByBytes(remaining, headMirrorm)
			this.headBuffer += headPortion
			this.headBytes += headMirrorm
			remaining = remaining.slice(headPortion.length)
			remainingBytes = Buffer.byteLength(remaining, "utf8")
		}

		// Add remainder to tail buffer
		this.addToTailBuffer(remaining, remainingBytes)
	}

	/**
	 * Add content to the rolling tail buffer, dropping old content as needed.
	 *
	 * @private
	 */
	private addToTailBuffer(chunk: string, chunkBytes: number): void {
		if (this.tailBudget === 0) {
			this.omittedBytes += chunkBytes
			return
		}

		// If this single chunk is larger than the tail budget, keep only the last tailBudget bytes
		if (chunkBytes >= this.tailBudget) {
			const dropped = this.tailBytes + (chunkBytes - this.tailBudget)
			this.omittedBytes += dropped
			this.tailBuffer = this.sliceByBytesFromEnd(chunk, this.tailBudget)
			this.tailBytes = this.tailBudget
			return
		}

		// Append to tail
		this.tailBuffer += chunk
		this.tailBytes += chunkBytes

		// Trim from front if over budget
		this.trimTailToFit()
	}

	/**
	 * Trim the tail buffer from the front to fit within the tail budget.
	 *
	 * @private
	 */
	private trimTailToFit(): void {
		while (this.tailBytes > this.tailBudget && this.tailBuffer.length > 0) {
			const excess = this.tailBytes - this.tailBudget
			// Remove characters from the front until we're under budget
			// We need to be careful with multi-byte characters
			let removed = 0
			let removeChars = 0
			while (removed < excess && removeChars < this.tailBuffer.length) {
				const charBytes = Buffer.byteLength(this.tailBuffer[removeChars], "utf8")
				removed += charBytes
				removeChars++
			}
			this.omittedBytes += removed
			this.tailBytes -= removed
			this.tailBuffer = this.tailBuffer.slice(removeChars)
		}
	}

	/**
	 * Slice a string to get approximately the first N bytes (UTF-8).
	 *
	 * @private
	 */
	private sliceByBytes(str: string, maxBytes: number): string {
		let bytes = 0
		let i = 0
		while (i < str.length && bytes < maxBytes) {
			const charBytes = Buffer.byteLength(str[i], "utf8")
			if (bytes + charBytes > maxBytes) {
				break
			}
			bytes += charBytes
			i++
		}
		return str.slice(0, i)
	}

	/**
	 * Slice a string to get approximately the last N bytes (UTF-8).
	 *
	 * @private
	 */
	private sliceByBytesFromEnd(str: string, maxBytes: number): string {
		let bytes = 0
		let i = str.length - 1
		while (i >= 0 && bytes < maxBytes) {
			const charBytes = Buffer.byteLength(str[i], "utf8")
			if (bytes + charBytes > maxBytes) {
				break
			}
			bytes += charBytes
			i--
		}
		return str.slice(i + 1)
	}

	/**
	 * Spill buffered content to disk and switch to streaming mode.
	 *
	 * This is called automatically when the buffer exceeds the preview threshold.
	 * Creates the storage directory if it doesn't exist, writes the current buffer
	 * to the artifact file, and prepares for streaming subsequent output.
	 *
	 * @private
	 */
	private spillToDisk(): void {
		// Ensure directory exists
		const dir = path.dirname(this.artifactPath)
		if (!fs.existsSync(dir)) {
			fs.mkdirSync(dir, { recursive: true })
		}

		this.writeStream = fs.createWriteStream(this.artifactPath)

		// Write ALL pending chunks to disk for lossless storage.
		// This ensures no content is lost, even if the preview buffers have dropped middle content.
		for (const chunk of this.pendingChunks) {
			this.writeStream.write(chunk)
		}

		// Clear pending chunks to free memory - subsequent writes go directly to disk
		this.pendingChunks = []

		this.spilledToDisk = true
	}

	/**
	 * Finalize the interceptor and return the persisted output result.
	 *
	 * Closes any open file streams and waits for them to fully flush before returning.
	 * This ensures the artifact file is completely written and ready for reading.
	 *
	 * Returns a summary object containing:
	 * - A preview of the output (head + [omitted indicator] + tail)
	 * - The total byte count of all output
	 * - The path to the full output file (if truncated)
	 * - A flag indicating whether the output was truncated
	 *
	 * @returns The persisted command output summary
	 *
	 * @example
	 * ```typescript
	 * const result = await interceptor.finalize();
	 * console.log(`Preview: ${result.preview}`);
	 * console.log(`Total bytes: ${result.totalBytes}`);
	 * if (result.truncated) {
	 *   console.log(`Full output at: ${result.artifactPath}`);
	 * }
	 * ```
	 */
	async finalize(): Promise<PersistedCommandOutput> {
		if (this.options.alwaysPersistLog && !this.spilledToDisk) {
			this.spillToDisk()
		}

		// Close write stream if open and wait for it to fully flush.
		// This ensures the artifact is completely written before we advertise the artifact_id.
		if (this.writeStream) {
			await new Promise<void>((resolve, reject) => {
				this.writeStream!.end(() => resolve())
				this.writeStream!.on("error", reject)
			})
			this.writeStream = null
		} else if (this.options.alwaysPersistLog) {
			// Even if 0 bytes were written, ensure empty file exists
			const dir = path.dirname(this.artifactPath)
			if (!fs.existsSync(dir)) {
				fs.mkdirSync(dir, { recursive: true })
			}
			if (!fs.existsSync(this.artifactPath)) {
				fs.writeFileSync(this.artifactPath, "", "utf8")
			}
		}

		// Flush any trailing partial diagnostic line
		if (this.lineRemainder.trim()) {
			this.maybeRecordDiagnosticLine(this.lineRemainder)
			this.lineRemainder = ""
		}

		// Prepare preview: head + [omission indicator + middle diagnostics] + tail
		let preview: string
		if (this.omittedBytes > 0) {
			const uniqueHighlights = this.diagnosticHighlights.filter(
				(line) => !this.headBuffer.includes(line) && !this.tailBuffer.includes(line),
			)
			const omissionIndicator =
				uniqueHighlights.length > 0
					? `\n[...${this.omittedBytes} bytes omitted — key diagnostic lines from omitted middle:]\n${uniqueHighlights.join("\n")}\n[...end omitted middle highlights (${this.omittedBytes} bytes omitted)...]\n`
					: `\n[...${this.omittedBytes} bytes omitted...]\n`
			preview = this.headBuffer + omissionIndicator + this.tailBuffer
		} else {
			// No truncation, just combine head and tail (or head alone if tail is empty)
			preview = this.headBuffer + this.tailBuffer
		}

		const isTruncated = this.options.alwaysPersistLog
			? this.omittedBytes > 0 || this.totalBytes > this.previewBytes
			: this.spilledToDisk

		// Cap individual lines for the model-facing preview only. The artifact on
		// disk keeps the full, unmodified output.
		preview = capPreviewLines(preview, {
			maxLineChars: this.options.maxPreviewLineChars,
			suspiciousLineLength: this.options.suspiciousLineLength,
		})

		return {
			preview,
			totalBytes: this.totalBytes,
			artifactPath: this.spilledToDisk || this.options.alwaysPersistLog ? this.artifactPath : null,
			truncated: isTruncated,
		}
	}

	/**
	 * Get the current buffer content for UI display.
	 *
	 * Returns the combined head + tail content for real-time UI updates.
	 * Note: Does not include the omission indicator to avoid flickering during streaming.
	 *
	 * @returns The current buffer content as a string
	 */
	getBufferForUI(): string {
		// For UI, return combined head + tail without omission indicator
		// This provides a smoother streaming experience
		return this.headBuffer + this.tailBuffer
	}

	/**
	 * Get the artifact file path for this command execution.
	 *
	 * Returns the path where the full output would be/is stored on disk.
	 * The file may not exist if output hasn't exceeded the preview threshold and alwaysPersistLog is false.
	 *
	 * @returns The absolute path to the artifact file
	 */
	getArtifactPath(): string {
		return this.artifactPath
	}

	/**
	 * Get the artifact ID (e.g. cmd-1234567.txt) for this execution.
	 */
	getArtifactId(): string {
		return path.basename(this.artifactPath)
	}

	/**
	 * Compact structured summary of the full output for the model: error/warning
	 * counts plus the key diagnostic lines captured from the omitted middle.
	 */
	getSummary(): { errorCount: number; warningCount: number; highlights: string[] } {
		return {
			errorCount: this.errorCount,
			warningCount: this.warningCount,
			highlights: [...this.diagnosticHighlights],
		}
	}

	/**
	 * Get total byte count written to the interceptor so far.
	 */
	getTotalBytes(): number {
		return this.totalBytes
	}

	/**
	 * Check if the output has been spilled to disk.
	 *
	 * @returns `true` if output exceeded threshold and was written to disk
	 */
	hasSpilledToDisk(): boolean {
		return this.spilledToDisk
	}

	/**
	 * Remove all command output artifact files from a directory.
	 *
	 * Deletes all files matching the pattern `cmd-*.txt` in the specified directory.
	 * This is typically called when a task is cleaned up or reset.
	 *
	 * @param storageDir - The directory containing artifact files to clean
	 *
	 * @example
	 * ```typescript
	 * await OutputInterceptor.cleanup('/path/to/task/command-output');
	 * ```
	 */
	static async cleanup(storageDir: string): Promise<void> {
		try {
			const files = await fs.promises.readdir(storageDir)
			for (const file of files) {
				if (file.startsWith("cmd-")) {
					await fs.promises.unlink(path.join(storageDir, file)).catch(() => {})
				}
			}
		} catch {
			// Directory doesn't exist, nothing to clean
		}
	}

	/**
	 * Remove artifact files that are NOT in the provided set of execution IDs.
	 *
	 * This is used for selective cleanup, preserving artifacts that are still
	 * referenced in the conversation history while removing orphaned files.
	 *
	 * @param storageDir - The directory containing artifact files
	 * @param executionIds - Set of execution IDs to preserve (files NOT in this set are deleted)
	 *
	 * @example
	 * ```typescript
	 * // Keep only artifacts for executions 123 and 456
	 * const keepIds = new Set(['123', '456']);
	 * await OutputInterceptor.cleanupByIds('/path/to/command-output', keepIds);
	 * ```
	 */
	static async cleanupByIds(storageDir: string, executionIds: Set<string>): Promise<void> {
		try {
			const files = await fs.promises.readdir(storageDir)
			for (const file of files) {
				const match = file.match(/^cmd-(\d+)\.txt$/)
				if (match && !executionIds.has(match[1])) {
					await fs.promises.unlink(path.join(storageDir, file)).catch(() => {})
				}
			}
		} catch {
			// Directory doesn't exist, nothing to clean
		}
	}

	/**
	 * Scan incoming output chunks for diagnostic/error lines so key failures in an
	 * omitted middle section can still be surfaced in the preview without extra tool calls.
	 */
	private scanDiagnosticLines(chunk: string): void {
		if (
			this.diagnosticHighlights.length >= OutputInterceptor.MAX_DIAGNOSTIC_HIGHLIGHTS ||
			this.diagnosticHighlightsBytes >= OutputInterceptor.MAX_DIAGNOSTIC_BYTES
		) {
			return
		}
		const combined = this.lineRemainder + chunk
		const lines = combined.split(/\r?\n/)
		this.lineRemainder = lines.pop() ?? ""
		for (const line of lines) {
			this.maybeRecordDiagnosticLine(line)
			if (
				this.diagnosticHighlights.length >= OutputInterceptor.MAX_DIAGNOSTIC_HIGHLIGHTS ||
				this.diagnosticHighlightsBytes >= OutputInterceptor.MAX_DIAGNOSTIC_BYTES
			) {
				break
			}
		}
	}

	private maybeRecordDiagnosticLine(rawLine: string): void {
		// Strip ANSI CSI sequences for clean matching & compact preview display
		// eslint-disable-next-line no-control-regex
		const clean = rawLine.replace(/\x1B\[[0-9;?]*[A-Za-z]/g, "").trim()
		if (clean.length < 4 || clean.length > 500) {
			return
		}
		if (!OutputInterceptor.DIAGNOSTIC_LINE_REGEX.test(clean) || OutputInterceptor.ZERO_COUNT_REGEX.test(clean)) {
			return
		}
		const normalized = clean.length > 200 ? `${clean.slice(0, 197)}...` : clean
		if (this.seenHighlights.has(normalized)) {
			return
		}
		const lineBytes = Buffer.byteLength(normalized, "utf8") + 1
		if (this.diagnosticHighlightsBytes + lineBytes > OutputInterceptor.MAX_DIAGNOSTIC_BYTES) {
			return
		}
		this.seenHighlights.add(normalized)
		this.diagnosticHighlights.push(normalized)
		this.diagnosticHighlightsBytes += lineBytes
	}
}
