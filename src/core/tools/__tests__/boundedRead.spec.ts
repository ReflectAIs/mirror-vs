import { describe, it, expect } from "vitest"
import { buildBoundedLargeFilePreview } from "../helpers/boundedRead"

const bigFile = (lines: number) =>
	Array.from({ length: lines }, (_, i) => `function helper${i}(x) { return x + ${i} }`).join("\n")

describe("boundedRead", () => {
	it("returns undefined for a small file (normal slice applies)", () => {
		expect(buildBoundedLargeFilePreview("a\nb\nc")).toBeUndefined()
	})

	it("returns a bounded preview plus anchors for a large file", () => {
		const content = bigFile(1200)
		const preview = buildBoundedLargeFilePreview(content, { path: "server/big.js" })
		expect(preview).toBeDefined()
		expect(preview!.bounded).toBe(true)
		expect(preview!.totalLines).toBe(1200)
		expect(preview!.endLine).toBe(250)
		// Bounded: far smaller than the full file.
		expect(preview!.content.length).toBeLessThan(content.length / 2)
		expect(preview!.content).toContain("Showing lines 1-250 of 1200")
		expect(preview!.content).toContain("helper0")
		// Anchors include the tail of the file too (the last functions).
		expect(preview!.content).toContain("helper1199")
	})

	it("respects custom thresholds", () => {
		expect(buildBoundedLargeFilePreview(bigFile(50), { thresholdLines: 10 })).toBeDefined()
		expect(buildBoundedLargeFilePreview(bigFile(50), { thresholdLines: 100 })).toBeUndefined()
	})
})
