import { act, renderHook } from "@testing-library/react"
import React from "react"
import { describe, expect, it, vi } from "vitest"

import { useScrollLifecycle } from "../useScrollLifecycle"

describe("useScrollLifecycle scroll-up stability", () => {
	it("transitions scrollPhase state to USER_BROWSING_HISTORY on wheel-up and stays disengaged", () => {
		const container = document.createElement("div")
		container.className = "scrollable"
		Object.defineProperty(container, "scrollHeight", { value: 2000, configurable: true })
		Object.defineProperty(container, "clientHeight", { value: 600, configurable: true })
		container.scrollTop = 1200

		const virtuosoRef = {
			current: { scrollToIndex: vi.fn() },
		} as unknown as React.RefObject<any>
		const scrollContainerRef = { current: container }

		const { result } = renderHook(() =>
			useScrollLifecycle({
				virtuosoRef,
				scrollContainerRef,
				taskId: "task-1",
				isStreaming: true,
				isHidden: false,
				hasTask: true,
			}),
		)

		act(() => {
			result.current.enterUserBrowsingHistory("wheel-up")
		})

		expect(result.current.scrollPhase).toBe("USER_BROWSING_HISTORY")
		expect(result.current.followOutputCallback(true)).toBe(false)
		expect(result.current.followOutputCallback(false)).toBe(false)

		// Even if Virtuoso reports atBottom=true later (e.g. layout shift), do not snap back while direction was "up"
		const nowSpy = vi.spyOn(performance, "now").mockReturnValue(Date.now() + 5000)
		act(() => {
			result.current.atBottomStateChangeCallback(true)
		})
		nowSpy.mockRestore()

		expect(result.current.scrollPhase).toBe("USER_BROWSING_HISTORY")
		expect(result.current.followOutputCallback(true)).toBe(false)
	})

	it("returns false from followOutputCallback when Virtuoso reports isAtBottom=false outside hydration", () => {
		const container = document.createElement("div")
		const virtuosoRef = { current: { scrollToIndex: vi.fn() } } as unknown as React.RefObject<any>
		const scrollContainerRef = { current: container }

		const { result } = renderHook(() =>
			useScrollLifecycle({
				virtuosoRef,
				scrollContainerRef,
				taskId: "task-2",
				isStreaming: true,
				isHidden: false,
				hasTask: true,
			}),
		)

		act(() => {
			result.current.handleScrollToBottomClick()
		})

		expect(result.current.scrollPhase).toBe("ANCHORED_FOLLOWING")
		expect(result.current.followOutputCallback(true)).toBe("auto")
		expect(result.current.followOutputCallback(false)).toBe(false)
	})

	it("hides showScrollToBottom immediately when user scrolls down to the physical bottom", () => {
		const container = document.createElement("div")
		container.className = "scrollable"
		Object.defineProperty(container, "scrollHeight", { value: 2000, configurable: true })
		Object.defineProperty(container, "clientHeight", { value: 600, configurable: true })
		container.scrollTop = 1000
		document.body.appendChild(container)

		try {
			const virtuosoRef = { current: { scrollToIndex: vi.fn() } } as unknown as React.RefObject<any>
			const scrollContainerRef = { current: container }

			const { result } = renderHook(() =>
				useScrollLifecycle({
					virtuosoRef,
					scrollContainerRef,
					taskId: "task-3",
					isStreaming: true,
					isHidden: false,
					hasTask: true,
				}),
			)

			act(() => {
				result.current.enterUserBrowsingHistory("wheel-up")
			})
			expect(result.current.showScrollToBottom).toBe(true)

			// First scroll event seeds lastContainerScrollTopRef; second scrolls down to physical bottom
			act(() => {
				container.dispatchEvent(new Event("scroll", { bubbles: true }))
				container.scrollTop = 1400
				container.dispatchEvent(new Event("scroll", { bubbles: true }))
			})

			expect(result.current.showScrollToBottom).toBe(false)
			expect(result.current.scrollPhase).toBe("ANCHORED_FOLLOWING")
		} finally {
			container.remove()
		}
	})
})
