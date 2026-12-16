import { describe, it, expect } from "vitest"

import { capPreviewLines } from "../OutputInterceptor"

describe("capPreviewLines", () => {
	it("leaves short lines untouched", () => {
		const text = "line one\nline two\nline three"
		expect(capPreviewLines(text)).toBe(text)
	})

	it("caps a long line at the default 300 chars", () => {
		const long = "a".repeat(20_000)
		const out = capPreviewLines(long)
		expect(out.length).toBeLessThan(500)
		expect(out).toContain("truncated")
	})

	it("annotates the line number and original length", () => {
		const text = "short\n" + "b".repeat(5000)
		const out = capPreviewLines(text)
		expect(out).toContain("line 2")
		expect(out).toContain("5,000 chars")
	})

	it("flags very long lines over 2000 chars", () => {
		const out = capPreviewLines("c".repeat(3000))
		expect(out).toContain("very long line")
	})

	it("does not flag a 400-char line as very long", () => {
		const out = capPreviewLines("d".repeat(400))
		expect(out).not.toContain("very long line")
	})

	it("caps a very long line regardless of its content", () => {
		// Neutral content: the cap must not depend on looking like a payload.
		const out = capPreviewLines("x".repeat(50_000))
		expect(out.length).toBeLessThan(500)
		expect(out).toContain("truncated")
	})

	it("respects a custom maxLineChars", () => {
		const out = capPreviewLines("e".repeat(1000), { maxLineChars: 100 })
		// 100 chars of content + the truncation annotation.
		expect(out.length).toBeLessThan(400)
		expect(out).toContain("truncated")
		expect(out.startsWith("e".repeat(100))).toBe(true)
	})

	it("preserves the number of lines", () => {
		const text = ["a".repeat(1000), "short", "b".repeat(1000)].join("\n")
		const out = capPreviewLines(text)
		expect(out.split("\n")).toHaveLength(3)
	})

	it("keeps the beginning of the line for context", () => {
		const out = capPreviewLines("HEADER_" + "z".repeat(5000))
		expect(out).toContain("HEADER_")
	})

	it("handles empty input", () => {
		expect(capPreviewLines("")).toBe("")
	})
})
