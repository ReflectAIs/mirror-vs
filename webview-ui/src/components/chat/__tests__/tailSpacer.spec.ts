import { describe, expect, it } from "vitest"

import { MIN_TAIL_GROWTH_PX, needsTailGrowth, nextTailFooterHeight } from "../tailSpacer"

describe("tailSpacer", () => {
	it("does nothing once the prompt has reached the top", () => {
		expect(nextTailFooterHeight({ deficit: 0, footerHeight: 16, viewportHeight: 800, deltaY: 120 })).toBe(16)
		expect(nextTailFooterHeight({ deficit: -40, footerHeight: 16, viewportHeight: 800, deltaY: 120 })).toBe(16)
		expect(needsTailGrowth(0)).toBe(false)
	})

	it("grows by at least one wheel step so slow trackpads make progress", () => {
		const next = nextTailFooterHeight({ deficit: 600, footerHeight: 16, viewportHeight: 800, deltaY: 4 })
		expect(next).toBe(16 + MIN_TAIL_GROWTH_PX)
	})

	it("never grows past the distance the prompt still has to travel", () => {
		const next = nextTailFooterHeight({ deficit: 120, footerHeight: 16, viewportHeight: 800, deltaY: 500 })
		expect(next).toBe(136)
	})

	it("caps growth at one viewport height", () => {
		const next = nextTailFooterHeight({ deficit: 5000, footerHeight: 780, viewportHeight: 800, deltaY: 600 })
		expect(next).toBe(800)
	})

	it("keeps the footer unchanged for a collapsed viewport", () => {
		expect(nextTailFooterHeight({ deficit: 300, footerHeight: 16, viewportHeight: 0, deltaY: 120 })).toBe(16)
	})

	it("reaches the top in a bounded number of wheel steps", () => {
		let footer = 16
		const deficit = 700
		let steps = 0
		while (steps < 100 && needsTailGrowth(deficit - (footer - 16))) {
			footer = nextTailFooterHeight({
				deficit: deficit - (footer - 16),
				footerHeight: footer,
				viewportHeight: 800,
				deltaY: 120,
			})
			steps += 1
		}
		expect(footer).toBeGreaterThanOrEqual(deficit + 16)
		expect(steps).toBeLessThan(100)
	})
})
