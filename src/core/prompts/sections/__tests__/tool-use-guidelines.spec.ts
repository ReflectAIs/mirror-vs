import { getToolUseGuidelinesSection } from "../tool-use-guidelines"

describe("getToolUseGuidelinesSection", () => {
	it("should include tool selection guidelines", () => {
		const guidelines = getToolUseGuidelinesSection()

		expect(guidelines).toContain("## Tool Selection Guidelines")
		expect(guidelines).toContain("Read code:")
		expect(guidelines).toContain("Search code:")
		expect(guidelines).toContain("Edit code:")
		expect(guidelines).toContain("Web info:")
		expect(guidelines).toContain("Refresh context:")
	})

	it("should include truncation handling guidance", () => {
		const guidelines = getToolUseGuidelinesSection()

		expect(guidelines).toContain("Truncated files:")
		expect(guidelines).toContain("Truncated terminal output:")
		expect(guidelines).toContain("read_command_output")
	})

	it("should include batching rules", () => {
		const guidelines = getToolUseGuidelinesSection()

		expect(guidelines).toContain("## Batching Rules")
		expect(guidelines).toContain("should be batched in parallel")
		expect(guidelines).toContain("wait for background command callbacks before editing")
		expect(guidelines).toContain("verification scripts in a unique temporary path")
		expect(guidelines).toContain("preserve pre-existing user changes")
	})

	it("should include non-interactive execution guidance", () => {
		const guidelines = getToolUseGuidelinesSection()

		expect(guidelines).toContain("Non-interactive execution")
		expect(guidelines).toContain("--progress=plain")
	})

	it("omits the browser bullet when the mode has no browser tools", () => {
		const guidelines = getToolUseGuidelinesSection({ hasBrowserTool: false })

		expect(guidelines).not.toContain("browser_snapshot")
		expect(guidelines).not.toContain("browser_actions")
		expect(guidelines).toContain("## Batching Rules")
	})

	it("includes the browser bullet when the mode has browser tools", () => {
		const guidelines = getToolUseGuidelinesSection({ hasBrowserTool: true })

		expect(guidelines).toContain("browser_snapshot")
		expect(guidelines).toContain("reserve `browser_screenshot` for visual layout checks")
	})

	it("should not reference placeholder tool names or per-tool confirmation guidelines", () => {
		const guidelines = getToolUseGuidelinesSection()

		expect(guidelines).not.toContain("<actual_tool_name>")
		expect(guidelines).not.toContain("After each tool use, the user will respond with the result")
	})
})
