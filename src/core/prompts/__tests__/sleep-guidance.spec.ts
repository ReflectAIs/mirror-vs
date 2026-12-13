import sleepTool from "../tools/native-tools/sleep"
import { getRulesSection } from "../sections/rules"

describe("sleep guidance consistency", () => {
	const rules = getRulesSection("/test/path")
	const description = String((sleepTool as { function?: { description?: string } }).function?.description ?? "")

	it("describes the sleep tool as distinct from the shell command", () => {
		expect(description).toContain("`sleep` TOOL")
		expect(description).toMatch(/never use the shell command/i)
	})

	it("allows exactly one sleep tool call per wait in the system rules", () => {
		expect(rules).toMatch(/one call per wait/i)
		expect(rules).toMatch(/never the shell command/i)
	})

	it("does not repeat the old blanket prohibition that confused the model", () => {
		for (const text of [description, rules]) {
			expect(text).not.toMatch(/Do NOT poll in a loop with sleep/i)
		}
	})

	it("states that a more specific tool result takes precedence", () => {
		expect(rules).toMatch(/more specific than this section/i)
	})
})
