import { describe, it, expect } from "vitest"

import { summarizeSkillBody, extractSkillSection } from "../SkillsManager"

const SKILL_BODY = `# Malware Audit

Golden rule: never run a history rewrite without a verified bundle backup.
Golden rule: callbacks take inline code, never a file path.

## Step 1: Scan
Run scan_repo over all refs.

## Step 2: Identify
Collect blob hashes and the branches containing them.

## Step 3: Backup
Create a bundle and verify it.

## Step 4: Rewrite
Use rewrite_history, which dry-runs in a temp clone first.

## Step 5: Verify
Re-run scan_repo and confirm zero hits.

## Step 6: Push
Force-push only after verification.
`

describe("skill section loading", () => {
	describe("summarizeSkillBody", () => {
		it("keeps the golden rules preamble", () => {
			const { summary } = summarizeSkillBody(SKILL_BODY)
			expect(summary).toContain("never run a history rewrite without a verified bundle")
			expect(summary).toContain("callbacks take inline code")
		})

		it("returns a heading index (excluding the H1 title)", () => {
			const { index } = summarizeSkillBody(SKILL_BODY)
			expect(index).toEqual([
				"Step 1: Scan",
				"Step 2: Identify",
				"Step 3: Backup",
				"Step 4: Rewrite",
				"Step 5: Verify",
				"Step 6: Push",
			])
		})

		it("tells the model how to load a section", () => {
			const { summary } = summarizeSkillBody(SKILL_BODY)
			expect(summary).toContain('section="<heading>"')
		})

		it("is much smaller than the full body", () => {
			const { summary } = summarizeSkillBody(SKILL_BODY)
			expect(summary.length).toBeLessThan(SKILL_BODY.length)
		})

		it("truncates an oversized preamble", () => {
			const huge = "x".repeat(5000) + "\n\n## Step 1\nbody"
			const { summary } = summarizeSkillBody(huge)
			expect(summary).toContain("[preamble truncated]")
		})

		it("handles a body with no headings", () => {
			const { summary, index } = summarizeSkillBody("just some text")
			expect(index).toEqual([])
			expect(summary).toBe("just some text")
		})

		it("always includes a critical-rules section, even when it is not first", () => {
			const body = [
				"# Tool",
				"",
				"Intro text.",
				"",
				"## Step 1: Do a thing",
				"Some detail.",
				"",
				"## Golden Rules",
				"- Never run a destructive command without a backup.",
				"- Always verify before pushing.",
				"",
				"## Step 2: Do another thing",
				"More detail.",
			].join("\n")
			const { summary } = summarizeSkillBody(body)
			expect(summary).toContain("Never run a destructive command without a backup")
			expect(summary).toContain("Always verify before pushing")
		})

		it("includes a Safety section", () => {
			const body = "# T\n\nIntro.\n\n## Safety\n- Do not delete refs.\n\n## Step 1\nDetail."
			expect(summarizeSkillBody(body).summary).toContain("Do not delete refs")
		})

		it("includes a Critical Rules section", () => {
			const body = "# T\n\nIntro.\n\n## Critical Rules\n- Verify the backup first.\n\n## Step 1\nDetail."
			expect(summarizeSkillBody(body).summary).toContain("Verify the backup first")
		})

		it("does not duplicate a critical section that is already the preamble", () => {
			const body = "# T\n\n## Golden Rules\n- Rule one.\n\n## Step 1\nDetail."
			const { summary } = summarizeSkillBody(body)
			const occurrences = summary.split("Rule one").length - 1
			expect(occurrences).toBe(1)
		})
	})

	describe("extractSkillSection", () => {
		it("extracts a named section", () => {
			const section = extractSkillSection(SKILL_BODY, "Step 4: Rewrite")
			expect(section).toContain("Step 4: Rewrite")
			expect(section).toContain("dry-runs in a temp clone")
			expect(section).not.toContain("Step 5")
		})

		it("matches case-insensitively", () => {
			expect(extractSkillSection(SKILL_BODY, "step 3: backup")).toContain("Create a bundle")
		})

		it("matches by heading prefix", () => {
			expect(extractSkillSection(SKILL_BODY, "Step 6")).toContain("Force-push only after verification")
		})

		it("returns null for an unknown section", () => {
			expect(extractSkillSection(SKILL_BODY, "Step 99")).toBeNull()
		})

		it("includes nested subsections", () => {
			const body = "## A\nintro\n### A.1\ndetail\n## B\nother"
			const section = extractSkillSection(body, "A")
			expect(section).toContain("### A.1")
			expect(section).toContain("detail")
			expect(section).not.toContain("## B")
		})
	})
})
