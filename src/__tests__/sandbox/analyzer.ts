/**
 * Post-Run Analyzer
 *
 * Takes a ConversationTrace and produces a structured performance report.
 */
import type { ConversationTrace, TurnTrace } from "./harness"
import type { ToolInvocation } from "./mock-tools"
import { isSubstantiveFinalAnswer } from "../../core/task/plainTextCompletion"

export interface PerformanceReport {
	scenarioName: string
	model: string

	// Turn efficiency
	totalTurns: number
	wastedTurns: number // Turns with no useful tool calls or redundant reads
	turnsToCompletion: number

	// Token audit
	totalInputTokens: number
	totalOutputTokens: number
	avgInputTokensPerTurn: number
	avgOutputTokensPerTurn: number
	tokenEfficiency: number // outputTokens / inputTokens ratio

	// Tool accuracy
	totalToolCalls: number
	uniqueToolsUsed: string[]
	toolCallBreakdown: Record<string, number>
	redundantReads: number // Reading same file multiple times
	wrongToolAttempts: number // Tool calls that returned errors

	// Context-retention & investigation-loop metrics
	turnsBeforeFirstEdit: number // Turns strictly before first edit (-1 if never edited)
	shellReadCount: number // execute_command calls reading files via sed/awk/grep/cat/head/tail/nl/wc
	crossTurnRedundantReads: number // Re-reading a file in a follow-up prompt segment already read earlier
	repeatedReasoningRatio: number // Fraction (0-1) of turns with high reasoning overlap vs an earlier turn

	// Latency
	totalLatencyMs: number
	avgLatencyPerTurnMs: number
	fastestTurnMs: number
	slowestTurnMs: number

	// Cost estimate
	estimatedCost: number

	// Completion status
	completed: boolean
	error?: string

	// Reasoning analysis
	totalReasoningChars: number
	turnsWithReasoning: number
	avgReasoningCharsPerTurn: number

	// SOTA Competitive Grade
	grade: "SOTA (A+)" | "Frontier (A)" | "Competent (B)" | "Needs Improvement (C)" | "Failed (F)"
	score: number // 0 to 100

	// Cache audit
	totalCachedTokens: number
	cacheHitRate: number // percentage 0-100%
	cacheSavingsPercent: number // estimated percentage saved vs uncached

	// Behavioral signals
	signals: string[]
}

// DeepSeek V4 Flash pricing (approximate)
const PRICE_PER_INPUT_TOKEN = 0.0000001 // $0.1 per 1M tokens
const PRICE_PER_OUTPUT_TOKEN = 0.0000003 // $0.3 per 1M tokens

export function analyzeTrace(trace: ConversationTrace): PerformanceReport {
	const turns = trace.turns
	const allToolCalls = turns.flatMap((t) => t.toolCalls)

	// Tool call breakdown
	const toolCallBreakdown: Record<string, number> = {}
	for (const tc of allToolCalls) {
		toolCallBreakdown[tc.name] = (toolCallBreakdown[tc.name] || 0) + 1
	}

	// Redundant reads: same file read more than once
	const readFiles: string[] = []
	let redundantReads = 0
	for (const tc of allToolCalls) {
		if (tc.name === "read_file") {
			const filePath = String(tc.args.path || "")
			if (readFiles.includes(filePath)) {
				redundantReads++
			} else {
				readFiles.push(filePath)
			}
		}
	}

	// Wrong tool attempts: tool calls that returned errors
	const wrongToolAttempts = allToolCalls.filter((tc) => tc.result.startsWith("Error:")).length

	// Investigation & context-retention metrics
	const EDIT_TOOLS = new Set(["apply_diff", "edit_file", "search_replace", "write_to_file"])
	const firstEditTurnIdx = turns.findIndex((t) => t.toolCalls.some((tc) => EDIT_TOOLS.has(tc.name)))
	const turnsBeforeFirstEdit = firstEditTurnIdx === -1 ? -1 : firstEditTurnIdx

	let shellReadCount = 0
	for (const tc of allToolCalls) {
		if (tc.name === "execute_command") {
			const cmd = String(tc.args.command || "")
			if (isShellReadCommand(cmd)) {
				shellReadCount++
			}
		}
	}

	const crossTurnRedundantReads = computeCrossTurnRedundantReads(trace)
	const repeatedReasoningRatio = computeRepeatedReasoningRatio(turns)

	// Wasted turns: turns with no tool calls (excluding completions and substantive final answers),
	// or turns with only redundant reads
	const wastedTurns = turns.filter((t) => {
		if (t.toolCalls.length === 0 && !t.isCompletion) {
			if (t.assistantText && isSubstantiveFinalAnswer(t.assistantText)) return false
			return true
		}
		// All tool calls in this turn are redundant reads
		if (
			t.toolCalls.length > 0 &&
			t.toolCalls.every(
				(tc) =>
					tc.name === "read_file" &&
					readFiles.indexOf(String(tc.args.path)) < readFiles.lastIndexOf(String(tc.args.path)),
			)
		) {
			return true
		}
		return false
	}).length

	// Latency stats
	const latencies = turns.map((t) => t.latencyMs)
	const fastestTurnMs = latencies.length > 0 ? Math.min(...latencies) : 0
	const slowestTurnMs = latencies.length > 0 ? Math.max(...latencies) : 0

	// Reasoning analysis
	const turnsWithReasoning = turns.filter((t) => t.reasoningText.length > 0).length
	const totalReasoningChars = turns.reduce((sum, t) => sum + t.reasoningText.length, 0)

	// Total cached tokens and hit rate
	const totalCachedTokens = trace.turns.reduce((sum, t) => sum + (t.cachedTokens || 0), 0)
	const cacheHitRate =
		trace.totalInputTokens > 0 ? Math.round((totalCachedTokens / trace.totalInputTokens) * 1000) / 10 : 0
	const cacheSavingsPercent =
		trace.totalInputTokens > 0 ? Math.round(((totalCachedTokens * 0.9) / trace.totalInputTokens) * 1000) / 10 : 0

	// Cost estimate: prefer upstream reported cost when available, or exact cached/uncached rates
	const calculatedCost =
		trace.totalCost > 0
			? trace.totalCost
			: (trace.totalInputTokens - totalCachedTokens) * PRICE_PER_INPUT_TOKEN +
				totalCachedTokens * (PRICE_PER_INPUT_TOKEN * 0.1) +
				trace.totalOutputTokens * PRICE_PER_OUTPUT_TOKEN

	// SOTA Competitive Grading (0 - 100 points)
	// 1. Completion: 35 points
	const completionScore = trace.completed ? 35 : 0

	// 2. Turn Efficiency: 25 points (normalized per prompt segment for multi-turn chains)
	const segmentCount = Math.max(1, trace.segments?.length ?? 1)
	const effectiveTurns = segmentCount > 1 ? turns.length / segmentCount : turns.length
	let turnScore = 0
	if (trace.completed) {
		if (effectiveTurns <= 2) turnScore = 25
		else if (effectiveTurns <= 4) turnScore = 20
		else if (effectiveTurns <= 6) turnScore = 15
		else turnScore = 10
	}

	// 3. Cache Hit & Token Thrift: 20 points
	let cacheScore = 10
	if (cacheHitRate >= 80) cacheScore = 20
	else if (cacheHitRate >= 50) cacheScore = 16
	else if (cacheHitRate >= 20) cacheScore = 12

	// 4. Precision & Tool Accuracy: 20 points
	let precisionScore = 20
	precisionScore -= redundantReads * 6
	precisionScore -= wrongToolAttempts * 6
	precisionScore -= wastedTurns * 4
	precisionScore = Math.max(0, precisionScore)

	const score = Math.min(100, Math.max(0, completionScore + turnScore + cacheScore + precisionScore))

	let grade: PerformanceReport["grade"] = "Failed (F)"
	if (!trace.completed) {
		grade = "Failed (F)"
	} else if (score >= 90) {
		grade = "SOTA (A+)"
	} else if (score >= 80) {
		grade = "Frontier (A)"
	} else if (score >= 70) {
		grade = "Competent (B)"
	} else {
		grade = "Needs Improvement (C)"
	}

	// Behavioral signals
	const signals: string[] = []

	signals.push(`🏆 SOTA Benchmark Grade: ${grade} (${score}/100)`)
	if (cacheHitRate >= 50) {
		signals.push(
			`⚡ High Cache Efficiency: ${cacheHitRate}% KV cache hit rate (~${cacheSavingsPercent}% cost savings)`,
		)
	}
	if (redundantReads > 0) {
		signals.push(`⚠️ Read the same file ${redundantReads} extra time(s) — wasted tokens`)
	}
	if (shellReadCount > 0) {
		signals.push(`🐚 ${shellReadCount} shell read command(s) (sed/awk/grep/cat/head/tail)`)
	}
	if (turnsBeforeFirstEdit > 3) {
		signals.push(`⏳ ${turnsBeforeFirstEdit} turn(s) of investigation before first edit`)
	}
	if (crossTurnRedundantReads > 0) {
		signals.push(`🔁 ${crossTurnRedundantReads} cross-turn redundant read(s) across follow-up prompts`)
	}
	if (repeatedReasoningRatio >= 0.35) {
		signals.push(
			`🧠 High repeated-reasoning ratio: ${(repeatedReasoningRatio * 100).toFixed(0)}% of turns overlapped earlier reasoning`,
		)
	}
	if (wrongToolAttempts > 0) {
		signals.push(`❌ ${wrongToolAttempts} tool call(s) returned errors`)
	}
	if (wastedTurns > 0) {
		signals.push(`🔄 ${wastedTurns} wasted turn(s) with no useful tool calls`)
	}
	if (turns.length > 0 && !trace.completed) {
		signals.push(`⏱️ Task did NOT complete within ${turns.length} turns`)
	}
	if (trace.completed && turns.length <= 3) {
		signals.push(`✅ Excellent turn efficiency — completed in ${turns.length} turn(s)`)
	}
	if (turnsWithReasoning === 0 && turns.length > 0) {
		signals.push(`🧠 No reasoning detected — model may not be using thinking mode`)
	} else if (turnsWithReasoning > 0) {
		const avgChars = turns.length > 0 ? Math.round(totalReasoningChars / turns.length) : 0
		signals.push(`🧠 Thinking mode active — ${turnsWithReasoning} turn(s) with reasoning (${avgChars} avg chars)`)
	}

	const verificationNudges = turns.filter((t) =>
		t.toolCalls.some((tc) => tc.result.includes("[VERIFICATION_FAILED]")),
	).length
	if (verificationNudges > 0 && trace.completed) {
		signals.push(`🔄 Self-correction verified — model recovered after ${verificationNudges} verification nudge(s)`)
	}
	if (
		trace.completed &&
		(trace.scenarioName === "apply_diff_fallback" || trace.scenarioName.includes("recovery")) &&
		wrongToolAttempts > 0
	) {
		signals.push(`🩹 Error recovery verified — recovered and completed successfully`)
	}

	// Check for unnecessary reads before edits
	const readThenEditSameFile = checkReadBeforeEdit(turns)
	if (readThenEditSameFile.length > 0) {
		signals.push(`📖 Read before edit pattern on: ${readThenEditSameFile.join(", ")}`)
	}

	// Check for parallel batching
	const turnsWithMultipleReads = turns.filter(
		(t) => t.toolCalls.filter((tc) => ["read_file", "search_files", "list_files"].includes(tc.name)).length > 1,
	).length
	if (turnsWithMultipleReads > 0) {
		signals.push(`⚡ ${turnsWithMultipleReads} turn(s) batched multiple read-only tools`)
	}

	return {
		scenarioName: trace.scenarioName,
		model: trace.config.model,
		grade,
		score,
		totalCachedTokens,
		cacheHitRate,
		cacheSavingsPercent,
		totalTurns: turns.length,
		wastedTurns,
		turnsToCompletion: trace.completed ? turns.length : -1,
		totalInputTokens: trace.totalInputTokens,
		totalOutputTokens: trace.totalOutputTokens,
		avgInputTokensPerTurn: turns.length > 0 ? Math.round(trace.totalInputTokens / turns.length) : 0,
		avgOutputTokensPerTurn: turns.length > 0 ? Math.round(trace.totalOutputTokens / turns.length) : 0,
		tokenEfficiency:
			trace.totalInputTokens > 0
				? Math.round((trace.totalOutputTokens / trace.totalInputTokens) * 1000) / 1000
				: 0,
		totalToolCalls: allToolCalls.length,
		uniqueToolsUsed: [...new Set(allToolCalls.map((tc) => tc.name))],
		toolCallBreakdown,
		redundantReads,
		wrongToolAttempts,
		turnsBeforeFirstEdit,
		shellReadCount,
		crossTurnRedundantReads,
		repeatedReasoningRatio,
		totalLatencyMs: Math.round(trace.totalLatencyMs),
		avgLatencyPerTurnMs: turns.length > 0 ? Math.round(trace.totalLatencyMs / turns.length) : 0,
		fastestTurnMs: Math.round(fastestTurnMs),
		slowestTurnMs: Math.round(slowestTurnMs),
		estimatedCost: Math.round(calculatedCost * 100000) / 100000,
		completed: trace.completed,
		error: trace.error,
		totalReasoningChars,
		turnsWithReasoning,
		avgReasoningCharsPerTurn: turns.length > 0 ? Math.round(totalReasoningChars / turns.length) : 0,
		signals,
	}
}

/** Returns true if a shell command primarily reads/searches file contents. */
export function isShellReadCommand(command: string): boolean {
	return /\b(?:sed\s+-n|awk\b|grep\b|rg\b|cat\b|head\b|tail\b|nl\b|wc\b)/i.test(command)
}

/** Extracts candidate file paths referenced by a shell read command. */
export function extractShellReadTargets(command: string): string[] {
	const matches = command.match(
		/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:js|jsx|ts|tsx|mjs|cjs|json|md|py|go|rs|java|css|html|yml|yaml|sql|sh)\b/g,
	)
	return matches ? [...new Set(matches)] : []
}

/**
 * Counts reads in follow-up prompt segments that target files already read
 * in an earlier segment (measuring whether context survived across turns).
 */
export function computeCrossTurnRedundantReads(trace: ConversationTrace): number {
	const segments = trace.segments
	if (!segments || segments.length <= 1) return 0

	const seenInEarlierSegments = new Set<string>()
	let crossTurnRepeats = 0

	for (const seg of segments) {
		const seenThisSegment = new Set<string>()
		for (let i = seg.startTurn; i <= seg.endTurn && i < trace.turns.length; i++) {
			for (const tc of trace.turns[i].toolCalls) {
				const targets: string[] = []
				if (tc.name === "read_file") {
					const p = String(tc.args.path || "").trim()
					if (p) targets.push(p)
				} else if (tc.name === "execute_command") {
					const cmd = String(tc.args.command || "")
					if (isShellReadCommand(cmd)) {
						targets.push(...extractShellReadTargets(cmd))
					}
				}
				for (const target of targets) {
					if (seenInEarlierSegments.has(target)) {
						crossTurnRepeats++
					}
					seenThisSegment.add(target)
				}
			}
		}
		for (const t of seenThisSegment) seenInEarlierSegments.add(t)
	}

	return crossTurnRepeats
}

function tokenizeForSimilarity(text: string): Set<string> {
	const stop = new Set([
		"the",
		"and",
		"for",
		"that",
		"this",
		"with",
		"from",
		"have",
		"will",
		"not",
		"but",
		"are",
		"was",
		"were",
		"been",
		"being",
		"can",
		"could",
		"should",
		"would",
		"let",
		"now",
		"then",
		"also",
		"just",
		"only",
		"more",
	])
	const tokens = text
		.toLowerCase()
		.replace(/[^a-z0-9_./:-]+/g, " ")
		.split(/\s+/)
		.filter((w) => w.length >= 4 && !stop.has(w))
	return new Set(tokens)
}

/**
 * Computes the fraction (0-1) of reasoning turns whose content significantly
 * overlaps (>= 0.45 Jaccard similarity) with an earlier turn's reasoning.
 * Catches paraphrased re-derivation that literal sentence matching misses.
 */
export function computeRepeatedReasoningRatio(turns: TurnTrace[]): number {
	const reasoningSets = turns.map((t) => tokenizeForSimilarity(t.reasoningText || "")).filter((s) => s.size >= 8)

	if (reasoningSets.length <= 1) return 0

	let repeated = 0
	for (let i = 1; i < reasoningSets.length; i++) {
		const curr = reasoningSets[i]
		let maxSim = 0
		for (let j = 0; j < i; j++) {
			const prev = reasoningSets[j]
			let inter = 0
			for (const tok of curr) {
				if (prev.has(tok)) inter++
			}
			const union = curr.size + prev.size - inter
			const sim = union > 0 ? inter / union : 0
			if (sim > maxSim) maxSim = sim
		}
		if (maxSim >= 0.45) {
			repeated++
		}
	}

	return Math.round((repeated / reasoningSets.length) * 1000) / 1000
}

function checkReadBeforeEdit(turns: TurnTrace[]): string[] {
	const readFiles = new Set<string>()
	const editedAfterRead: string[] = []

	for (const turn of turns) {
		for (const tc of turn.toolCalls) {
			if (tc.name === "read_file") {
				readFiles.add(String(tc.args.path))
			}
			if (["apply_diff", "write_to_file", "search_replace", "edit_file"].includes(tc.name)) {
				const filePath = String(tc.args.path)
				if (readFiles.has(filePath)) {
					editedAfterRead.push(filePath)
				}
			}
		}
	}

	return [...new Set(editedAfterRead)]
}

// ────────────────────────────────────────────────────────────
//  Report Formatter
// ────────────────────────────────────────────────────────────

export function formatReport(report: PerformanceReport): string {
	const lines: string[] = [
		`# 📊 Sandbox Test Report: ${report.scenarioName}`,
		`**Model**: ${report.model}`,
		`**Benchmark Grade**: **${report.grade}** (Score: ${report.score}/100)`,
		`**Status**: ${report.completed ? "✅ Completed" : "❌ Did not complete"}${report.error ? ` (${report.error})` : ""}`,
		"",
		"## 🏆 Competitive SOTA Benchmark",
		`| Metric | Value | Target (SOTA) |`,
		`|--------|-------|---------------|`,
		`| Benchmark Grade | **${report.grade}** | SOTA (A+) |`,
		`| Efficiency Score | ${report.score} / 100 | > 85 |`,
		`| Cache Hit Rate | ${report.cacheHitRate.toFixed(1)}% | > 80% |`,
		`| Cache Cost Savings | ${report.cacheSavingsPercent.toFixed(1)}% | > 60% |`,
		`| Redundant Reads | ${report.redundantReads} | 0 |`,
		"",
		"## Turn Efficiency",
		`| Metric | Value |`,
		`|--------|-------|`,
		`| Total Turns | ${report.totalTurns} |`,
		`| Wasted Turns | ${report.wastedTurns} |`,
		`| Turns to Completion | ${report.turnsToCompletion === -1 ? "N/A" : report.turnsToCompletion} |`,
		"",
		"## Token & Cache Economics",
		`| Metric | Value |`,
		`|--------|-------|`,
		`| Total Input Tokens | ${report.totalInputTokens.toLocaleString()} |`,
		`| Cached Input Tokens | ${report.totalCachedTokens.toLocaleString()} (${report.cacheHitRate.toFixed(1)}%) |`,
		`| Total Output Tokens | ${report.totalOutputTokens.toLocaleString()} |`,
		`| Avg Input/Turn | ${report.avgInputTokensPerTurn.toLocaleString()} |`,
		`| Avg Output/Turn | ${report.avgOutputTokensPerTurn.toLocaleString()} |`,
		`| Token Efficiency (out/in) | ${report.tokenEfficiency} |`,
		`| Net Cost (with Cache Discount) | $${report.estimatedCost.toFixed(5)} (${report.cacheSavingsPercent.toFixed(1)}% saved) |`,
		"",
		"## Tool Usage",
		`| Metric | Value |`,
		`|--------|-------|`,
		`| Total Tool Calls | ${report.totalToolCalls} |`,
		`| Unique Tools Used | ${report.uniqueToolsUsed.join(", ")} |`,
		`| Redundant Reads | ${report.redundantReads} |`,
		`| Failed Tool Calls | ${report.wrongToolAttempts} |`,
		`| Turns Before First Edit | ${report.turnsBeforeFirstEdit === -1 ? "N/A" : report.turnsBeforeFirstEdit} |`,
		`| Shell Read Commands | ${report.shellReadCount} |`,
		`| Cross-Turn Redundant Reads | ${report.crossTurnRedundantReads} |`,
		`| Repeated Reasoning Ratio | ${(report.repeatedReasoningRatio * 100).toFixed(1)}% |`,
		"",
		"### Tool Call Breakdown",
		`| Tool | Count |`,
		`|------|-------|`,
		...Object.entries(report.toolCallBreakdown)
			.sort(([, a], [, b]) => b - a)
			.map(([name, count]) => `| ${name} | ${count} |`),
		"",
		"## Latency",
		`| Metric | Value |`,
		`|--------|-------|`,
		`| Total Latency | ${(report.totalLatencyMs / 1000).toFixed(1)}s |`,
		`| Avg per Turn | ${(report.avgLatencyPerTurnMs / 1000).toFixed(1)}s |`,
		`| Fastest Turn | ${(report.fastestTurnMs / 1000).toFixed(1)}s |`,
		`| Slowest Turn | ${(report.slowestTurnMs / 1000).toFixed(1)}s |`,
		"",
		"## Reasoning",
		`| Metric | Value |`,
		`|--------|-------|`,
		`| Turns with Reasoning | ${report.turnsWithReasoning} / ${report.totalTurns} |`,
		`| Avg Reasoning Chars/Turn | ${report.avgReasoningCharsPerTurn} |`,
		"",
		"## Behavioral Signals",
		...report.signals.map((s) => `- ${s}`),
	]

	return lines.join("\n")
}

export function formatSummaryTable(reports: PerformanceReport[]): string {
	const lines: string[] = [
		"# 📋 Sandbox Test Summary & SOTA Benchmark",
		"",
		`| Scenario | Grade | Score | Cache Hit % | Cost Savings | Turns | Tools | Redundant Reads | Errors | Tokens (In/Out) | Cost | Status |`,
		`|----------|-------|-------|-------------|--------------|-------|-------|-----------------|--------|-----------------|------|--------|`,
		...reports.map(
			(r) =>
				`| ${r.scenarioName} | **${r.grade}** | ${r.score} | ${r.cacheHitRate.toFixed(1)}% | ${r.cacheSavingsPercent.toFixed(1)}% | ${r.totalTurns} | ${r.totalToolCalls} | ${r.redundantReads} | ${r.wrongToolAttempts} | ${r.totalInputTokens.toLocaleString()} / ${r.totalOutputTokens.toLocaleString()} | $${r.estimatedCost.toFixed(5)} | ${r.completed ? "✅" : "❌"} |`,
		),
	]

	return lines.join("\n")
}

// ────────────────────────────────────────────────────────────
//  HTML Report Generator
// ────────────────────────────────────────────────────────────

export function generateHtmlReport(reports: PerformanceReport[], model: string): string {
	const totalScenarios = reports.length
	const passed = reports.filter((r) => r.completed).length
	const totalCost = reports.reduce((s, r) => s + r.estimatedCost, 0)
	const totalTokens = reports.reduce((s, r) => s + r.totalInputTokens + r.totalOutputTokens, 0)
	const totalCachedTokens = reports.reduce((s, r) => s + r.totalCachedTokens, 0)
	const totalInputTokens = reports.reduce((s, r) => s + r.totalInputTokens, 0)
	const avgCacheHitRate = totalInputTokens > 0 ? (totalCachedTokens / totalInputTokens) * 100 : 0
	const avgScore = totalScenarios > 0 ? Math.round(reports.reduce((s, r) => s + r.score, 0) / totalScenarios) : 0
	const totalLatencyS = (reports.reduce((s, r) => s + r.totalLatencyMs, 0) / 1000).toFixed(1)
	const modelShort = model.split("/").pop() || model

	const scenarioCards = reports
		.map((r) => {
			const statusColor = r.completed ? "#10b981" : "#ef4444"
			const gradeColor = r.grade.startsWith("SOTA")
				? "#10b981"
				: r.grade.startsWith("Frontier")
					? "#38bdf8"
					: r.grade.startsWith("Competent")
						? "#f59e0b"
						: "#ef4444"
			const signalHtml = r.signals.map((s) => `<div class="signal">${s}</div>`).join("")
			const toolBreakdownHtml = Object.entries(r.toolCallBreakdown)
				.sort(([, a], [, b]) => b - a)
				.map(([name, count]) => `<span class="tool-badge">${name}: ${count}</span>`)
				.join("")
			return `
<div class="card ${r.completed ? "card-pass" : "card-fail"}">
  <div class="card-header">
    <div>
      <div class="card-title">${r.scenarioName}</div>
      <div class="card-model">${r.model.split("/").pop()}</div>
    </div>
    <div style="display:flex;gap:8px;align-items:center">
      <div class="status-badge" style="background:${gradeColor}20;color:${gradeColor};border:1px solid ${gradeColor}40">${r.grade} (${r.score})</div>
      <div class="status-badge" style="background:${statusColor}20;color:${statusColor};border:1px solid ${statusColor}40">${r.completed ? "✅ Passed" : "❌ Failed"}</div>
    </div>
  </div>
  ${r.error ? `<div class="error-box">⚠️ ${r.error}</div>` : ""}
  <div class="stats-grid">
    <div class="stat"><div class="stat-value">${r.totalTurns}</div><div class="stat-label">Turns</div></div>
    <div class="stat"><div class="stat-value">${r.totalToolCalls}</div><div class="stat-label">Tool Calls</div></div>
    <div class="stat"><div class="stat-value">${r.cacheHitRate.toFixed(1)}%</div><div class="stat-label">Cache Hit Rate</div></div>
    <div class="stat"><div class="stat-value">${r.redundantReads}</div><div class="stat-label">Redundant Reads</div></div>
    <div class="stat"><div class="stat-value">${(r.totalLatencyMs / 1000).toFixed(1)}s</div><div class="stat-label">Time</div></div>
    <div class="stat"><div class="stat-value">$${r.estimatedCost.toFixed(5)}</div><div class="stat-label">Cost (-${r.cacheSavingsPercent.toFixed(0)}%)</div></div>
  </div>
  <div class="tokens-row">
    <span>🔢 ${r.totalInputTokens.toLocaleString()} in (${r.totalCachedTokens.toLocaleString()} cached) / ${r.totalOutputTokens.toLocaleString()} out</span>
    <span>Efficiency: ${r.tokenEfficiency}</span>
  </div>
  ${toolBreakdownHtml ? `<div class="tools-row">${toolBreakdownHtml}</div>` : ""}
  ${signalHtml ? `<div class="signals">${signalHtml}</div>` : ""}
</div>`
		})
		.join("\n")

	const tableRows = reports
		.map(
			(r) => `
<tr>
  <td style="font-family:monospace;color:#c4b5fd">${r.scenarioName}</td>
  <td><b>${r.grade}</b></td>
  <td>${r.score}</td>
  <td>${r.completed ? '<span style="color:#10b981">✅</span>' : '<span style="color:#ef4444">❌</span>'}</td>
  <td>${r.cacheHitRate.toFixed(1)}%</td>
  <td>${r.totalTurns}</td>
  <td>${r.totalToolCalls}</td>
  <td>${r.redundantReads}</td>
  <td>${r.totalInputTokens.toLocaleString()}</td>
  <td>${r.totalOutputTokens.toLocaleString()}</td>
  <td>${(r.totalLatencyMs / 1000).toFixed(1)}s</td>
  <td>$${r.estimatedCost.toFixed(5)}</td>
</tr>`,
		)
		.join("")

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Mirror VS — SOTA Benchmark & Sandbox Test Report</title>
<style>
:root{--bg:#0f0f13;--surface:#1a1a24;--surface2:#22222e;--border:#2a2a3a;--text:#e2e2f0;--muted:#888899;--accent:#7c6ff7;--pass:#10b981;--fail:#ef4444;--sota:#10b981}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--text);font-family:'Inter',system-ui,sans-serif;min-height:100vh}
.header{background:linear-gradient(135deg,#1a1a2e,#16213e,#0f3460);padding:40px 32px;border-bottom:1px solid var(--border)}
.header h1{font-size:28px;font-weight:700;background:linear-gradient(90deg,#a78bfa,#60a5fa,#34d399);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.header .subtitle{color:var(--muted);margin-top:6px;font-size:14px}
.header .model-chip{display:inline-block;background:#7c6ff720;border:1px solid #7c6ff740;color:#a78bfa;padding:4px 12px;border-radius:20px;font-size:12px;margin-top:12px}
.summary-bar{display:flex;gap:20px;padding:20px 32px;background:var(--surface);border-bottom:1px solid var(--border);flex-wrap:wrap}
.summary-stat .val{font-size:24px;font-weight:700}
.summary-stat .lbl{font-size:12px;color:var(--muted);margin-top:2px}
.pass-val{color:var(--pass)}.fail-val{color:var(--fail)}
.progress-bar{height:6px;background:var(--border);overflow:hidden;margin:0 32px}
.progress-fill{height:100%;background:linear-gradient(90deg,var(--pass),#34d399)}
.section-title{padding:20px 32px 8px;font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:1px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:16px;padding:16px 32px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:20px}
.card-pass{border-left:3px solid var(--pass)}.card-fail{border-left:3px solid var(--fail)}
.card-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px}
.card-title{font-size:15px;font-weight:600;font-family:monospace;color:#c4b5fd}
.card-model{font-size:11px;color:var(--muted);margin-top:3px}
.status-badge{font-size:12px;font-weight:600;padding:4px 10px;border-radius:20px;white-space:nowrap}
.stats-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
.stat{background:var(--surface2);border-radius:8px;padding:10px;text-align:center}
.stat-value{font-size:18px;font-weight:700}
.stat-label{font-size:10px;color:var(--muted);margin-top:2px;text-transform:uppercase;letter-spacing:0.5px}
.tokens-row{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:10px}
.tools-row{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.tool-badge{background:#3b82f620;border:1px solid #3b82f640;color:#93c5fd;font-size:11px;padding:2px 8px;border-radius:12px;font-family:monospace}
.signals{display:flex;flex-direction:column;gap:4px}
.signal{font-size:12px;color:var(--muted);padding:4px 8px;background:var(--surface2);border-radius:6px}
.error-box{background:#ef444415;border:1px solid #ef444440;color:#fca5a5;padding:8px 12px;border-radius:8px;font-size:12px;margin-bottom:12px}
table{width:calc(100% - 64px);margin:0 32px 32px;border-collapse:collapse;font-size:13px}
th{background:var(--surface);color:var(--muted);text-align:left;padding:10px 14px;border-bottom:1px solid var(--border);font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:0.5px}
td{padding:10px 14px;border-bottom:1px solid var(--border)}
tr:hover td{background:var(--surface2)}
.ts{color:var(--muted);font-size:11px;text-align:right;padding:16px 32px}
</style>
</head>
<body>
<div class="header">
  <h1>🏆 Mirror VS — SOTA Competitive Benchmark</h1>
  <div class="subtitle">Benchmarked against Gemini Antigravity, Claude Code, Cursor, and Cline standards</div>
  <div class="model-chip">🤖 ${modelShort}</div>
</div>
<div class="summary-bar">
  <div class="summary-stat"><div class="val">${totalScenarios}</div><div class="lbl">Total Scenarios</div></div>
  <div class="summary-stat"><div class="val pass-val">${passed}</div><div class="lbl">Passed ✅</div></div>
  <div class="summary-stat"><div class="val fail-val">${totalScenarios - passed}</div><div class="lbl">Failed ❌</div></div>
  <div class="summary-stat"><div class="val" style="color:#a78bfa">${avgScore}/100</div><div class="lbl">Avg Score</div></div>
  <div class="summary-stat"><div class="val" style="color:#34d399">${avgCacheHitRate.toFixed(1)}%</div><div class="lbl">Global Cache Hit %</div></div>
  <div class="summary-stat"><div class="val">${totalLatencyS}s</div><div class="lbl">Total Latency</div></div>
  <div class="summary-stat"><div class="val">${(totalTokens / 1000).toFixed(0)}k</div><div class="lbl">Total Tokens</div></div>
  <div class="summary-stat"><div class="val" style="color:#10b981">$${totalCost.toFixed(4)}</div><div class="lbl">Net Cost (Discounted)</div></div>
</div>
<div class="progress-bar"><div class="progress-fill" style="width:${Math.round((passed / totalScenarios) * 100)}%"></div></div>
<div class="section-title">Scenario Results</div>
<div class="grid">${scenarioCards}</div>
<div class="section-title">Summary Table</div>
<table>
  <thead>
    <tr><th>Scenario</th><th>Status</th><th>Turns</th><th>Tools</th><th>Errors</th><th>Input Tok</th><th>Output Tok</th><th>Time</th><th>Cost</th></tr>
  </thead>
  <tbody>${tableRows}</tbody>
</table>
<div class="ts">Generated ${new Date().toISOString()} · Mirror VS Sandbox</div>
</body>
</html>`
}
