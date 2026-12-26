import { describe, it, expect } from "vitest"

import {
	lintCommand,
	flagValue,
	looksLikePath,
	looksLikeInlineCode,
	buildLintRuleSet,
	DEFAULT_ARGUMENT_LINT_RULES,
} from "../argumentLinter"

describe("argumentLinter", () => {
	describe("looksLikePath", () => {
		it("detects relative paths", () => {
			expect(looksLikePath("./scripts/clean.py")).toBe(true)
		})

		it("detects bare filenames with an extension", () => {
			expect(looksLikePath("clean.js")).toBe(true)
		})

		it("detects Windows paths", () => {
			expect(looksLikePath("C:\\tools\\clean.py")).toBe(true)
		})

		it("rejects inline code", () => {
			expect(looksLikePath("return filename")).toBe(false)
		})
	})

	describe("looksLikeInlineCode", () => {
		it("detects a return statement", () => {
			expect(looksLikeInlineCode("return filename")).toBe(true)
		})

		it("detects a lambda", () => {
			expect(looksLikeInlineCode("lambda x: x")).toBe(true)
		})

		it("rejects a bare path", () => {
			expect(looksLikeInlineCode("./clean.py")).toBe(false)
		})
	})

	describe("flagValue", () => {
		it("reads a space-separated value", () => {
			expect(flagValue("cmd --flag value", "--flag")).toBe("value")
		})

		it("reads an = separated value", () => {
			expect(flagValue("cmd --flag=value", "--flag")).toBe("value")
		})

		it("reads a quoted value", () => {
			expect(flagValue("cmd --flag 'return x'", "--flag")).toBe("return x")
		})

		it("returns undefined when the flag is absent", () => {
			expect(flagValue("cmd", "--flag")).toBeUndefined()
		})
	})

	describe("lintCommand", () => {
		it("flags an inline-expression flag given a file path", () => {
			const r = lintCommand("tool --filename-callback ./scripts/clean.py")
			expect(r.ok).toBe(false)
			expect(r.violations[0].ruleId).toBe("inline-expression-given-path")
		})

		it("allows an inline-expression flag given inline code", () => {
			const r = lintCommand("tool --filename-callback 'return filename'")
			expect(r.ok).toBe(true)
		})

		it("flags a long command piped into tail", () => {
			const r = lintCommand("long-command | tail -30")
			expect(r.ok).toBe(false)
			expect(r.violations.some((v) => v.ruleId === "long-command-piped-to-tail")).toBe(true)
		})

		it("allows tail -f", () => {
			expect(lintCommand("app | tail -f").ok).toBe(true)
		})

		it("allows a pipeline without tail/head", () => {
			expect(lintCommand("cat f | grep x").ok).toBe(true)
		})

		it("allows reading a redirected file piped to head", () => {
			expect(lintCommand("cat /tmp/build-out.txt | head -40").ok).toBe(true)
		})

		it("allows grep piped to head, including after a cd prefix", () => {
			expect(lintCommand("grep -n foo src/a.ts | head -3").ok).toBe(true)
			expect(lintCommand("cd src && grep -n foo a.ts | head -3").ok).toBe(true)
		})

		it("still blocks a build/test command piped to head", () => {
			expect(lintCommand("npm run build | head -20").ok).toBe(false)
			expect(lintCommand("cd src && pnpm test | tail -30").ok).toBe(false)
		})

		it("respects disabled rules", () => {
			const r = lintCommand("tool --filename-callback ./clean.py", { disabled: ["inline-expression-given-path"] })
			expect(r.ok).toBe(true)
		})

		it("supports a custom rule", () => {
			const r = lintCommand("cmd --bad", {
				extra: [
					{
						id: "no-bad-flag",
						message: "The --bad flag is not allowed.",
						check: (c) => (c.includes("--bad") ? "no-bad-flag" : null),
					},
				],
			})
			expect(r.ok).toBe(false)
			expect(r.violations[0].ruleId).toBe("no-bad-flag")
		})

		it("buildLintRuleSet excludes disabled defaults", () => {
			const rules = buildLintRuleSet({ disabled: ["long-command-piped-to-tail"] })
			expect(rules.length).toBe(DEFAULT_ARGUMENT_LINT_RULES.length - 1)
		})
	})
})
