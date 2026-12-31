/**
 * useScrollLifecycle
 *
 * Simplified chat scroll lifecycle with a short, time-boxed hydration window.
 *
 * - Task switch enters `HYDRATING_PINNED_TO_BOTTOM`
 * - We issue one immediate `scrollToIndex("LAST")` and one post-render retry
 * - During hydration, transient Virtuoso `atBottomStateChange(false)` signals
 *   are ignored so follow mode does not flicker off
 * - User escape intent (wheel / keyboard / pointer-upward drag / row expansion)
 *   moves to `USER_BROWSING_HISTORY` and prevents forced re-pinning
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useEvent } from "react-use"
import debounce from "debounce"
import type { VirtuosoHandle } from "react-virtuoso"

const HYDRATION_WINDOW_MS = 600
const HYDRATION_RETRY_WINDOW_MS = 160

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ScrollPhase = "HYDRATING_PINNED_TO_BOTTOM" | "ANCHORED_FOLLOWING" | "USER_BROWSING_HISTORY"

export type ScrollFollowDisengageSource =
	| "wheel-up"
	| "row-expansion"
	| "keyboard-nav-up"
	| "pointer-scroll-up"
	/** Scrolled down past the end of a short turn to pull the prompt to the top. */
	| "tail-overflow"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const isEditableKeyboardTarget = (target: EventTarget | null): boolean => {
	if (!(target instanceof HTMLElement)) {
		return false
	}
	if (target.isContentEditable) {
		return true
	}
	const tagName = target.tagName
	return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT"
}

// ---------------------------------------------------------------------------
// Hook interface
// ---------------------------------------------------------------------------

export interface UseScrollLifecycleOptions {
	virtuosoRef: React.RefObject<VirtuosoHandle | null>
	scrollContainerRef: React.RefObject<HTMLDivElement | null>
	taskId: string | undefined
	isStreaming: boolean
	isHidden: boolean
	hasTask: boolean
}

export interface UseScrollLifecycleReturn {
	scrollPhase: ScrollPhase
	showScrollToBottom: boolean
	handleRowHeightChange: (isTaller: boolean) => void
	handleScrollToBottomClick: () => void
	enterUserBrowsingHistory: (source: ScrollFollowDisengageSource) => void
	followOutputCallback: (isAtBottom?: boolean) => "auto" | false
	atBottomStateChangeCallback: (isAtBottom: boolean) => void
	scrollToBottomAuto: () => void
	navigateToIndex: (index: number) => void
	resetToBottom: () => void
	isAtBottomRef: React.MutableRefObject<boolean>
	scrollPhaseRef: React.MutableRefObject<ScrollPhase>
}

// ---------------------------------------------------------------------------
// Hook implementation
// ---------------------------------------------------------------------------

export function useScrollLifecycle({
	virtuosoRef,
	scrollContainerRef,
	taskId,
	isStreaming,
	isHidden,
	hasTask,
}: UseScrollLifecycleOptions): UseScrollLifecycleReturn {
	// --- Mounted guard ---
	const isMountedRef = useRef(true)

	// --- Phase state ---
	const [scrollPhase, setScrollPhase] = useState<ScrollPhase>("USER_BROWSING_HISTORY")
	const scrollPhaseRef = useRef<ScrollPhase>("USER_BROWSING_HISTORY")

	// --- Visibility state ---
	const [showScrollToBottom, setShowScrollToBottom] = useState(false)

	// --- Bottom detection ---
	const isAtBottomRef = useRef(false)
	const lastUserScrollDirectionRef = useRef<"up" | "down" | null>(null)
	const lastContainerScrollTopRef = useRef<number | null>(null)

	// --- Hydration window ---
	const isHydratingRef = useRef(false)
	const hydrationTimeoutRef = useRef<number | null>(null)
	const hydrationRetryUsedRef = useRef(false)
	const userEscapedHydrationRef = useRef(false)

	// --- Pointer scroll tracking ---
	const pointerScrollActiveRef = useRef(false)
	const pointerScrollElementRef = useRef<HTMLElement | null>(null)
	const pointerScrollLastTopRef = useRef<number | null>(null)

	// --- Re-anchor frame ---
	const reanchorAnimationFrameRef = useRef<number | null>(null)
	const isClickingScrollToBottomRef = useRef(false)

	// --- Scroll anchoring (content-shift compensation) ---
	// During streaming, content below the viewport can grow (text fills in),
	// pushing existing items upward. The RAF polling loop below compensates
	// by tracking ALL rendered [data-index] elements' visual positions each
	// frame in a Map<string, number> (index → getBoundingClientRect().top).
	//
	// Key insight: Virtuoso recycles DOM nodes aggressively — the *first*
	// visible [data-index] changes on almost every frame as items scroll in
	// and out. A single-element anchor is too unstable. By tracking ALL
	// visible items, we can find ONE element that persists across two frames
	// and use its delta for compensation.
	//
	// Compensation: if the same logical item shifted position (delta != 0),
	// apply inverse compensation: scrollTop += delta. This undoes the visual
	// shift at the sub-pixel level, every frame. To prevent oscillation, we
	// re-query the DOM immediately after applying compensation so the next
	// frame sees the post-compensation positions.
	const lastUserScrollInputRef = useRef<number>(0)

	// --- Navigation lock ---
	// When a programmatic scrollToIndex navigation is in progress, ALL
	// auto-scroll-to-bottom paths must be suppressed. This timestamp
	// records when the navigation started; any path that could snap to
	// bottom checks (performance.now() - navigationStartedAtRef) < 2000.
	const navigationStartedAtRef = useRef<number>(0)
	const navigationSeqRef = useRef<number>(0)
	const navigateRafIdsRef = useRef<number[]>([])

	const cancelPendingNavigation = useCallback(() => {
		navigationSeqRef.current += 1
		if (navigateRafIdsRef.current.length > 0) {
			for (const id of navigateRafIdsRef.current) {
				cancelAnimationFrame(id)
			}
			navigateRafIdsRef.current = []
		}
	}, [])

	// -----------------------------------------------------------------------
	// Phase transitions
	// -----------------------------------------------------------------------

	const transitionScrollPhase = useCallback((nextPhase: ScrollPhase) => {
		if (scrollPhaseRef.current === nextPhase) {
			return
		}
		scrollPhaseRef.current = nextPhase
		setScrollPhase(nextPhase)
	}, [])

	const cancelReanchorFrame = useCallback(() => {
		if (reanchorAnimationFrameRef.current !== null) {
			cancelAnimationFrame(reanchorAnimationFrameRef.current)
			reanchorAnimationFrameRef.current = null
		}
	}, [])

	const clearHydrationWindow = useCallback(() => {
		isHydratingRef.current = false
		hydrationRetryUsedRef.current = false
		if (hydrationTimeoutRef.current !== null) {
			window.clearTimeout(hydrationTimeoutRef.current)
			hydrationTimeoutRef.current = null
		}
	}, [])

	const enterAnchoredFollowing = useCallback(() => {
		cancelPendingNavigation()
		navigationStartedAtRef.current = 0
		userEscapedHydrationRef.current = false
		transitionScrollPhase("ANCHORED_FOLLOWING")
		setShowScrollToBottom(false)
	}, [cancelPendingNavigation, transitionScrollPhase])

	const scrollRafIdRef = useRef<number | null>(null)

	const cancelPendingScrollRaf = useCallback(() => {
		if (scrollRafIdRef.current !== null) {
			cancelAnimationFrame(scrollRafIdRef.current)
			scrollRafIdRef.current = null
		}
	}, [])

	const enterUserBrowsingHistory = useCallback(
		(_source: ScrollFollowDisengageSource) => {
			if (isHydratingRef.current) {
				userEscapedHydrationRef.current = true
			}
			isAtBottomRef.current = false
			lastUserScrollDirectionRef.current = "up"
			lastUserScrollInputRef.current = performance.now()
			clearHydrationWindow()
			cancelReanchorFrame()
			cancelPendingScrollRaf()
			transitionScrollPhase("USER_BROWSING_HISTORY")
			// Only show the floating Working/Jump button when the user is genuinely above the bottom.
			// If the viewport is already physically at the bottom, keep it hidden.
			const container = scrollContainerRef.current
			const isPhysicallyAtBottom = container
				? container.scrollTop + container.clientHeight >= container.scrollHeight - 24
				: false
			setShowScrollToBottom(!isPhysicallyAtBottom)
		},
		[cancelPendingScrollRaf, cancelReanchorFrame, clearHydrationWindow, scrollContainerRef, transitionScrollPhase],
	)

	// -----------------------------------------------------------------------
	// Scroll commands
	// -----------------------------------------------------------------------

	const scrollToBottomSmooth = useMemo(
		() =>
			debounce(
				() => virtuosoRef.current?.scrollToIndex({ index: "LAST", align: "end", behavior: "smooth" }),
				10,
				{ immediate: true },
			),
		[virtuosoRef],
	)

	const scrollToBottomAuto = useCallback(() => {
		if (scrollRafIdRef.current !== null) {
			return
		}
		scrollRafIdRef.current = requestAnimationFrame(() => {
			scrollRafIdRef.current = null
			virtuosoRef.current?.scrollToIndex({
				index: "LAST",
				align: "end",
				behavior: "auto",
			})
		})
	}, [virtuosoRef])

	const finishHydrationWindow = useCallback(() => {
		if (!isMountedRef.current || !isHydratingRef.current) {
			return
		}

		if (scrollPhaseRef.current === "HYDRATING_PINNED_TO_BOTTOM") {
			if (isAtBottomRef.current) {
				enterAnchoredFollowing()
			} else {
				if (!hydrationRetryUsedRef.current) {
					hydrationRetryUsedRef.current = true
					scrollToBottomAuto()
					hydrationTimeoutRef.current = window.setTimeout(() => {
						finishHydrationWindow()
					}, HYDRATION_RETRY_WINDOW_MS)
					return
				}

				// Retry budget exhausted. Keep anchored follow rather than
				// downgrading to browsing mode due to non-user transient drift.
				enterAnchoredFollowing()
			}
		}

		clearHydrationWindow()
	}, [clearHydrationWindow, enterAnchoredFollowing, scrollToBottomAuto])

	const startHydrationWindow = useCallback(() => {
		isHydratingRef.current = true
		hydrationRetryUsedRef.current = false
		userEscapedHydrationRef.current = false
		if (hydrationTimeoutRef.current !== null) {
			window.clearTimeout(hydrationTimeoutRef.current)
		}
		hydrationTimeoutRef.current = window.setTimeout(() => {
			finishHydrationWindow()
		}, HYDRATION_WINDOW_MS)

		scrollToBottomAuto()
	}, [finishHydrationWindow, scrollToBottomAuto])

	// -----------------------------------------------------------------------
	// Lifecycle effects
	// -----------------------------------------------------------------------

	// Mounted guard + global cleanup
	useEffect(() => {
		isMountedRef.current = true
		return () => {
			isMountedRef.current = false
			clearHydrationWindow()
			cancelReanchorFrame()
			cancelPendingNavigation()
			scrollToBottomSmooth.clear()
			if (scrollRafIdRef.current !== null) {
				cancelAnimationFrame(scrollRafIdRef.current)
				scrollRafIdRef.current = null
			}
		}
	}, [cancelPendingNavigation, cancelReanchorFrame, clearHydrationWindow, scrollToBottomSmooth])

	// Keep phase ref in sync with state
	useEffect(() => {
		scrollPhaseRef.current = scrollPhase
	}, [scrollPhase])

	// Task switch or un-hide: reset and begin a short hydration window
	useEffect(() => {
		isAtBottomRef.current = false
		userEscapedHydrationRef.current = false
		clearHydrationWindow()
		cancelReanchorFrame()

		if (taskId && !isHidden) {
			transitionScrollPhase("HYDRATING_PINNED_TO_BOTTOM")
			setShowScrollToBottom(false)
			startHydrationWindow()
		} else {
			transitionScrollPhase("USER_BROWSING_HISTORY")
			setShowScrollToBottom(false)
		}

		return () => {
			clearHydrationWindow()
			cancelReanchorFrame()
		}
	}, [cancelReanchorFrame, clearHydrationWindow, isHidden, startHydrationWindow, taskId, transitionScrollPhase])

	// -----------------------------------------------------------------------
	// Row height change handler
	// -----------------------------------------------------------------------

	const handleRowHeightChange = useCallback(
		(isTaller: boolean) => {
			if (
				scrollPhaseRef.current === "USER_BROWSING_HISTORY" ||
				scrollPhaseRef.current === "HYDRATING_PINNED_TO_BOTTOM"
			) {
				return
			}

			// When streaming is active, Virtuoso's native followOutput prop handles pinning
			// directly inside its layout cycle. Redundant scrollToBottom calls here cause
			// scroll fighting with Virtuoso's internal measurement loop.
			if (isStreaming) {
				return
			}

			const shouldForcePin = scrollPhaseRef.current === "ANCHORED_FOLLOWING"
			if (isAtBottomRef.current || shouldForcePin) {
				scrollToBottomAuto()
			}
		},
		[isStreaming, scrollToBottomAuto],
	)

	// -----------------------------------------------------------------------
	// Scroll-to-bottom click handler
	// -----------------------------------------------------------------------

	const handleScrollToBottomClick = useCallback(() => {
		isClickingScrollToBottomRef.current = true
		enterAnchoredFollowing()
		if (scrollRafIdRef.current !== null) {
			cancelAnimationFrame(scrollRafIdRef.current)
			scrollRafIdRef.current = null
		}
		virtuosoRef.current?.scrollToIndex({
			index: "LAST",
			align: "end",
			behavior: "auto",
		})
		cancelReanchorFrame()
		reanchorAnimationFrameRef.current = requestAnimationFrame(() => {
			reanchorAnimationFrameRef.current = null
			if (scrollPhaseRef.current === "ANCHORED_FOLLOWING") {
				virtuosoRef.current?.scrollToIndex({
					index: "LAST",
					align: "end",
					behavior: "auto",
				})
			}
			setTimeout(() => {
				isClickingScrollToBottomRef.current = false
			}, 50)
		})
	}, [cancelReanchorFrame, enterAnchoredFollowing, virtuosoRef])

	// Auto-anchor and follow when streaming starts, unless the user explicitly scrolled up to browse history
	useEffect(() => {
		if (isStreaming && !isHidden) {
			// Don't override an in-progress programmatic navigation or explicit user scroll-up
			if (
				(navigationStartedAtRef.current > 0 && performance.now() - navigationStartedAtRef.current < 2000) ||
				scrollPhaseRef.current === "USER_BROWSING_HISTORY"
			) {
				return
			}
			enterAnchoredFollowing()
			scrollToBottomAuto()
		}
	}, [isStreaming, isHidden, enterAnchoredFollowing, scrollToBottomAuto])

	// -----------------------------------------------------------------------
	// Virtuoso callback: followOutput
	// -----------------------------------------------------------------------

	const followOutputCallback = useCallback(
		(isAtBottom?: boolean): "auto" | false => {
			// If a programmatic navigation is in progress, NEVER follow output
			if (navigationStartedAtRef.current > 0 && performance.now() - navigationStartedAtRef.current < 2000) {
				return false
			}
			const phase = scrollPhaseRef.current
			if (phase === "USER_BROWSING_HISTORY") {
				return false
			}
			// If Virtuoso reports the user is not at the bottom outside hydration, do not yank them down
			if (isAtBottom === false && phase !== "HYDRATING_PINNED_TO_BOTTOM") {
				return false
			}
			const follow = isStreaming || phase === "ANCHORED_FOLLOWING" || phase === "HYDRATING_PINNED_TO_BOTTOM"
			return follow ? "auto" : false
		},
		[isStreaming],
	)

	// -----------------------------------------------------------------------
	// Virtuoso callback: atBottomStateChange
	// -----------------------------------------------------------------------

	const atBottomStateChangeCallback = useCallback(
		(isAtBottom: boolean) => {
			isAtBottomRef.current = isAtBottom

			// If a programmatic navigation is in progress, don't change phase or auto-scroll
			const navInProgress =
				navigationStartedAtRef.current > 0 && performance.now() - navigationStartedAtRef.current < 2000
			if (navInProgress) {
				return
			}

			if (scrollPhaseRef.current === "USER_BROWSING_HISTORY") {
				const container = scrollContainerRef.current
				const isPhysicallyAtBottom = container
					? container.scrollTop + container.clientHeight >= container.scrollHeight - 4
					: isAtBottom
				if (isAtBottom && isPhysicallyAtBottom && lastUserScrollDirectionRef.current === "down") {
					// User actively scrolled down to the physical bottom: vanish the Working/Jump pill
					// immediately without waiting 300ms for an event that Virtuoso will never re-fire.
					userEscapedHydrationRef.current = false
					enterAnchoredFollowing()
					setShowScrollToBottom(false)
				} else if (!isAtBottom) {
					setShowScrollToBottom(true)
				}
				return
			}

			if (isAtBottom) {
				enterAnchoredFollowing()
				setShowScrollToBottom(false)
				return
			}

			if (!isAtBottom && (isHydratingRef.current || scrollPhaseRef.current === "HYDRATING_PINNED_TO_BOTTOM")) {
				setShowScrollToBottom(false)
				return
			}

			if (scrollPhaseRef.current === "ANCHORED_FOLLOWING") {
				if (isClickingScrollToBottomRef.current) {
					return
				}
				// Ignore transient atBottomStateChange(false) when physically still near the bottom
				// (e.g. streaming content grew by a few pixels before followOutput snaps).
				const container = scrollContainerRef.current
				const isPhysicallyNearBottom = container
					? container.scrollTop + container.clientHeight >= container.scrollHeight - 24
					: false
				if (isPhysicallyNearBottom) {
					setShowScrollToBottom(false)
					return
				}
				enterUserBrowsingHistory("pointer-scroll-up")
				return
			}

			const container = scrollContainerRef.current
			const isPhysicallyAtBottom = container
				? container.scrollTop + container.clientHeight >= container.scrollHeight - 24
				: isAtBottom
			setShowScrollToBottom(!isPhysicallyAtBottom)
		},
		[enterAnchoredFollowing, enterUserBrowsingHistory, scrollContainerRef],
	)

	// Scroll anchoring: Virtuoso handles virtualized items and scroll positioning
	// natively. Intrusive RAF scrollTop mutation during USER_BROWSING_HISTORY is disabled
	// to ensure smooth, hardware-accelerated momentum scrolling without stutter or drift.

	// -----------------------------------------------------------------------
	// User intent: wheel
	// -----------------------------------------------------------------------

	const handleWheel = useCallback(
		(event: Event) => {
			const wheelEvent = event as WheelEvent
			const targetEl = wheelEvent.target as HTMLElement | null
			// Only ignore wheel events inside nested scrollable containers if that container can actually scroll in this direction
			const workScrollEl = targetEl?.closest?.(".work-group-scroll") as HTMLElement | null
			if (workScrollEl) {
				const canScrollNested =
					wheelEvent.deltaY < 0
						? workScrollEl.scrollTop > 0
						: wheelEvent.deltaY > 0
							? workScrollEl.scrollTop + workScrollEl.clientHeight < workScrollEl.scrollHeight - 1
							: true
				if (canScrollNested) {
					return
				}
			}
			const isInside =
				scrollContainerRef.current?.contains(wheelEvent.target as Node) ||
				Boolean(targetEl?.closest?.(".scrollable"))
			if (isInside) {
				// Always timestamp user scroll input (any direction) so the
				// compensation RAF loop knows not to fight user intent.
				lastUserScrollInputRef.current = performance.now()

				// Only disengage anchored follow when scrolling UP.
				if (wheelEvent.deltaY < 0) {
					lastUserScrollDirectionRef.current = "up"
					enterUserBrowsingHistory("wheel-up")
				} else if (wheelEvent.deltaY > 0) {
					lastUserScrollDirectionRef.current = "down"
				}
			}
		},
		[enterUserBrowsingHistory, scrollContainerRef],
	)
	useEvent("wheel", handleWheel, window, { passive: true })

	// -----------------------------------------------------------------------
	// User intent: pointer drag
	// -----------------------------------------------------------------------

	const handlePointerDown = useCallback(
		(event: Event) => {
			const pointerEvent = event as PointerEvent
			const pointerTarget = pointerEvent.target
			if (!(pointerTarget instanceof HTMLElement)) {
				pointerScrollActiveRef.current = false
				pointerScrollElementRef.current = null
				pointerScrollLastTopRef.current = null
				return
			}

			const isInside =
				scrollContainerRef.current?.contains(pointerTarget) || Boolean(pointerTarget.closest?.(".scrollable"))
			if (!isInside) {
				pointerScrollActiveRef.current = false
				pointerScrollElementRef.current = null
				pointerScrollLastTopRef.current = null
				return
			}

			const scroller =
				(pointerTarget.closest(".scrollable") as HTMLElement | null) ??
				(pointerTarget.scrollHeight > pointerTarget.clientHeight ? pointerTarget : null)

			pointerScrollActiveRef.current = scroller !== null
			pointerScrollElementRef.current = scroller
			pointerScrollLastTopRef.current = scroller?.scrollTop ?? null
		},
		[scrollContainerRef],
	)

	const handlePointerEnd = useCallback(() => {
		pointerScrollActiveRef.current = false
		pointerScrollElementRef.current = null
		pointerScrollLastTopRef.current = null
	}, [])

	const handlePointerActiveScroll = useCallback(
		(event: Event) => {
			const scrollTarget = event.target
			if (!(scrollTarget instanceof HTMLElement)) {
				return
			}

			// Detect upward scroll on the main chat container even without pointerdown (e.g., scrollbar drag or momentum)
			if (scrollContainerRef.current && scrollTarget === scrollContainerRef.current) {
				const prevTop = lastContainerScrollTopRef.current
				const nextTop = scrollTarget.scrollTop
				lastContainerScrollTopRef.current = nextTop
				if (
					prevTop !== null &&
					nextTop < prevTop - 2 &&
					scrollRafIdRef.current === null &&
					!isClickingScrollToBottomRef.current &&
					!isHydratingRef.current
				) {
					lastUserScrollDirectionRef.current = "up"
					enterUserBrowsingHistory("pointer-scroll-up")
					return
				} else if (prevTop !== null && nextTop > prevTop + 2) {
					lastUserScrollDirectionRef.current = "down"
					lastUserScrollInputRef.current = performance.now()
					const isPhysicallyAtBottom = nextTop + scrollTarget.clientHeight >= scrollTarget.scrollHeight - 4
					if (isPhysicallyAtBottom) {
						isAtBottomRef.current = true
						if (scrollPhaseRef.current === "USER_BROWSING_HISTORY") {
							userEscapedHydrationRef.current = false
							enterAnchoredFollowing()
						}
						setShowScrollToBottom(false)
					}
				}
			}

			if (!pointerScrollActiveRef.current) {
				return
			}

			const isInside =
				scrollContainerRef.current?.contains(scrollTarget) || Boolean(scrollTarget.closest?.(".scrollable"))
			if (!isInside) {
				return
			}

			if (pointerScrollElementRef.current !== scrollTarget) {
				return
			}

			const previousTop = pointerScrollLastTopRef.current
			const currentTop = scrollTarget.scrollTop
			pointerScrollLastTopRef.current = currentTop

			// Always timestamp ANY scroll motion so the compensation RAF loop
			// knows the user is actively scrolling (any direction).
			if (previousTop !== null && currentTop !== previousTop) {
				lastUserScrollInputRef.current = performance.now()

				if (currentTop < previousTop) {
					enterUserBrowsingHistory("pointer-scroll-up")
				}
			}
		},
		[enterUserBrowsingHistory, scrollContainerRef],
	)

	useEvent("pointerdown", handlePointerDown, window, { passive: true })
	useEvent("pointerup", handlePointerEnd, window, { passive: true })
	useEvent("pointercancel", handlePointerEnd, window, { passive: true })
	useEvent("scroll", handlePointerActiveScroll, window, { passive: true, capture: true })

	// -----------------------------------------------------------------------
	// User intent: keyboard navigation
	// -----------------------------------------------------------------------

	const handleScrollKeyDown = useCallback(
		(event: Event) => {
			const keyEvent = event as KeyboardEvent

			if (!hasTask || isHidden) {
				return
			}

			if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey) {
				return
			}

			if (
				keyEvent.key !== "PageUp" &&
				keyEvent.key !== "PageDown" &&
				keyEvent.key !== "Home" &&
				keyEvent.key !== "ArrowUp" &&
				keyEvent.key !== "ArrowDown"
			) {
				return
			}

			if (isEditableKeyboardTarget(keyEvent.target)) {
				return
			}

			const activeElement = document.activeElement
			const focusInsideChat =
				activeElement instanceof HTMLElement && !!scrollContainerRef.current?.contains(activeElement)
			const eventTargetInsideChat =
				keyEvent.target instanceof Node && !!scrollContainerRef.current?.contains(keyEvent.target)

			if (focusInsideChat || eventTargetInsideChat || activeElement === document.body) {
				lastUserScrollInputRef.current = performance.now()
				// Only disengage when navigating UP; PageDown/ArrowDown moves toward the bottom.
				if (keyEvent.key === "PageDown" || keyEvent.key === "ArrowDown") {
					lastUserScrollDirectionRef.current = "down"
					const container = scrollContainerRef.current
					if (container && container.scrollTop + container.clientHeight >= container.scrollHeight - 24) {
						enterAnchoredFollowing()
						setShowScrollToBottom(false)
					}
					return
				}
				enterUserBrowsingHistory("keyboard-nav-up")
			}
		},
		[enterAnchoredFollowing, enterUserBrowsingHistory, hasTask, isHidden, scrollContainerRef],
	)
	useEvent("keydown", handleScrollKeyDown, window)

	// -----------------------------------------------------------------------
	// Return public API
	// -----------------------------------------------------------------------

	// -----------------------------------------------------------------------
	// Navigate to a specific Virtuoso index (for clicking a user message)
	// Sets the navigation lock so no auto-scroll can fight it.
	// -----------------------------------------------------------------------

	const navigateToIndex = useCallback(
		(index: number) => {
			console.log("[scrollLifecycle] navigateToIndex:", index)
			// 1. Cancel any earlier pending double-RAF and start a fresh lock token
			cancelPendingNavigation()
			const seq = navigationSeqRef.current
			navigationStartedAtRef.current = performance.now()
			lastUserScrollInputRef.current = performance.now()
			// 2. Clear hydration and reanchor state
			clearHydrationWindow()
			cancelReanchorFrame()
			// 3. Transition phase — this MUST call setScrollPhase to trigger
			//    a React re-render so Virtuoso re-evaluates followOutput.
			//    Do NOT pre-set scrollPhaseRef before this call, or
			//    transitionScrollPhase will see the ref matches and skip
			//    the setScrollPhase state update.
			transitionScrollPhase("USER_BROWSING_HISTORY")
			// 4. Double-RAF: first frame lets React render the phase change
			//    and Virtuoso re-evaluate followOutput (returns false).
			//    Second frame lets Virtuoso fully settle its internal state.
			//    THEN we issue the scroll command (unless canceled mid-flight).
			const raf1 = requestAnimationFrame(() => {
				if (seq !== navigationSeqRef.current || navigationStartedAtRef.current === 0) return
				const raf2 = requestAnimationFrame(() => {
					if (seq !== navigationSeqRef.current || navigationStartedAtRef.current === 0) return
					navigateRafIdsRef.current = []
					console.log("[scrollLifecycle] navigateToIndex double-RAF firing scrollToIndex:", index)
					virtuosoRef.current?.scrollToIndex({
						index,
						align: "start",
						behavior: "auto",
					})
					// Show scroll-to-bottom AFTER the scroll has been issued
					setShowScrollToBottom(true)
				})
				navigateRafIdsRef.current = [raf2]
			})
			navigateRafIdsRef.current = [raf1]
		},
		[cancelPendingNavigation, cancelReanchorFrame, clearHydrationWindow, transitionScrollPhase, virtuosoRef],
	)

	const resetToBottom = useCallback(() => {
		cancelPendingNavigation()
		navigationStartedAtRef.current = 0
		lastUserScrollInputRef.current = 0
		clearHydrationWindow()
		cancelReanchorFrame()
		enterAnchoredFollowing()
		scrollToBottomAuto()
		requestAnimationFrame(() => {
			scrollToBottomAuto()
		})
	}, [cancelPendingNavigation, cancelReanchorFrame, clearHydrationWindow, enterAnchoredFollowing, scrollToBottomAuto])

	return {
		scrollPhase,
		showScrollToBottom,
		handleRowHeightChange,
		handleScrollToBottomClick,
		enterUserBrowsingHistory,
		followOutputCallback,
		atBottomStateChangeCallback,
		scrollToBottomAuto,
		navigateToIndex,
		resetToBottom,
		isAtBottomRef,
		scrollPhaseRef,
	}
}
