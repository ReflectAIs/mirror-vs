/**
 * Findings scratchpad.
 *
 * The baseline session re-derived the same conclusion ("customers.user_id is never
 * set, so portal login is impossible") roughly 35 times across ~69k lines. Each
 * re-derivation cost a reasoning block and often a re-read.
 *
 * This module gives the model a small, persistent, deduplicated store of facts it
 * has already established. It is injected compactly into every environment-details
 * block so the model never has to re-derive them.
 */

export interface Finding {
	/** Stable key used for deduplication, e.g. "customer-login-root-cause". */
	key: string
	/** The fact itself, kept short. */
	text: string
	/** When it was recorded. */
	ts: number
}

/** Maximum findings retained per task. Oldest are dropped first. */
export const MAX_FINDINGS = 20

/** Maximum characters per finding text. */
export const MAX_FINDING_CHARS = 300

/** Normalize a key so near-duplicates collapse. */
export function normalizeFindingKey(key: string): string {
	return key
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 80)
}

/**
 * Add or replace a finding. Returns the new list (immutable).
 * Re-recording the same key updates the text rather than duplicating.
 */
export function recordFinding(findings: Finding[], key: string, text: string, now = Date.now()): Finding[] {
	const normalizedKey = normalizeFindingKey(key)
	if (!normalizedKey || !text.trim()) return findings

	const trimmed = text.trim().slice(0, MAX_FINDING_CHARS)
	const existingIndex = findings.findIndex((f) => f.key === normalizedKey)

	let next: Finding[]
	if (existingIndex !== -1) {
		next = [...findings]
		next[existingIndex] = { key: normalizedKey, text: trimmed, ts: now }
	} else {
		next = [...findings, { key: normalizedKey, text: trimmed, ts: now }]
	}

	// Drop oldest beyond the cap.
	if (next.length > MAX_FINDINGS) {
		next = next.slice(next.length - MAX_FINDINGS)
	}
	return next
}

/** Remove a finding by key. */
export function removeFinding(findings: Finding[], key: string): Finding[] {
	const normalizedKey = normalizeFindingKey(key)
	return findings.filter((f) => f.key !== normalizedKey)
}

/**
 * Extract the exit code reported by `execute_command`, if present.
 * Returns undefined when the result carries no exit-code line.
 */
export function extractExitCode(text: string): number | undefined {
	const match = (text ?? "").match(/exit code:?\s*(-?\d+)/i)
	if (!match) return undefined
	const code = Number(match[1])
	return Number.isFinite(code) ? code : undefined
}

/**
 * Heuristic: does a tool result look like a failure? Tool-agnostic — it keys off
 * output shape, so it behaves the same for any language, OS, or framework.
 *
 * When the result reports an exit code, that is the single source of truth: a
 * command that exited 0 succeeded even if its output mentions "error" (a log
 * line, a grep match, a compiler warning). Only when no exit code is available
 * do we fall back to strong failure markers — bare "error"/"failed" words are
 * too common in normal output to be a reliable signal.
 */
export function looksLikeFailure(text: string): boolean {
	const value = text ?? ""
	const exitCode = extractExitCode(value)
	if (exitCode !== undefined) return exitCode !== 0
	// No exit code available: only strong, diagnostic-shaped markers count.
	// A bare "error"/"failed" word appears in ordinary output (log lines, grep
	// matches, filenames like yarn-error.log) and must not be treated as failure.
	return /command not found|permission denied|EADDRINUSE|ENOENT|npm ERR|Traceback \(most recent call last\)|fatal:|exit code [1-9]|^\s*(?:error|fatal)\b|:\s*error\s+[A-Z]+\d+|\bError:/im.test(
		value,
	)
}

/**
 * Auto-derive durable findings from a completed tool result.
 *
 * Weak models often never call `record_finding`, so the scratchpad stays empty and
 * the expensive facts (a command that fails, the last test summary) get re-derived.
 * This function is tool-agnostic: it keys off command output shape, not language,
 * OS, or framework, so it behaves the same in any repository.
 */
export function deriveFindingFromToolResult(
	findings: Finding[],
	toolName: string,
	input: Record<string, unknown> | undefined,
	resultText: string,
	now = Date.now(),
): Finding[] {
	const text = (resultText ?? "").slice(0, 4_000)
	let next = findings

	// Any runner that prints "N passed" / "N failed" produces a durable summary.
	const passed = text.match(/(\d+)\s+passed/i)
	const failedTests = text.match(/(\d+)\s+(?:failed|failing)/i)
	const isTestSummary = Boolean(passed || failedTests)

	// A command refused before it ran is a model-mistake signal, not a durable fact
	// about the project. Recording it produced an entry that stuck in FINDINGS for
	// ~87 turns of one measured session.
	const isPreflightRejection = /argument linter|buffers all output|rejected before execution/i.test(text)

	if (toolName === "execute_command" && !isPreflightRejection) {
		const command = String((input as any)?.command ?? "").trim()
		const key = `failed-cmd:${command.slice(0, 60)}`

		if (command && looksLikeFailure(text)) {
			if (!isTestSummary) {
				const firstError =
					text
						.split("\n")
						.map((line) => line.trim())
						.find((line) => line && /error|failed|not found|denied|cannot|exception|fatal/i.test(line)) ??
					""
				next = recordFinding(
					next,
					key,
					`Command failed: ${command.slice(0, 120)}${firstError ? ` — ${firstError.slice(0, 140)}` : ""}`,
					now,
				)
			}
		} else if (command) {
			// The same command now succeeds, so the earlier failure is no longer a fact.
			const normalizedKey = normalizeFindingKey(key)
			if (next.some((f) => f.key === normalizedKey)) {
				next = removeFinding(next, key)
			}

			// Capture concise diff/stat summaries so comparisons don't get re-derived every turn.
			const isDiffStat = /\bgit\s+diff\s+--(?:stat|shortstat|name-only)\b/i.test(command)
			if (isDiffStat && text.trim().length > 0) {
				const summaryLine = text
					.split("\n")
					.map((line) => line.trim())
					.filter(
						(line) =>
							Boolean(line) &&
							!/^(?:Note:\s*Pipeline runs|Exit code:|Output:|\[Read budget:|\[Terminal Notice:|\[Already in context:|FINDINGS\s*\(|\[\.\.\.)/i.test(
								line,
							),
					)
					.slice(-1)[0]
				if (summaryLine) {
					next = recordFinding(next, "last-diff-summary", `Diff summary: ${summaryLine.slice(0, 140)}`, now)
				}
			}
		}
	}

	if (isTestSummary) {
		next = recordFinding(
			next,
			"last-test-run",
			`Last test run: ${passed?.[1] ?? "?"} passed, ${failedTests?.[1] ?? "0"} failed.`,
			now,
		)
	}

	return next
}

/** Max findings rendered per turn — newer facts matter more than old ones. */
export const MAX_INJECTED_FINDINGS = 6

/** Max characters per rendered finding line. */
export const MAX_INJECTED_FINDING_CHARS = 160

/** Max characters for the whole injected block, so the cost per turn is bounded. */
export const MAX_FINDINGS_BLOCK_CHARS = 700

/**
 * Format findings for injection into environment details.
 * Returns an empty string when there are none, so nothing is added to the prompt.
 *
 * Bounded on purpose: the block is re-sent every turn, so it must have a hard cap
 * regardless of how many findings accumulated during a long task.
 */
export function formatFindings(findings: Finding[] | undefined): string {
	if (!findings || findings.length === 0) return ""

	const header = "FINDINGS (already established — do not re-derive):"

	// Budget newest-first so the freshest facts survive the character cap; a naive
	// front truncation would keep stale facts and cut the ones the model just learned.
	const candidates = findings.slice(-MAX_INJECTED_FINDINGS).reverse()
	const kept: string[] = []
	let used = header.length

	for (const finding of candidates) {
		const text =
			finding.text.length > MAX_INJECTED_FINDING_CHARS
				? `${finding.text.slice(0, MAX_INJECTED_FINDING_CHARS - 1)}…`
				: finding.text
		const line = `- ${text}`
		if (used + line.length + 3 > MAX_FINDINGS_BLOCK_CHARS) break
		kept.push(line)
		used += line.length + 1
	}

	const dropped = findings.length - kept.length
	const lines = kept.reverse()

	if (dropped > 0) {
		lines.unshift(`- (+${dropped} older finding${dropped === 1 ? "" : "s"} omitted)`)
	}

	const block = [header, ...lines].join("\n")
	return block.length > MAX_FINDINGS_BLOCK_CHARS ? `${block.slice(0, MAX_FINDINGS_BLOCK_CHARS - 1)}…` : block
}
