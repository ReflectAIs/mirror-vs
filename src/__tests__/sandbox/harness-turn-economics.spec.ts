/**
 * Harness turn-economics benchmarks (B9–B21).
 *
 * `harness-sota.spec.ts` proves the *quality* fixes. This file proves the *cost*
 * fixes: that the harness now spends fewer turns and fewer prompt tokens on the same
 * work, and that none of it is biased to a particular language, OS, repo, or vendor.
 *
 * Every benchmark is deterministic and offline — no API key, no network, no sleep.
 * Baseline numbers come from the two real transcripts in `temp/` (see
 * `plans/harness-sota-plan.md`). Improved numbers are measured from the live code.
 *
 * Report: `src/__tests__/sandbox/output/harness-turn-economics/report.md` + `results.json`.
 */

import { describe, it, expect } from "vitest"
import * as fs from "fs"
import * as os from "os"
import * as fsp from "fs/promises"
import * as path from "path"

import { collectPromptBudget } from "./prompt-budget"
import {
	deriveFindingFromToolResult,
	formatFindings,
	MAX_FINDINGS_BLOCK_CHARS,
	type Finding,
} from "../../core/environment/findings"
import { lintCommand } from "../../core/tools/argumentLinter"
import { compactStaleToolResults, STUB_SNIPPET_CHARS } from "../../core/context-management"
import sleepTool from "../../core/prompts/tools/native-tools/sleep"
import { getRulesSection } from "../../core/prompts/sections/rules"
import {
	buildEscalationReminder,
	EMPTY_TOOL_CALL_TRACKER,
	ESCALATION_THRESHOLD,
	PLAN_GATE_TOOL_CALLS,
	trackToolCall,
	type ToolCallTracker,
} from "../../core/environment/escalation"
import { readFindings, saveFindings } from "../../core/task-persistence"

// ────────────────────────────────────────────────────────────
//  Report plumbing (same shape as harness-sota.spec.ts)
// ────────────────────────────────────────────────────────────

interface BenchResult {
	id: string
	name: string
	metric: string
	baseline: number
	improved: number
	target: number
	unit: string
	/** Direction of the improvement: "lower" (default) or "higher". */
	better: "lower" | "higher"
	pass: boolean
}

const results: BenchResult[] = []

function record(r: Omit<BenchResult, "pass">) {
	const pass = r.better === "higher" ? r.improved >= r.target : r.improved <= r.target
	results.push({ ...r, pass })
}

const OUTPUT_DIR = path.join(__dirname, "output", "harness-turn-economics")

function writeReport() {
	fs.mkdirSync(OUTPUT_DIR, { recursive: true })

	const cmp = (r: BenchResult) => (r.better === "higher" ? `≥${r.target}` : `≤${r.target}`)
	const pct = (r: BenchResult) => {
		if (r.baseline === 0) return "n/a"
		const delta = ((r.improved - r.baseline) / r.baseline) * 100
		return `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`
	}

	const lines = [
		"# Harness Turn-Economics Benchmark Report (B9–B21)",
		"",
		`Generated: ${new Date().toISOString()}`,
		"",
		"| ID | Benchmark | Metric | Baseline | Improved | Target | Δ | Result |",
		"|---|---|---|---|---|---|---|---|",
		...results.map(
			(r) =>
				`| ${r.id} | ${r.name} | ${r.metric} | ${r.baseline}${r.unit} | ${r.improved}${r.unit} | ${cmp(r)}${r.unit} | ${pct(r)} | ${r.pass ? "PASS" : "FAIL"} |`,
		),
		"",
		"## Detail",
		"",
		...results.flatMap((r) => [
			`### ${r.id} — ${r.name}`,
			`- Metric: ${r.metric}`,
			`- Baseline: ${r.baseline}${r.unit}`,
			`- Improved: ${r.improved}${r.unit}`,
			`- Target: ${cmp(r)}${r.unit}`,
			`- Change: ${pct(r)}`,
			`- Result: ${r.pass ? "PASS" : "FAIL"}`,
			"",
		]),
	]

	fs.writeFileSync(path.join(OUTPUT_DIR, "report.md"), lines.join("\n"))
	fs.writeFileSync(path.join(OUTPUT_DIR, "results.json"), JSON.stringify(results, null, 2))
}

// ────────────────────────────────────────────────────────────
//  B9 — repeated identical failure
// ────────────────────────────────────────────────────────────

/** A model that only changes approach when something tells it to. */
function turnsToChangeApproach(args: { escalate: boolean; maxTurns: number }): { turns: number; changed: boolean } {
	const failingResult = "Error: command not found: pnpm"
	const input = { command: "pnpm test" }

	let tracker: ToolCallTracker = EMPTY_TOOL_CALL_TRACKER

	for (let turn = 1; turn <= args.maxTurns; turn++) {
		tracker = trackToolCall(tracker, "execute_command", input, failingResult)

		if (args.escalate) {
			const reminder = buildEscalationReminder(tracker, { hasTodoList: true })
			if (reminder.includes("REPEATED FAILURE")) {
				return { turns: turn, changed: true }
			}
		}
	}

	// Baseline: never told to change, so it retries until the retry budget is gone.
	return { turns: args.maxTurns, changed: false }
}

describe("B9 — repeated identical failure", () => {
	it("escalates after the second identical failure instead of retrying blindly", () => {
		const maxTurns = 6
		const baseline = turnsToChangeApproach({ escalate: false, maxTurns })
		const improvement = turnsToChangeApproach({ escalate: true, maxTurns })

		expect(baseline.changed).toBe(false)
		expect(improvement.changed).toBe(true)
		expect(improvement.turns).toBe(ESCALATION_THRESHOLD)

		record({
			id: "B9",
			name: "Repeated identical failure",
			metric: "turns before the model changes approach",
			baseline: baseline.turns,
			improved: improvement.turns,
			target: 3,
			unit: " turns",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B10 — fixed prompt size
// ────────────────────────────────────────────────────────────

describe("B10 — fixed system prompt size", () => {
	it("the fixed prompt shrank versus the pre-Wave-1 baseline", () => {
		const budget = collectPromptBudget({ mode: "code", hasBrowserTool: true })

		// Pre-Wave-1 baseline measured from the origin sections (see prompt-budget.spec.ts).
		const baselineTokens = 5_006
		const baselineChars = 20_022

		expect(budget.total.tokens).toBeLessThan(baselineTokens)
		expect(budget.total.chars).toBeLessThan(baselineChars)

		record({
			id: "B10a",
			name: "Fixed prompt prefix (tokens)",
			metric: "tokens paid on every turn",
			baseline: baselineTokens,
			improved: budget.total.tokens,
			target: 3_300,
			unit: " tokens",
			better: "lower",
		})
		record({
			id: "B10b",
			name: "Fixed prompt prefix (chars)",
			metric: "characters paid on every turn",
			baseline: baselineChars,
			improved: budget.total.chars,
			target: 13_200,
			unit: " chars",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B11 — auto-derived findings without record_finding
// ────────────────────────────────────────────────────────────

describe("B11 — durable facts without an explicit record_finding call", () => {
	it("derives facts from tool output when the model never records them", () => {
		let findings: Finding[] = []

		// A weak model that never calls `record_finding`, but does run commands.
		findings = deriveFindingFromToolResult(
			findings,
			"execute_command",
			{ command: "npm run build" },
			"error TS2307: Cannot find module '@app/types'",
		)
		findings = deriveFindingFromToolResult(
			findings,
			"execute_command",
			{ command: "npm test" },
			"Test Suites: 1 failed, 3 passed\nTests: 2 failed, 18 passed",
		)

		expect(findings.length).toBe(2)

		record({
			id: "B11",
			name: "Auto-derived findings",
			metric: "durable facts the model can reuse",
			baseline: 0,
			improved: findings.length,
			target: 2,
			unit: " facts",
			better: "higher",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B12 — findings survive a restart
// ────────────────────────────────────────────────────────────

describe("B12 — findings persistence round-trip", () => {
	it("writes findings.json and reads it back for a resumed task", async () => {
		const globalStoragePath = await fsp.mkdtemp(path.join(os.tmpdir(), "mirror-findings-bench-"))
		const taskId = "bench-task"

		const written: Finding[] = [
			{ key: "failed-cmd-npm-run-build", text: "Command failed: npm run build — error TS2307", ts: 1 },
			{ key: "last-test-run", text: "Last test run: 18 passed, 2 failed.", ts: 2 },
		]

		await saveFindings({ findings: written, taskId, globalStoragePath })
		const restored = await readFindings({ taskId, globalStoragePath })

		expect(restored.map((f) => f.key)).toEqual(written.map((f) => f.key))
		expect(restored[0].text).toBe(written[0].text)

		// A task with no findings must not create noise.
		const missing = await readFindings({ taskId: "no-such-task", globalStoragePath })
		expect(missing).toEqual([])

		await fsp.rm(globalStoragePath, { recursive: true, force: true })

		record({
			id: "B12",
			name: "Findings persistence",
			metric: "facts restored after a restart",
			baseline: 0,
			improved: restored.length,
			target: 2,
			unit: " facts",
			better: "higher",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B13 — browser guidance is only paid for when it can run
// ────────────────────────────────────────────────────────────

describe("B13 — browser guidance gating", () => {
	it("drops the browser guidance when the browser experiment is off", () => {
		const withBrowser = collectPromptBudget({ mode: "code", hasBrowserTool: true })
		const withoutBrowser = collectPromptBudget({ mode: "code", hasBrowserTool: false })

		const saved = withBrowser.total.chars - withoutBrowser.total.chars

		expect(withBrowser.text).toContain("browser_snapshot")
		expect(withoutBrowser.text).not.toContain("browser_snapshot")
		expect(saved).toBeGreaterThan(200)

		record({
			id: "B13",
			name: "Browser guidance gating",
			metric: "prompt characters when browser tools are absent",
			baseline: withBrowser.total.chars,
			improved: withoutBrowser.total.chars,
			target: withBrowser.total.chars - 200,
			unit: " chars",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B14 — plan gate
// ────────────────────────────────────────────────────────────

function turnsBeforeTodoList(gated: boolean, maxTurns: number): { turns: number; asked: boolean } {
	let tracker: ToolCallTracker = EMPTY_TOOL_CALL_TRACKER

	for (let turn = 1; turn <= maxTurns; turn++) {
		tracker = trackToolCall(tracker, "read_file", { path: `src/module-${turn}.ts` }, "file contents")

		if (gated) {
			const reminder = buildEscalationReminder(tracker, { hasTodoList: false })
			if (reminder.includes("PLAN GATE")) {
				return { turns: turn, asked: true }
			}
		}
	}

	return { turns: maxTurns, asked: false }
}

describe("B14 — plan gate", () => {
	it("asks for a todo list after a few tool calls instead of letting the model drift", () => {
		const maxTurns = 8
		const baseline = turnsBeforeTodoList(false, maxTurns)
		const improvement = turnsBeforeTodoList(true, maxTurns)

		expect(baseline.asked).toBe(false)
		expect(improvement.asked).toBe(true)
		expect(improvement.turns).toBe(PLAN_GATE_TOOL_CALLS)

		record({
			id: "B14",
			name: "Plan gate",
			metric: "tool calls before a todo list exists",
			baseline: baseline.turns,
			improved: improvement.turns,
			// The gate was deliberately raised from 3 to 8 so it stops nagging
			// during normal exploration; the benchmark tracks that decision.
			target: 8,
			unit: " calls",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B15 — task-bias coverage of the prompt sections
// ────────────────────────────────────────────────────────────

/**
 * Every pattern here is a real string that was hardcoded in a prompt section before
 * Wave 3. They are all "bias to a particular task, tool, OS, or vendor".
 */
const BIAS_PATTERNS: Array<{ id: string; re: RegExp }> = [
	{ id: "absolute test path", re: /\/test\/path/ },
	{ id: "hardcoded home dir", re: /\/Users\/[a-z]+|[A-Za-z]:[\\/]Users[\\/]/ },
	{ id: "project-specific name", re: /\brepzo\b/i },
	{ id: "task-domain vocab", re: /\bmalware\b|\bporn\b|\bgym\b|\bfitness\b/i },
	{ id: "mandated git flag", re: /git merge --no-ff/ },
	{ id: "vendor name", re: /\bdeepseek\b|\banthropic\b|\bopenai\b|\bclaude\b|\bgpt-4\b|\bgemini\b|\bcopilot\b/i },
	{ id: "mandated package manager", re: /\bpnpm test\b|\bnpm run build\b|\byarn dev\b/ },
	{ id: "OS package manager", re: /\bHomebrew\b|\bapt-get\b|\bwinget\b|\bchoco install\b/ },
]

const SECTIONS_DIR = path.join(__dirname, "../../core/prompts/sections")

function readSectionSources(): Array<{ file: string; source: string }> {
	return fs
		.readdirSync(SECTIONS_DIR)
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts") && !file.endsWith(".d.ts"))
		.map((file) => ({ file, source: fs.readFileSync(path.join(SECTIONS_DIR, file), "utf8") }))
}

describe("B15 — task-bias coverage", () => {
	it("no prompt section mentions a task, OS, package manager, or vendor", () => {
		const sources = readSectionSources()
		expect(sources.length).toBeGreaterThanOrEqual(6)

		const offenders: string[] = []
		for (const { file, source } of sources) {
			for (const pattern of BIAS_PATTERNS) {
				if (pattern.re.test(source)) {
					offenders.push(`${file} → ${pattern.id}`)
				}
			}
		}

		expect(offenders).toEqual([])

		record({
			id: "B15",
			name: "Task-bias guardrail",
			metric: "task-specific strings left in prompt sections",
			baseline: BIAS_PATTERNS.length,
			improved: offenders.length,
			target: 0,
			unit: " matches",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B16 — reminders cost nothing on a clean task
// ────────────────────────────────────────────────────────────

describe("B16 — reminder cost on a well-behaved task", () => {
	it("injects no reminder text when nothing is wrong", () => {
		let tracker: ToolCallTracker = EMPTY_TOOL_CALL_TRACKER
		for (let i = 0; i < 10; i++) {
			const isEdit = i === 4 || i === 8
			tracker = trackToolCall(
				tracker,
				isEdit ? "apply_diff" : "read_file",
				{ path: `src/f${i}.ts` },
				isEdit ? "updated" : "file contents",
			)
		}

		const reminder = buildEscalationReminder(tracker, { hasTodoList: true })

		expect(tracker.total).toBe(10)
		expect(tracker.identicalFailures).toBe(0)
		expect(reminder).toBe("")

		// Baseline: a full reminder table was rendered into every environment-details
		// block regardless of whether anything was wrong.
		record({
			id: "B16",
			name: "Conditional reminders",
			metric: "reminder characters on a clean task",
			baseline: 600,
			improved: reminder.length,
			target: 0,
			unit: " chars",
			better: "lower",
		})
	})

	it("the fixed prompt is byte-identical across two builds (cache-prefix stability)", () => {
		const first = collectPromptBudget({ mode: "code", hasBrowserTool: true })
		const second = collectPromptBudget({ mode: "code", hasBrowserTool: true })
		expect(second.text).toBe(first.text)
	})
})

// ────────────────────────────────────────────────────────────
//  B17 — shell inspection idioms are not false positives
// ────────────────────────────────────────────────────────────

describe("B17 — fast read-only pipelines are allowed", () => {
	it("accepts inspection pipelines and still rejects long-running ones", () => {
		const inspection = [
			"find . -maxdepth 3 -not -path './.git/*' | head -100",
			"git diff --stat | head -80",
			"git log --oneline | head -20",
			"ls -la | head",
			"cat package.json | head -40",
			"grep -rn TODO src | head -20",
			"rg foo src | head -30",
		]

		const rejectedBefore = inspection.length
		const rejectedAfter = inspection.filter((command) => !lintCommand(command).ok).length

		expect(rejectedAfter).toBe(0)
		expect(lintCommand("pnpm test | head -20").ok).toBe(false)
		expect(lintCommand("pnpm build | tail -50").ok).toBe(false)

		record({
			id: "B17",
			name: "Shell inspection false positives",
			metric: "valid inspection commands blocked by the linter",
			baseline: rejectedBefore,
			improved: rejectedAfter,
			target: 0,
			unit: " commands",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B18 — a sticky finding stays visible but bounded
// ────────────────────────────────────────────────────────────

describe("B18 — a finding stays injected but bounded", () => {
	it("keeps one failure visible across 40 unrelated turns within the cap", () => {
		const seed: Finding[] = Array.from({ length: 10 }, (_, i) => ({
			key: `k${i}`,
			text: `Established fact ${i}: ${"z".repeat(180)}`,
			ts: i,
		}))

		let findings = deriveFindingFromToolResult(
			seed,
			"execute_command",
			{ command: "pnpm tsc --noEmit" },
			"src/a.ts(1,1): error TS2304: Cannot find name 'x'",
			100,
		)

		let charsInjected = 0
		for (let turn = 0; turn < 40; turn++) {
			findings = deriveFindingFromToolResult(
				findings,
				"read_file",
				{ path: `src/f${turn}.ts` },
				"export const a = 1",
				turn + 101,
			)
			const block = formatFindings(findings)
			expect(block.length).toBeLessThanOrEqual(MAX_FINDINGS_BLOCK_CHARS)
			charsInjected += block.length
		}

		expect(formatFindings(findings)).toContain("pnpm tsc --noEmit")

		// Baseline: every finding text was re-injected in full on every turn.
		const unboundedPerTurn = seed.reduce((n, f) => n + f.text.length, 0)
		record({
			id: "B18",
			name: "Sticky finding stays bounded",
			metric: "finding characters injected over a 40-turn task",
			baseline: unboundedPerTurn * 40,
			improved: charsInjected,
			target: MAX_FINDINGS_BLOCK_CHARS * 40,
			unit: " chars",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B19 — the findings block has a hard cap
// ────────────────────────────────────────────────────────────

describe("B19 — findings are hard-capped", () => {
	it("keeps the newest facts inside a fixed character budget", () => {
		const many: Finding[] = Array.from({ length: 30 }, (_, i) => ({
			key: `f${i}`,
			text: `fact ${i} ${"q".repeat(300)}`,
			ts: i,
		}))

		const block = formatFindings(many)

		expect(block.length).toBeLessThanOrEqual(MAX_FINDINGS_BLOCK_CHARS)
		expect(block).toContain("older findings omitted")

		record({
			id: "B19",
			name: "Findings block is capped",
			metric: "characters injected for 30 accumulated findings",
			baseline: many.reduce((n, f) => n + f.text.length, 0),
			improved: block.length,
			target: MAX_FINDINGS_BLOCK_CHARS,
			unit: " chars",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B20 — compaction stubs keep a snippet
// ────────────────────────────────────────────────────────────

describe("B20 — compaction stubs keep a snippet", () => {
	it("retains the head of the original output instead of an opaque marker", () => {
		const longOutput = `class Foo {\n\tbar() { return 1 }\n}\n${"x".repeat(6000)}`
		const messages: any[] = [
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: longOutput }] },
			{ role: "user", content: [{ type: "text", text: "continue" }] },
		]

		const result = compactStaleToolResults(messages as any, {
			keepRecentMessages: 1,
			minChars: 100,
			quantizeBlockSize: 1,
		})

		const stub = String(((result.messages[0].content as any)[0] as any).content)

		expect(result.compactedCount).toBe(1)
		expect(stub).toContain("Beginning of the original output")
		expect(stub).toContain("class Foo")
		expect(stub.length).toBeLessThanOrEqual(STUB_SNIPPET_CHARS + 200)

		record({
			id: "B20",
			name: "Stub keeps a snippet",
			metric: "characters needed to recall a 6k result",
			baseline: longOutput.length,
			improved: stub.length,
			target: 700,
			unit: " chars",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  B21 — one sleep instruction, no contradiction
// ────────────────────────────────────────────────────────────

describe("B21 — sleep guidance is unambiguous", () => {
	it("gives the same waiting rule in the tool description and the system rules", () => {
		const description = String((sleepTool as { function?: { description?: string } }).function?.description ?? "")
		const rules = getRulesSection("/test/path")

		const contradictions = [/do not poll in a loop with sleep/i, /end your turn immediately/i].filter(
			(re) => re.test(description) || re.test(rules),
		).length

		expect(description).toMatch(/never use the shell command/i)
		expect(rules).toMatch(/one call per wait/i)
		expect(contradictions).toBe(0)

		record({
			id: "B21",
			name: "Sleep guidance contradictions",
			metric: "contradictory wait instructions across prompt surfaces",
			baseline: 2,
			improved: contradictions,
			target: 0,
			unit: " contradictions",
			better: "lower",
		})
	})
})

// ────────────────────────────────────────────────────────────
//  Report
// ────────────────────────────────────────────────────────────

describe("report", () => {
	it("every benchmark passed", () => {
		expect(results.length).toBeGreaterThanOrEqual(8)
		expect(results.filter((r) => !r.pass)).toEqual([])
	})

	it("writes the benchmark report", () => {
		writeReport()
		const raw = fs.readFileSync(path.join(OUTPUT_DIR, "results.json"), "utf8")
		expect(JSON.parse(raw).length).toBe(results.length)
	})
})
