/**
 * Sandbox Test Runner
 *
 * CLI runner that executes all scenarios against any OpenAI-compatible API,
 * captures traces, and generates summary markdown + HTML reports.
 *
 * Usage:
 *   npx tsx src/__tests__/sandbox/run-sandbox.ts
 *   SANDBOX_SCENARIO=simple_edit npx tsx src/__tests__/sandbox/run-sandbox.ts
 *
 * Env variables:
 *   API_KEY        - API key (default: Fireworks GLM Flash key)
 *   BASE_URL       - API base URL (default: Fireworks AI)
 *   MODEL          - Model name (default: GLM Flash)
 *   MAX_TURNS      - Max turns per scenario (default: 15)
 *   SANDBOX_SCENARIO - Run only this scenario name
 *   SANDBOX_TAG    - Run only scenarios with this tag
 */
import fs from "fs"
import path from "path"

import { SandboxHarness, type ConversationTrace } from "./harness"
import { createSandboxProject, cleanupSandbox, type SandboxProject } from "./mock-tools"
import { analyzeTrace, formatReport, formatSummaryTable, generateHtmlReport, type PerformanceReport } from "./analyzer"
import { ALL_SCENARIOS, type TestScenario } from "./scenarios"
import { MIRROR_VS_SCENARIOS } from "./scenarios-mirror-vs"
import { DOCKET_SCENARIOS } from "./scenarios-docket"
import { KOKO_SCENARIOS } from "./scenarios-koko"
import { CONTEXT_SCENARIOS } from "./scenarios-context"
import { LONG_SCENARIOS } from "./scenarios-long"
import { MIRROR_PAI_SCENARIOS } from "./scenarios-mirror-pai"
import { DIVERSE_SCENARIOS } from "./scenarios-diverse"
import { REPO_SCENARIOS } from "./scenarios-repos"

// Combine all scenarios (mirror-vs real-project scenarios run separately via SANDBOX_TAG=mirror-vs)
const EXTENDED_SCENARIOS: TestScenario[] = [
	...ALL_SCENARIOS,
	...MIRROR_VS_SCENARIOS,
	...DOCKET_SCENARIOS,
	...KOKO_SCENARIOS,
	...CONTEXT_SCENARIOS,
	...LONG_SCENARIOS,
	...MIRROR_PAI_SCENARIOS,
	...DIVERSE_SCENARIOS,
	...REPO_SCENARIOS,
]

// ────────────────────────────────────────────────────────────
//  Configuration
// ────────────────────────────────────────────────────────────

const API_KEY = process.env.API_KEY || process.env.OPENROUTER_API_KEY || ""
const BASE_URL = process.env.BASE_URL || "https://openrouter.ai/api/v1"
const MODEL = process.env.MODEL || "deepseek/deepseek-v4-flash-0731"
const MAX_TURNS = parseInt(process.env.MAX_TURNS || "15", 10)

const OUTPUT_DIR = process.env.SANDBOX_OUTPUT_DIR || path.join(__dirname, "output")
/** Optional filename suffix for summary artifacts, e.g. SANDBOX_RUN_LABEL=before → summary_before.md */
const RUN_LABEL = process.env.SANDBOX_RUN_LABEL || ""
/** Force the pre-change prompt on every scenario (before/after baseline runs). */
const FORCE_LEGACY_PROMPT = process.env.SANDBOX_LEGACY === "1"
/** Ablation: keep the current prompt but disable the product's turn-economics mechanisms. */
const DISABLE_ECONOMICS = process.env.SANDBOX_NO_ECONOMICS === "1"

// ────────────────────────────────────────────────────────────
//  Runner
// ────────────────────────────────────────────────────────────

async function runSingleScenario(
	harness: SandboxHarness,
	scenario: TestScenario,
): Promise<{ trace: ConversationTrace; report: PerformanceReport; project: SandboxProject }> {
	console.log(`\n${"─".repeat(60)}`)
	console.log(`▶ Running: ${scenario.name} — ${scenario.description}`)
	console.log(`  Expected max turns: ${scenario.expectedMaxTurns}`)
	console.log(`${"─".repeat(60)}`)

	const project = createSandboxProject(scenario.files)
	console.log(`  Sandbox: ${project.rootDir}`)

	try {
		const hooks = {
			...scenario,
			...(FORCE_LEGACY_PROMPT ? { legacyPrompt: true } : {}),
			...(DISABLE_ECONOMICS ? { productHarness: false } : {}),
		}
		const trace = await harness.runScenario(scenario.name, scenario.userPrompt, project, hooks)
		const report = analyzeTrace(trace)

		// Run optional post-scenario verifier
		if (scenario.verifyFn && trace.completed) {
			try {
				const verifyResult = scenario.verifyFn(project.files)
				if (verifyResult) {
					report.signals.push(`🔴 Outcome Verification FAILED: ${verifyResult}`)
					report.score = Math.max(0, report.score - 20)
				} else {
					report.signals.push(`✅ Outcome Verification PASSED`)
				}
			} catch (e: any) {
				report.signals.push(`⚠️ Verifier threw: ${e.message}`)
			}
		}

		// Print live summary
		console.log(
			`  ✓ [${report.grade}] Score: ${report.score}/100 | ` +
				`Cache Hit: ${report.cacheHitRate.toFixed(1)}% (-${report.cacheSavingsPercent.toFixed(0)}% cost) | ` +
				`Turns: ${report.totalTurns} | Tools: ${report.totalToolCalls} | ` +
				`Tokens: ${report.totalInputTokens}in (${report.totalCachedTokens} cached)/${report.totalOutputTokens}out | ` +
				`Time: ${(report.totalLatencyMs / 1000).toFixed(1)}s | ` +
				`${report.completed ? "✅ Complete" : "❌ Incomplete"}`,
		)

		if (report.signals.length > 0) {
			console.log("  Signals:")
			for (const signal of report.signals) {
				console.log(`    ${signal}`)
			}
		}

		return { trace, report, project }
	} catch (e: any) {
		console.error(`  ❌ Error: ${e.message}`)
		throw e
	}
}

async function main() {
	const modelShort = MODEL.split("/").pop() || MODEL
	console.log("╔══════════════════════════════════════════════════════════╗")
	console.log("║      Mirror VS — Sandbox Performance Test Suite        ║")
	console.log(`║  Model: ${modelShort.slice(0, 47).padEnd(47)}║`)
	console.log(`║  Max turns per scenario: ${String(MAX_TURNS).padEnd(32)}║`)
	console.log("╚══════════════════════════════════════════════════════════╝")

	// Create output directory
	fs.mkdirSync(OUTPUT_DIR, { recursive: true })

	const harness = new SandboxHarness({
		apiKey: API_KEY,
		baseUrl: BASE_URL,
		model: MODEL,
		maxTurns: MAX_TURNS,
		temperature: 0,
	})

	// Filter scenarios by name or tag
	const scenarioFilter = process.env.SANDBOX_SCENARIO
	const tagFilter = process.env.SANDBOX_TAG
	let scenarios = EXTENDED_SCENARIOS
	if (scenarioFilter) {
		scenarios = scenarios.filter((s) => s.name === scenarioFilter)
	}
	if (tagFilter) {
		scenarios = scenarios.filter((s) => (s as any).tags?.includes(tagFilter))
	}

	if (scenarios.length === 0) {
		console.error(`No scenario found matching filter: scenario="${scenarioFilter}" tag="${tagFilter}"`)
		console.error(`Available scenarios: ${EXTENDED_SCENARIOS.map((s) => s.name).join(", ")}`)
		process.exit(1)
	}

	const reports: PerformanceReport[] = []
	const projects: SandboxProject[] = []

	for (const scenario of scenarios) {
		try {
			const { trace, report, project } = await runSingleScenario(harness, scenario)
			reports.push(report)
			projects.push(project)

			const artifactSuffix = RUN_LABEL ? `_${RUN_LABEL}` : ""

			// Save individual trace
			const traceFile = path.join(OUTPUT_DIR, `${scenario.name}${artifactSuffix}_trace.json`)
			fs.writeFileSync(traceFile, JSON.stringify(trace, null, 2))

			// Save individual report
			const reportFile = path.join(OUTPUT_DIR, `${scenario.name}${artifactSuffix}_report.md`)
			fs.writeFileSync(reportFile, formatReport(report))

			console.log(`  → Saved: ${traceFile}`)
		} catch (e: any) {
			reports.push({
				scenarioName: scenario.name,
				model: MODEL,
				totalTurns: 0,
				wastedTurns: 0,
				turnsToCompletion: -1,
				totalInputTokens: 0,
				totalOutputTokens: 0,
				avgInputTokensPerTurn: 0,
				avgOutputTokensPerTurn: 0,
				tokenEfficiency: 0,
				totalToolCalls: 0,
				uniqueToolsUsed: [],
				toolCallBreakdown: {},
				redundantReads: 0,
				wrongToolAttempts: 0,
				turnsBeforeFirstEdit: -1,
				shellReadCount: 0,
				crossTurnRedundantReads: 0,
				repeatedReasoningRatio: 0,
				totalLatencyMs: 0,
				avgLatencyPerTurnMs: 0,
				fastestTurnMs: 0,
				slowestTurnMs: 0,
				estimatedCost: 0,
				completed: false,
				error: e.message,
				totalReasoningChars: 0,
				turnsWithReasoning: 0,
				avgReasoningCharsPerTurn: 0,
				grade: "Failed (F)",
				score: 0,
				totalCachedTokens: 0,
				cacheHitRate: 0,
				cacheSavingsPercent: 0,
				signals: [`❌ Scenario crashed: ${e.message}`],
			})
		}
	}

	// Generate summary report
	const summaryFile = path.join(OUTPUT_DIR, RUN_LABEL ? `summary_${RUN_LABEL}.md` : "summary.md")
	const summaryContent = [formatSummaryTable(reports), "", "---", "", ...reports.map((r) => formatReport(r))].join(
		"\n\n",
	)
	fs.writeFileSync(summaryFile, summaryContent)

	// Generate HTML report
	const htmlFile = path.join(OUTPUT_DIR, RUN_LABEL ? `report_${RUN_LABEL}.html` : "report.html")
	fs.writeFileSync(htmlFile, generateHtmlReport(reports, MODEL))

	console.log(`\n${"═".repeat(60)}`)
	console.log(`📊 Markdown summary : ${summaryFile}`)
	console.log(`🌐 HTML dashboard   : ${htmlFile}`)
	console.log(`${"═".repeat(60)}`)

	// Print summary table to console
	console.log("\n" + formatSummaryTable(reports))

	// Cleanup sandboxes
	for (const project of projects) {
		cleanupSandbox(project)
	}

	// Exit with error if any scenario failed
	const failed = reports.filter((r) => !r.completed)
	if (failed.length > 0) {
		console.log(`\n⚠️ ${failed.length}/${reports.length} scenario(s) did not complete.`)
	}
}

main().catch((e) => {
	console.error("Fatal error:", e)
	process.exit(1)
})
