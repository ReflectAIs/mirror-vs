/**
 * Unified per-task read budget shared by `read_file` and shell-based reads
 * (`sed -n`, `awk`, `grep`, `rg`, `cat`, `head`, `tail`, `nl`, `wc`).
 *
 * Strictly dynamic and extension-agnostic: tracks read counts per path across
 * the task so shell reads cannot bypass the nudge that discourages redundant
 * re-reading and repeated investigation loops.
 */

import { DEFAULT_HOT_RESULT_TURNS, DEFAULT_MAX_HOT_TOOL_RESULT_CHARS } from "../../task/pruneHistoricalToolResults"

export const READ_BUDGET_NUDGE_AT = 3

export interface ReadRangeEntry {
	start: number
	end: number
	turn: number
	/** Character length of the returned tool result; hot reads (>8k) fold earlier in pruneHistoricalToolResults. */
	charCount?: number
	/** Set after the first one-shot short-circuit reminder so a follow-up request serves the slice. */
	reminded?: boolean
}

export interface ReadBudgetTaskState {
	readCounts?: Map<string, number>
	inContextRanges?: Map<string, ReadRangeEntry[]>
	readRanges?: Map<string, Array<[number, number]>>
}

/**
 * Evicts read-budget range entries for any file whose `read_file` tool result
 * was folded out of the API prompt, so the read budget never tells the model
 * that folded lines are "already in context".
 */
export function syncFoldedReadRanges(task: ReadBudgetTaskState, foldedFilePaths: Iterable<string>): void {
	const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "")
	for (const filePath of foldedFilePaths) {
		if (!filePath) continue
		const target = norm(filePath)
		const matches = (key: string) => key === filePath || norm(key) === target
		if (task.inContextRanges) {
			for (const key of [...task.inContextRanges.keys()]) {
				if (matches(key)) task.inContextRanges.delete(key)
			}
		}
		if (task.readRanges) {
			for (const key of [...task.readRanges.keys()]) {
				if (matches(key)) task.readRanges.delete(key)
			}
		}
	}
}

const DEFAULT_IN_CONTEXT_WINDOW_TURNS = 12

/**
 * Records a returned line range for `filePath` so later overlapping reads can be
 * short-circuited when the lines are still fresh in context and unedited.
 */
export function recordReadRange(
	task: ReadBudgetTaskState,
	filePath: string,
	start: number,
	end: number,
	turn: number,
	charCount?: number,
): void {
	if (!filePath || start < 1 || end < start) return
	const map = task.inContextRanges ?? new Map<string, ReadRangeEntry[]>()
	task.inContextRanges = map
	const list = map.get(filePath) ?? []
	list.push({ start, end, turn, ...(charCount !== undefined ? { charCount } : {}) })
	// Keep list bounded per file
	if (list.length > 24) list.splice(0, list.length - 24)
	map.set(filePath, list)
}

/**
 * Returns the covering entry when `[start, end]` of `filePath` is already fully
 * present in context (within `windowTurns`, or the tighter hot-fold window for
 * large results that `pruneHistoricalToolResults` folds early) with no intervening edit.
 */
export function findCoveringReadRange(
	task: ReadBudgetTaskState,
	filePath: string,
	start: number,
	end: number,
	currentTurn: number,
	windowTurns: number = DEFAULT_IN_CONTEXT_WINDOW_TURNS,
): ReadRangeEntry | undefined {
	const list = task.inContextRanges?.get(filePath)
	if (!list || list.length === 0) return undefined
	for (let i = list.length - 1; i >= 0; i--) {
		const entry = list[i]
		const isHot = entry.charCount !== undefined && entry.charCount > DEFAULT_MAX_HOT_TOOL_RESULT_CHARS
		const effectiveWindow = isHot ? Math.min(windowTurns, DEFAULT_HOT_RESULT_TURNS * 2 - 1) : windowTurns
		if (currentTurn - entry.turn > effectiveWindow) continue
		if (entry.start <= start && entry.end >= end) {
			return entry
		}
	}
	return undefined
}

/**
 * One-shot short-circuit check for overlapping re-reads:
 * - First request covering an already-in-context, unedited range returns the
 *   covering entry and marks it `reminded = true` so the caller can return a
 *   compact "[Already in context]" reminder.
 * - A second explicit request against the same covering entry returns
 *   `undefined` so the slice is served immediately, preventing multi-turn
 *   range-shifting loops when the model genuinely needs to re-inspect a block.
 */
export function shouldShortCircuitReadRange(
	task: ReadBudgetTaskState,
	filePath: string,
	start: number,
	end: number,
	currentTurn: number,
	windowTurns: number = DEFAULT_IN_CONTEXT_WINDOW_TURNS,
): ReadRangeEntry | undefined {
	const covering = findCoveringReadRange(task, filePath, start, end, currentTurn, windowTurns)
	if (!covering || covering.reminded) {
		return undefined
	}
	covering.reminded = true
	return covering
}

/**
 * Invalidates cached read ranges and read-budget counts for `filePath` that overlap
 * `[editStart, editEnd]` (or the entire path when no range is provided).
 * Matches normalized POSIX paths so `./src/a.ts` and `src/a.ts` always invalidate together.
 */
export function invalidateReadRanges(
	task: ReadBudgetTaskState,
	filePath: string,
	editStart?: number,
	editEnd?: number,
): void {
	const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "")
	const target = norm(filePath)
	const matchesPath = (key: string) => key === filePath || norm(key) === target

	if (task.readCounts) {
		for (const key of [...task.readCounts.keys()]) {
			if (matchesPath(key)) {
				task.readCounts.delete(key)
			}
		}
	}

	if (task.readRanges) {
		for (const key of [...task.readRanges.keys()]) {
			if (!matchesPath(key)) continue
			if (editStart === undefined || editEnd === undefined) {
				task.readRanges.delete(key)
				continue
			}
			const filtered = (task.readRanges.get(key) ?? []).filter(([a, b]) => b < editStart || a > editEnd)
			if (filtered.length === 0) {
				task.readRanges.delete(key)
			} else {
				task.readRanges.set(key, filtered)
			}
		}
	}

	const map = task.inContextRanges
	if (!map) return
	for (const key of [...map.keys()]) {
		if (!matchesPath(key)) continue
		if (editStart === undefined || editEnd === undefined) {
			map.delete(key)
			continue
		}
		const filtered = (map.get(key) ?? []).filter((r) => r.end < editStart || r.start > editEnd)
		if (filtered.length === 0) {
			map.delete(key)
		} else {
			map.set(key, filtered)
		}
	}
}

const SHELL_READ_CMD_RE = /\b(?:sed\s+-n|awk\b|grep\b|rg\b|cat\b|head\b|tail\b|nl\b|wc\b)/i
const SHELL_INSPECTION_EXTRA_RE = /\b(?:find|ls|tree|pwd|stat|file)\b|\bgit\s+(?:log|status|diff|show|blame)\b/i
const SHELL_MUTATING_RE =
	/(?:(?:^|[^>&2])>(?!&|\s*\/dev\/null)|2>(?!&1|\s*\/dev\/null)|\bfind\b.*\s-(?:delete|exec|execdir|ok)\b|\b(?:rm|mv|cp|mkdir|rmdir|touch|chmod|chown|sed\s+-i|perl\s+-i|tee)\b)/i
const FILE_TOKEN_RE = /(?:^|[\s'"=(])((?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:[A-Za-z0-9]{1,8}))(?=$|[\s'"|;&),:])/g

/**
 * Returns true if a shell command primarily inspects/reads file contents.
 */
export function isShellReadCommand(command: string): boolean {
	return SHELL_READ_CMD_RE.test(command ?? "")
}

/**
 * Returns true if a shell command is a non-mutating repository inspection
 * (file content reads plus listing/history commands like `find`, `ls`, `git log`).
 * Used by turn pacing so inspection commands do not reset `consecutiveReadOnly`.
 */
export function isShellInspectionCommand(command: string): boolean {
	const text = command ?? ""
	if (!text.trim() || SHELL_MUTATING_RE.test(text)) {
		return false
	}
	return SHELL_READ_CMD_RE.test(text) || SHELL_INSPECTION_EXTRA_RE.test(text)
}

/**
 * Extracts unique candidate file paths referenced by a shell read command.
 * Returns an empty array for non-read commands.
 */
export function extractShellReadPaths(command: string): string[] {
	if (!command || !isShellReadCommand(command)) {
		return []
	}
	const paths = new Set<string>()
	FILE_TOKEN_RE.lastIndex = 0
	let match: RegExpExecArray | null
	while ((match = FILE_TOKEN_RE.exec(command)) !== null) {
		const raw = match[1].replace(/^\.\//, "")
		// Skip obvious URLs/domains/version tokens without a directory or file extension
		if (raw && !raw.startsWith("http") && !/^\d+\.\d+$/.test(raw)) {
			paths.add(raw)
		}
	}
	return [...paths]
}

/** A line range inspected by a read call (1-indexed, inclusive). */
export interface ReadRange {
	path: string
	start?: number
	end?: number
}

type ReadBudgetState = {
	readCounts?: Map<string, number>
	readRanges?: Map<string, Array<[number, number]>>
}

/** Fraction of a newly-read range that must already have been read to nudge. */
const RANGE_OVERLAP_NUDGE = 0.5

/**
 * Increments the shared per-task read counter for each path and returns a
 * concise nudge whenever a path hits `threshold` (or a multiple of it).
 *
 * When `ranges` are supplied, also detects overlapping re-reads of the same
 * lines (e.g. reading lines 1-50, then 30-75, then 1-50 again) and names the
 * exact overlap so the model knows the content is already in context.
 */
export function recordAndBuildReadBudgetNudge(
	task: ReadBudgetState,
	paths: string[],
	source: "read_file" | "execute_command",
	threshold: number = READ_BUDGET_NUDGE_AT,
	ranges?: ReadRange[],
): string {
	if (!paths || paths.length === 0) {
		return ""
	}
	const counts = task.readCounts ?? new Map<string, number>()
	task.readCounts = counts

	const uniquePaths = [...new Set(paths.map((p) => p.trim()).filter(Boolean))]
	const nudges: string[] = []
	const viaHint = source === "execute_command" ? " (including shell reads)" : ""

	const boundedRangePaths = new Set(
		(ranges ?? [])
			.filter((r) => r.path && r.start !== undefined && r.end !== undefined && r.end >= r.start)
			.map((r) => r.path.trim()),
	)

	for (const filePath of uniquePaths) {
		const next = (counts.get(filePath) ?? 0) + 1
		counts.set(filePath, next)

		// For read_file calls with explicit bounded slices, rely on the range-overlap
		// check below instead of nagging after 3 disjoint slices of a large file.
		if (source === "read_file" && boundedRangePaths.has(filePath)) {
			continue
		}

		if (next === threshold) {
			nudges.push(
				`[Read budget: you have inspected '${filePath}' ${next} times in this task${viaHint}. Earlier large slices may have been folded — ` +
					`use offset/limit to read only the exact range you need, or save key facts with record_finding instead of repeating broad reads.]`,
			)
		} else if (next > threshold && next % threshold === 0) {
			nudges.push(
				`[Read budget: '${filePath}' has now been inspected ${next} times${viaHint}. Avoid broad re-reads; use targeted offset/limit only for lines no longer visible in context, or save what you need with record_finding.]`,
			)
		}
	}

	// Range-aware overlap detection: only when both bounds are known.
	if (ranges && ranges.length > 0) {
		const seen = task.readRanges ?? new Map<string, Array<[number, number]>>()
		task.readRanges = seen
		for (const r of ranges) {
			const filePath = (r.path || "").trim()
			if (!filePath || r.start === undefined || r.end === undefined) continue
			if (r.end < r.start) continue
			const intervals = seen.get(filePath) ?? []
			const span = r.end - r.start + 1
			let bestOverlap = 0
			let bestPrior: [number, number] | undefined
			for (const [a, b] of intervals) {
				const overlap = Math.min(r.end, b) - Math.max(r.start, a) + 1
				if (overlap > bestOverlap) {
					bestOverlap = overlap
					bestPrior = [a, b]
				}
			}
			if (bestPrior && bestOverlap / span >= RANGE_OVERLAP_NUDGE) {
				nudges.push(
					`[Read budget: lines ${r.start}-${r.end} of '${filePath}' overlap content you already read (lines ${bestPrior[0]}-${bestPrior[1]}) in this task. ` +
						`Those lines are already in context — use the earlier result instead of re-reading them.]`,
				)
			}
			intervals.push([r.start, r.end])
			seen.set(filePath, intervals)
		}
	}

	return nudges.join("\n")
}
