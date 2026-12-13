/**
 * G8 — bias lint.
 *
 * The system prompt is shipped to every developer, for every task, through every
 * model. If a concrete path, repo name, language, framework, vendor, or OS leaks
 * into a prompt section, the prompt is subtly wrong for everyone else and the model
 * spends turns chasing a rule that does not apply.
 *
 * This test is a hard fence: it fails on the specific classes of task bias that
 * have actually appeared in this codebase's history.
 */

import * as fs from "fs"
import * as path from "path"

const SECTIONS_DIR = path.join(__dirname, "..", "..", "core", "prompts", "sections")

interface BannedPattern {
	pattern: RegExp
	reason: string
}

const BANNED: BannedPattern[] = [
	{ pattern: /\/test\/path/, reason: "literal example path from the template that shipped to users" },
	{ pattern: /\/Users\/[a-z]+|C:\\\\Users\\\\/, reason: "a specific developer's home directory" },
	{ pattern: /\brepzo\b/i, reason: "a specific private project name" },
	{ pattern: /\bmalware\b|\bporn\b|\bgym\b|\bfitness\b/i, reason: "a specific task domain" },
	{ pattern: /git merge --no-ff/, reason: "a mandated git style that many repos do not use" },
	{
		pattern: /\bdeepseek\b|\banthropic\b|\bopenai\b|\bclaude\b|\bgpt-4\b|\bgemini\b/i,
		reason: "vendor bias in prompt prose",
	},
	{ pattern: /\bpnpm test\b|\bnpm run build\b|\byarn dev\b/, reason: "a mandated package manager or script" },
	{ pattern: /\bHomebrew\b|\bapt-get\b|\bwinget\b/, reason: "a mandated OS package manager" },
]

function readSectionSources(): { file: string; source: string }[] {
	return fs
		.readdirSync(SECTIONS_DIR)
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts"))
		.map((file) => ({ file, source: fs.readFileSync(path.join(SECTIONS_DIR, file), "utf8") }))
}

describe("G8 — prompt sections carry no task, vendor, or environment bias", () => {
	const sources = readSectionSources()

	it("has sections to lint", () => {
		expect(sources.length).toBeGreaterThan(5)
	})

	for (const { pattern, reason } of BANNED) {
		it(`no section matches ${pattern} (${reason})`, () => {
			const offenders = sources.filter(({ source }) => pattern.test(source)).map(({ file }) => file)
			expect(offenders).toEqual([])
		})
	}

	it("every section is a function that returns a string (no frozen one-shot content)", () => {
		// index.ts is the barrel file, not a section.
		for (const { file, source } of sources.filter(({ file }) => file !== "index.ts")) {
			expect(source, file).toMatch(/export (async )?function /)
		}
	})
})
