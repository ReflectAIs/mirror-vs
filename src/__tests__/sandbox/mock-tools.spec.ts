import { describe, it, expect } from "vitest"
import { executeTool, createSandboxProject, cleanupSandbox } from "./mock-tools"

/**
 * The sandbox mock tools are the product's stand-in for file edits. A `$`-sequence
 * in a replacement string (e.g. a template literal `$${values.length}`) must be
 * written literally; String.replace(search, replace) silently collapses `$$` to `$`
 * and corrupts the file, which then breaks the next SEARCH block.
 */
describe("sandbox mock tools preserve template-literal dollar sequences", () => {
	it("apply_diff writes `$${...}` verbatim", () => {
		const project = createSandboxProject({
			"src/a.js": "const x = 1\nconst y = 2\n",
		})
		try {
			const diff = [
				"<<<<<<< SEARCH",
				"const x = 1",
				"=======",
				"const x = `$${values.length}`",
				">>>>>>> REPLACE",
			].join("\n")
			const res = executeTool("apply_diff", { path: "src/a.js", diff }, project)
			expect(res.result).toContain("Applied 1 diff hunk")
			expect(project.files["src/a.js"]).toContain("const x = `$${values.length}`")
			expect(project.files["src/a.js"]).not.toContain("`${values.length}`")
		} finally {
			cleanupSandbox(project)
		}
	})

	it("edit_file writes `$${...}` verbatim", () => {
		const project = createSandboxProject({
			"src/a.js": "const x = 1\n",
		})
		try {
			const res = executeTool(
				"edit_file",
				{ path: "src/a.js", search: "const x = 1", replace: "const x = `$${values.length}`" },
				project,
			)
			expect(res.result).toContain("Applied 1 search/replace")
			expect(project.files["src/a.js"]).toContain("const x = `$${values.length}`")
		} finally {
			cleanupSandbox(project)
		}
	})
})

/**
 * Parity with DiffViewProvider.pushToolWriteResult(): the edit result must carry
 * evidence of the new state (the edited region with current line numbers), otherwise
 * the model verifies the edit by re-reading the file.
 */
describe("sandbox mock edit results include the edited region", () => {
	it("apply_diff returns the changed lines with their new line numbers", () => {
		const project = createSandboxProject({
			"src/a.js": "const a = 1\nconst b = 2\nconst c = 3\n",
		})
		try {
			const diff = ["<<<<<<< SEARCH", "const b = 2", "=======", "const b = 22", ">>>>>>> REPLACE"].join("\n")
			const res = executeTool("apply_diff", { path: "src/a.js", diff }, project)
			expect(res.result).toContain("Edited region of 'src/a.js'")
			expect(res.result).toContain("2 | const b = 22")
		} finally {
			cleanupSandbox(project)
		}
	})

	it("search_files respects the requested directory", () => {
		const project = createSandboxProject({
			"src/modules/alpha.js": "function normalizeKey() {}\n",
			"src/utils/normalizeKey.js": "function normalizeKey() {}\n",
		})
		try {
			const res = executeTool("search_files", { path: "src/modules", regex: "normalizeKey" }, project)
			expect(res.result).toContain("src/modules/alpha.js")
			expect(res.result).not.toContain("src/utils/normalizeKey.js")
		} finally {
			cleanupSandbox(project)
		}
	})

	it("write_to_file returns the written lines with line numbers", () => {
		const project = createSandboxProject({})
		try {
			const res = executeTool("write_to_file", { path: "src/new.js", content: "line one\nline two\n" }, project)
			expect(res.result).toContain("Edited region of 'src/new.js'")
			expect(res.result).toContain("1 | line one")
			expect(res.result).toContain("2 | line two")
		} finally {
			cleanupSandbox(project)
		}
	})

	it("execute_command reports a real result for `node <test file>`", () => {
		// Regression: `node test/invoice.test.js` fell through to the generic "Simulated output"
		// stub, so the model re-ran the same check with another command and burned a turn.
		const project = createSandboxProject({ "test/invoice.test.js": "console.log('ok')\n" })
		try {
			const res = executeTool("execute_command", { command: "node test/invoice.test.js" }, project)
			expect(res.result).toBe("All tests passed.")
			expect(res.result).not.toContain("Simulated output")
		} finally {
			cleanupSandbox(project)
		}
	})
})
