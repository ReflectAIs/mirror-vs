/**
 * B10 — Fixed prompt budget per mode.
 *
 * The system prompt is re-sent on every turn, so its size is a recurring cost.
 * This suite measures it section by section, writes a machine-readable baseline,
 * and fails when a section grows past its cap.
 *
 * Caps are deliberately tight-but-loose: they are set slightly above today's
 * measured values so refactors cannot silently add prose, while Wave 1 reductions
 * can only move the numbers down.
 */

import fs from "fs"
import path from "path"

import { describe, expect, it } from "vitest"

import { budgetRows, collectPromptBudget, type PromptBudget } from "./prompt-budget"

/**
 * Char caps per section. Lowering these is the point; raising them needs a reason.
 *
 * Baseline before Wave 1 (2026-12-10, code mode): 20,022 chars / 5,006 tokens total.
 *   rules 12,007 | toolUseGuidelines 2,179 | modes 2,259 | systemInfo 1,733 | capabilities 785
 * After Wave 1 (rules dedupe, system-info trim, modes/capabilities gating):
 *   12,880 chars / 3,220 tokens — rules 6,286 | toolUseGuidelines 2,179 | modes 1,975 |
 *   systemInfo 693 | capabilities 688.
 * These caps are "do not grow" fences: lower them when a reduction lands, and never
 * raise one without a recorded reason.
 */
const SECTION_CHAR_CAPS: Record<string, number> = {
	markdownFormatting: 400,
	toolUse: 400,
	toolUseGuidelines: 2_300,
	capabilities: 750,
	modes: 2_100,
	rules: 6_400,
	objective: 400,
	systemInfo: 800,
}

const TOTAL_TOKEN_CAP = 3_300

const OUTPUT_DIR = path.resolve(__dirname, "output", "prompt-budget")

function persist(name: string, budget: PromptBudget): void {
	fs.mkdirSync(OUTPUT_DIR, { recursive: true })
	fs.writeFileSync(
		path.join(OUTPUT_DIR, `${name}.json`),
		JSON.stringify({ mode: budget.mode, total: budget.total, sections: budget.sections }, null, 2),
	)
}

describe("B10 — fixed system prompt budget", () => {
	it("measures every section for the code mode", () => {
		const budget = collectPromptBudget({ mode: "code", cwd: "/workspace/project" })

		// eslint-disable-next-line no-console
		console.table(budgetRows(budget))
		persist("code", budget)

		for (const [section, measurement] of Object.entries(budget.sections)) {
			expect(measurement.chars, `${section} should not be empty`).toBeGreaterThan(0)
		}

		expect(budget.total.tokens).toBeLessThan(TOTAL_TOKEN_CAP)
	})

	it("keeps each section under its declared cap", () => {
		const budget = collectPromptBudget({ mode: "code", cwd: "/workspace/project" })

		for (const [section, cap] of Object.entries(SECTION_CHAR_CAPS)) {
			const actual = budget.sections[section]
			expect(actual, `missing section: ${section}`).toBeDefined()
			expect(actual.chars, `${section} exceeded its budget (${actual.chars} > ${cap} chars)`).toBeLessThanOrEqual(
				cap,
			)
		}
	})

	it("is deterministic across builds (prompt-cache prefix stability)", () => {
		const first = collectPromptBudget({ mode: "code", cwd: "/workspace/project" })
		const second = collectPromptBudget({ mode: "code", cwd: "/workspace/project" })
		expect(second.text).toBe(first.text)
		expect(second.total).toEqual(first.total)
	})

	it("drops the browser guidance when the browser experiment is off", () => {
		const withBrowser = collectPromptBudget({ hasBrowserTool: true })
		const withoutBrowser = collectPromptBudget({ hasBrowserTool: false })

		expect(withBrowser.text).toContain("browser_snapshot")
		expect(withoutBrowser.text).not.toContain("browser_snapshot")
		expect(withBrowser.total.chars - withoutBrowser.total.chars).toBeGreaterThan(200)
	})

	it("renders a stable budget for every built-in mode", () => {
		const slugs = ["code", "architect", "ask", "debug", "orchestrator", "browser-tester"]
		for (const slug of slugs) {
			const budget = collectPromptBudget({ mode: slug, cwd: "/workspace/project" })
			persist(slug, budget)
			expect(budget.total.chars, `${slug} prompt should be measurable`).toBeGreaterThan(0)
		}
	})
})
