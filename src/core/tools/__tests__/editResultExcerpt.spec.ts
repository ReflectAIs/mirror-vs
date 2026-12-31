import { describe, it, expect } from "vitest"
import { buildEditedLinesExcerpt, checkEditedSyntax, formatEditedLinesExcerpt } from "../helpers/editResultExcerpt"

describe("editResultExcerpt", () => {
	it("returns undefined when there is no new content", () => {
		expect(buildEditedLinesExcerpt("a", undefined)).toBeUndefined()
	})

	it("shows the head of a newly created file with line numbers", () => {
		const content = "line1\nline2\nline3\n"
		const excerpt = buildEditedLinesExcerpt("", content, { path: "src/new.ts" })
		expect(excerpt).toBeDefined()
		expect(excerpt!.text).toContain("1 | line1")
		expect(excerpt!.text).toContain("3 | line3")
		expect(excerpt!.text).toContain("src/new.ts")
		expect(excerpt!.totalLines).toBe(3)
	})

	it("shows the edited region with the file's CURRENT line numbers", () => {
		const original = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n")
		const updated = ["a", "b", "c", "d", "E", "F", "g", "h", "i", "j"].join("\n")
		const excerpt = buildEditedLinesExcerpt(original, updated, { path: "src/x.ts" })
		expect(excerpt).toBeDefined()
		// e/f became E/F at lines 5-6, with 3 lines of context around them.
		expect(excerpt!.text).toContain("5 | E")
		expect(excerpt!.text).toContain("6 | F")
		expect(excerpt!.startLine).toBeLessThanOrEqual(5)
		expect(excerpt!.endLine).toBeGreaterThanOrEqual(6)
		expect(excerpt!.totalLines).toBe(10)
	})

	it("reports new line numbers after a line is inserted (shifted region)", () => {
		const original = ["one", "two", "three", "four", "five"].join("\n")
		const updated = ["one", "inserted", "two", "three", "four", "five"].join("\n")
		const excerpt = buildEditedLinesExcerpt(original, updated, { path: "src/shift.ts" })
		expect(excerpt!.text).toContain("2 | inserted")
		expect(excerpt!.text).toContain("3 | two")
		expect(excerpt!.totalLines).toBe(6)
	})

	it("caps the excerpt at maxLines", () => {
		const original = Array.from({ length: 200 }, (_, i) => `old-${i}`).join("\n")
		const updated = Array.from({ length: 200 }, (_, i) => `new-${i}`).join("\n")
		const excerpt = buildEditedLinesExcerpt(original, updated, { maxLines: 10 })
		expect(excerpt!.text.split("\n").length).toBeLessThanOrEqual(11)
	})

	it("still shows evidence when the content is unchanged", () => {
		const same = "a\nb\nc"
		const excerpt = buildEditedLinesExcerpt(same, same)
		expect(excerpt).toBeDefined()
		expect(excerpt!.text).toContain("1 | a")
	})

	it("grows the excerpt to the enclosing function so the edit is verifiable in context", () => {
		// Regression: a ±3-line window around an edited conditions array hid the SQL template
		// below it, so the model spent a turn re-reading the file to confirm consistency.
		const body = [
			"async function exportRegionRows(db, query) {",
			"\tconst conditions = [",
			'\t\t"created_at >= $1",',
			"\t]",
			"\tconst values = [start, end]",
			"",
			"\tconst sql = `",
			"\t\tSELECT * FROM t WHERE ${conditions.join(' AND ')}",
			"\t\tLIMIT $4",
			"\t`",
			"\treturn db.query(sql, values)",
			"}",
			"",
			"module.exports = { exportRegionRows }",
		].join("\n")
		const updated = body.replace('\t\t"created_at >= $1",', '\t\t"created_at >= $1",\n\t\t"deleted_at IS NULL",')
		const excerpt = buildEditedLinesExcerpt(body, updated, { path: "server/svc.js" })
		expect(excerpt).toBeDefined()
		expect(excerpt!.text).toContain("async function exportRegionRows")
		expect(excerpt!.text).toContain("LIMIT $4")
		expect(excerpt!.text).toContain("deleted_at IS NULL")
		expect(excerpt!.startLine).toBe(1)
	})

	it("includes the whole file when the file is small enough to fit in one turn", () => {
		// Regression: after an edit the model re-read a 66-line file to write a test against it,
		// spending a whole round-trip for content the edit result could have carried.
		const original = Array.from({ length: 60 }, (_, i) => `const v${i} = ${i}`).join("\n")
		const updated = original.replace("const v0 = 0", "const v0 = 42")
		const excerpt = buildEditedLinesExcerpt(original, updated, { path: "src/small.js" })
		expect(excerpt).toBeDefined()
		expect(excerpt!.text).toContain("1 | const v0 = 42")
		expect(excerpt!.text).toContain("60 | const v59 = 59")
		expect(excerpt!.startLine).toBe(1)
		expect(excerpt!.endLine).toBe(60)
	})

	it("shows EVERY edited region when a single edit touches two distant places", () => {
		// Regression: apply_diff reporting 2 hunks showed only the first region, so the model
		// re-read the file to find out what the second hunk changed.
		// The fixture must exceed SMALL_FILE_FULL_EXCERPT_LINES so the multi-region path runs.
		const filler = Array.from({ length: 160 }, (_, i) => `const pad${i} = ${i}`)
		const original = ["const { a } = require('./a')", ...filler, "function two() {", "\treturn 2", "}"].join("\n")
		const updated = ["const { a, b } = require('./a')", ...filler, "function two() {", "\treturn b()", "}"].join(
			"\n",
		)
		const excerpt = buildEditedLinesExcerpt(original, updated, { path: "src/x.js", maxLines: 12 })
		expect(excerpt).toBeDefined()
		expect(excerpt!.text).toContain("const { a, b } = require('./a')")
		expect(excerpt!.text).toContain("return b()")
		expect(excerpt!.text).toContain("Also edited")
	})

	it("formatEditedLinesExcerpt returns a string", () => {
		expect(formatEditedLinesExcerpt("a\nb", "a\nB")).toContain("2 | B")
		expect(formatEditedLinesExcerpt(undefined, undefined)).toBe("")
	})

	it("checkEditedSyntax flags broken JSON and unbalanced braces while ignoring strings/comments", () => {
		expect(checkEditedSyntax('{"a": 1}', "config.json")).toBeUndefined()
		expect(checkEditedSyntax('{"a": 1,}', "config.json")).toBeDefined()

		const validJs = `
		// unmatched { in comment
		/* also } in block comment */
		const s = "({[";
		const t = \`hello } world\`;
		export function ok() { return [1, (2 + 3)] }
		`
		expect(checkEditedSyntax(validJs, "src/ok.ts")).toBeUndefined()

		expect(checkEditedSyntax("export function bad() {\n  return 1\n", "src/bad.ts")).toContain("Unclosed '{'")
		expect(checkEditedSyntax("const x = [1, 2)\n", "src/bad.js")).toContain("Unmatched ')'")

		// formatEditedLinesExcerpt surfaces the syntax error inline instead of "Applied cleanly"
		const formatted = formatEditedLinesExcerpt("function bad() {}", "function bad() {", { path: "src/bad.ts" })
		expect(formatted).toContain("SYNTAX ERROR")
		expect(formatted).not.toContain("Applied cleanly")

		// Regex literals with brackets/parens must not trigger false-positive syntax errors
		expect(checkEditedSyntax("const re = /^[^\\]()]+/;\n", "src/regex.ts")).toBeUndefined()

		// Pre-existing syntax quirk outside the edit must not be blamed on an unrelated edit
		const preExisting = "function old() {\n  const ok = 1\n"
		const editedUnrelated = "function old() {\n  const ok = 2\n"
		expect(formatEditedLinesExcerpt(preExisting, editedUnrelated, { path: "src/legacy.ts" })).toContain(
			"Applied cleanly",
		)
	})
})
