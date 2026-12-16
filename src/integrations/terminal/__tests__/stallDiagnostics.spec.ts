import { describe, it, expect } from "vitest"

import { detectInteractivePrompt, detectPipeDeadlock, parsePsTime, diagnoseStall } from "../stallDiagnostics"

describe("stallDiagnostics", () => {
	describe("detectInteractivePrompt", () => {
		it("detects (Y/N)?", () => {
			expect(detectInteractivePrompt("Do you want to continue? (Y/N)? ")).toBeTruthy()
		})

		it("detects [y/n]", () => {
			expect(detectInteractivePrompt("Overwrite existing file? [y/n] ")).toBeTruthy()
		})

		it("detects a password prompt", () => {
			expect(detectInteractivePrompt("Password: ")).toBeTruthy()
		})

		it("detects 'Press any key'", () => {
			expect(detectInteractivePrompt("Press any key to continue . . .")).toBeTruthy()
		})

		it("detects 'Are you sure'", () => {
			expect(detectInteractivePrompt("Are you sure you want to delete this? ")).toBeTruthy()
		})

		it("returns undefined for normal output", () => {
			expect(detectInteractivePrompt("Compiling 42 files...\nDone.")).toBeUndefined()
		})

		it("only inspects the tail of the buffer", () => {
			const long = "x".repeat(10_000) + "\n(Y/N)? "
			expect(detectInteractivePrompt(long)).toBeTruthy()
		})
	})

	describe("detectPipeDeadlock", () => {
		it("detects a command piped into tail", () => {
			expect(detectPipeDeadlock("git filter-repo --path x | tail -30")).toBe(true)
		})

		it("detects a command piped into head", () => {
			expect(detectPipeDeadlock("long-command | head -20")).toBe(true)
		})

		it("does not flag tail -f (legitimate streaming)", () => {
			expect(detectPipeDeadlock("app | tail -f")).toBe(false)
		})

		it("does not flag a pipeline without tail/head", () => {
			expect(detectPipeDeadlock("cat file | grep foo")).toBe(false)
		})

		it("does not flag a single command", () => {
			expect(detectPipeDeadlock("git status")).toBe(false)
		})
	})

	describe("parsePsTime", () => {
		it("parses MM:SS", () => {
			expect(parsePsTime("01:30")).toBe(90)
		})

		it("parses HH:MM:SS", () => {
			expect(parsePsTime("01:02:03")).toBe(3723)
		})

		it("parses D-HH:MM:SS", () => {
			expect(parsePsTime("1-00:00:10")).toBe(86410)
		})

		it("returns 0 for garbage", () => {
			expect(parsePsTime("abc")).toBe(0)
		})
	})

	describe("diagnoseStall", () => {
		it("reports likely waiting for input when a prompt is visible and idle", async () => {
			const d = await diagnoseStall("some-tool", "Continue? (Y/N)? ", undefined, 600_000, 120_000)
			expect(d.blocked).toBe(true)
			expect(d.reason).toBe("likely waiting for input")
			expect(d.promptText).toContain("(Y/N)")
			expect(d.advice).toContain("non-interactive")
		})

		it("reports pipe deadlock for a tail pipeline that is idle", async () => {
			const d = await diagnoseStall(
				"git filter-repo --path x | tail -30",
				"no output",
				undefined,
				600_000,
				120_000,
			)
			expect(d.blocked).toBe(true)
			expect(d.reason).toBe("pipe deadlock")
			expect(d.advice).toContain("Redirect to a file")
		})

		it("does not report blocked for a healthy running command", async () => {
			const d = await diagnoseStall("npm install", "installing...", undefined, 10_000, 1_000)
			expect(d.blocked).toBe(false)
		})
	})
})
