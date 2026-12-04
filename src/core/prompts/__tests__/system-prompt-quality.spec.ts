import { describe, expect, it } from "vitest"
import { getRulesSection } from "../sections/rules"
import { getToolUseGuidelinesSection } from "../sections/tool-use-guidelines"

describe("system prompt quality guardrails", () => {
	it("enforces end-to-end UI and data parity before completion", () => {
		const rules = getRulesSection("/workspace")
		expect(rules).toContain("Before marking a phase or feature `completed`")
		expect(rules).toContain("do NOT treat backend endpoints alone as complete")
		expect(rules).toContain("verify empty states, forms, and error handling")
		expect(rules).toContain("cross-check dry-run counts and filter predicates")
	})

	it("guides read_file indentation 1-indexed anchor_line and single-range reads", () => {
		const rules = getRulesSection("/workspace")
		expect(rules).toContain("`anchor_line` is always 1-indexed (>= 1)")
		expect(rules).toContain("Read one sufficient line range")
	})

	it("guides fast browser verification with browser_snapshot and browser_actions over screenshot spam", () => {
		const guidelines = getToolUseGuidelinesSection()
		expect(guidelines).toContain("`browser_snapshot` and `browser_actions`")
		expect(guidelines).toContain("reserve `browser_screenshot` for visual layout checks")
	})
})
