import { describe, expect, it } from "vitest"

import {
	MAX_FINDING_CHARS,
	MAX_FINDINGS,
	MAX_FINDINGS_BLOCK_CHARS,
	MAX_INJECTED_FINDING_CHARS,
	MAX_INJECTED_FINDINGS,
	deriveFindingFromToolResult,
	formatFindings,
	normalizeFindingKey,
	recordFinding,
	type Finding,
} from "../findings"

const NOW = 1_700_000_000_000

describe("findings scratchpad", () => {
	it("normalizes keys so near-duplicates collapse", () => {
		expect(normalizeFindingKey("  Customer Login Root Cause ")).toBe("customer-login-root-cause")
		expect(normalizeFindingKey("a/b__c")).toBe("a-b-c")
		expect(normalizeFindingKey("!!!")).toBe("")
	})

	it("records a finding and updates instead of duplicating on the same key", () => {
		let findings: Finding[] = []
		findings = recordFinding(findings, "stack", "Next.js 15 with pnpm", NOW)
		findings = recordFinding(findings, "STACK", "Next.js 15 with npm", NOW + 1)

		expect(findings).toHaveLength(1)
		expect(findings[0]).toMatchObject({ key: "stack", text: "Next.js 15 with npm", ts: NOW + 1 })
	})

	it("rejects empty keys and text", () => {
		const findings = recordFinding([], "  ", "text", NOW)
		expect(findings).toHaveLength(0)
		expect(recordFinding([], "key", "   ", NOW)).toHaveLength(0)
	})

	it("caps finding text length and retains the newest findings", () => {
		const longText = "x".repeat(MAX_FINDING_CHARS + 50)
		let findings = recordFinding([], "long", longText, NOW)
		expect(findings[0].text).toHaveLength(MAX_FINDING_CHARS)

		for (let i = 0; i < MAX_FINDINGS + 5; i++) {
			findings = recordFinding(findings, `k${i}`, `fact ${i}`, NOW + i)
		}
		expect(findings).toHaveLength(MAX_FINDINGS)
		expect(findings[findings.length - 1].key).toBe(`k${MAX_FINDINGS + 4}`)
	})

	it("formats a compact block and emits nothing when empty", () => {
		expect(formatFindings(undefined)).toBe("")
		expect(formatFindings([])).toBe("")

		const block = formatFindings([{ key: "a", text: "fact a", ts: NOW }])
		expect(block).toContain("do not re-derive")
		expect(block).toContain("- fact a")
	})
})

describe("deriveFindingFromToolResult", () => {
	it("records a failed command with the first error line", () => {
		const result = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "pnpm test" },
			"FAIL src/a.spec.ts\nError: Cannot find module 'zod'\nexit code 1",
			NOW,
		)

		expect(result).toHaveLength(1)
		expect(result[0].key).toBe("failed-cmd-pnpm-test")
		expect(result[0].text).toContain("pnpm test")
		expect(result[0].text).toContain("Cannot find module")
		expect(result[0].text).not.toContain("Fix the cause before rerunning")
		expect(result[0].text.length).toBeLessThanOrEqual(MAX_INJECTED_FINDING_CHARS)
	})

	it("does not record a successful command", () => {
		const result = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "ls -la" },
			"total 24\ndrwxr-xr-x  4 user  staff  128 Jan 1 00:00 src",
			NOW,
		)
		expect(result).toHaveLength(0)
	})

	it("summarizes the last test run for any runner", () => {
		expect(
			deriveFindingFromToolResult([], "execute_command", { command: "vitest run" }, "Tests  12 passed (12)", NOW),
		).toEqual([expect.objectContaining({ key: "last-test-run", text: "Last test run: 12 passed, 0 failed." })])

		expect(
			deriveFindingFromToolResult(
				[],
				"execute_command",
				{ command: "pytest" },
				"5 passed, 2 failed in 1.2s",
				NOW,
			),
		).toEqual([expect.objectContaining({ key: "last-test-run", text: "Last test run: 5 passed, 2 failed." })])
	})

	it("returns the same reference when nothing new is derived", () => {
		const existing: Finding[] = [{ key: "already", text: "known", ts: NOW - 1 }]
		const result = deriveFindingFromToolResult(existing, "read_file", { path: "a.ts" }, "const a = 1", NOW)
		expect(result).toBe(existing)
	})

	it("clears a recorded failure when the same command later succeeds", () => {
		const failed = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "pnpm tsc --noEmit" },
			"src/a.ts(1,1): error TS2304: Cannot find name 'x'",
			NOW,
		)
		expect(failed).toHaveLength(1)

		const cleared = deriveFindingFromToolResult(
			failed,
			"execute_command",
			{ command: "pnpm tsc --noEmit" },
			"No errors found.",
			NOW + 1,
		)
		expect(cleared).toHaveLength(0)
	})

	it("does not record a pre-flight linter rejection as a durable finding", () => {
		const result = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "ls -la | head -20" },
			"A long-running command is piped into tail/head, which buffers all output and hides the exit code",
			NOW,
		)
		expect(result).toHaveLength(0)
	})

	it("does not record a command that exited 0 even when its output mentions error", () => {
		const result = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "cat .gitignore" },
			"node_modules\nyarn-error.log*\nExit code: 0",
			NOW,
		)
		expect(result).toHaveLength(0)
	})

	it("records a command that exited non-zero even without an error word", () => {
		const result = deriveFindingFromToolResult([], "execute_command", { command: "make" }, "Exit code: 2", NOW)
		expect(result).toHaveLength(1)
		expect(result[0].text).toContain("make")
	})

	it("never throws on hostile or empty results", () => {
		expect(() => deriveFindingFromToolResult([], "execute_command", undefined, "", NOW)).not.toThrow()
		expect(() =>
			deriveFindingFromToolResult([], "execute_command", { command: "x" }, "😀".repeat(5000), NOW),
		).not.toThrow()
	})
})

describe("formatFindings caps", () => {
	it("injects at most the newest findings within a hard character budget", () => {
		const findings: Finding[] = Array.from({ length: MAX_INJECTED_FINDINGS + 4 }, (_, i) => ({
			key: `k${i}`,
			text: `fact ${i} ${"y".repeat(MAX_INJECTED_FINDING_CHARS)}`,
			ts: NOW + i,
		}))

		const block = formatFindings(findings)

		expect(block.length).toBeLessThanOrEqual(MAX_FINDINGS_BLOCK_CHARS)
		expect(block).toContain("older")
		expect(block).toContain("fact 9")
		expect(block).not.toContain("fact 0 ")
	})
})
