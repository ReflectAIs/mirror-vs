/**
 * Prompt budget guard.
 *
 * Recorded on this build: 13,002 chars / 3,251 tokens without a skills block and
 * 13,078 / 3,270 with one. Before the harness work the same sections rendered
 * roughly 17,700 chars (~4,400 tokens), because the prompt source shrank by
 * 4,691 bytes in `src/core/prompts`.
 *
 * The caps below are deliberately tight to catch silent prompt growth: a new
 * paragraph of instructions costs every turn of every session.
 */

import { describe, expect, it } from "vitest"

import { budgetRows, collectPromptBudget } from "../sandbox/prompt-budget"

const MAX_TOTAL_CHARS = 13_400
const MAX_TOTAL_TOKENS = 3_350
const MAX_RULES_CHARS = 6_600

describe("base prompt budget", () => {
	it("stays within the recorded budget", () => {
		const budget = collectPromptBudget()
		expect(budget.total.chars).toBeLessThanOrEqual(MAX_TOTAL_CHARS)
		expect(budget.total.tokens).toBeLessThanOrEqual(MAX_TOTAL_TOKENS)
	})

	it("does not let the rules section regrow", () => {
		const budget = collectPromptBudget()
		expect(budget.sections.rules.chars).toBeLessThanOrEqual(MAX_RULES_CHARS)
	})

	it("keeps every section measurable", () => {
		const rows = budgetRows(collectPromptBudget())
		expect(rows.length).toBeGreaterThanOrEqual(8)
		for (const row of rows) {
			expect(row.chars).toBeGreaterThan(0)
		}
	})

	it("charges only the advertised skills block for skills", () => {
		const withoutSkills = collectPromptBudget()
		const withSkills = collectPromptBudget({
			skillsSection: "<available_skills>\n  <skill><name>example</name></skill>\n</available_skills>",
		})
		expect(withSkills.total.chars - withoutSkills.total.chars).toBeLessThanOrEqual(100)
	})
})
