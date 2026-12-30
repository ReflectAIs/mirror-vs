import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react"
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso"

import type { MirrorMessage, MirrorSayTool } from "@mirror-vs/types"
import { safeJsonParse } from "@shared/core"

import { vscode } from "@src/utils/vscode"
import { useAppTranslation } from "@src/i18n/TranslationContext"
import { useExtensionState } from "@src/context/ExtensionStateContext"
import Announcement from "./Announcement"
import ChatRow, { getPreviousTodos } from "./ChatRow"
import WarningRow from "./WarningRow"
import { ChatTextArea } from "./ChatTextArea"
import ProfileViolationWarning from "./ProfileViolationWarning"
import { CheckpointWarning } from "./CheckpointWarning"
import { QueuedMessages } from "./QueuedMessages"
import { WorktreeSelector } from "./WorktreeSelector"
import FileChangesPanel from "./FileChangesPanel"
import { useScrollLifecycle } from "@src/hooks/useScrollLifecycle"

import { useChatMessages } from "./hooks/useChatMessages"
import ChatToolbar from "./ChatToolbar"
import ChatActionBar from "./ChatActionBar"
import ChatWelcomeContent from "./ChatWelcomeContent"
import FloatingChatHud from "./FloatingChatHud"
import { StickyUserMessageHud } from "./StickyUserMessageHud"
import { WorkGroupRow } from "./WorkGroupRow"
import { needsTailGrowth, nextTailFooterHeight } from "./tailSpacer"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

import TabBar from "./TabBar"

export interface ChatViewProps {
	isHidden: boolean
	showAnnouncement: boolean
	hideAnnouncement: () => void
}

export interface ChatViewRef {
	acceptInput: () => void
}

export const MAX_IMAGES_PER_MESSAGE = 20 // This is the Anthropic limit.

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const ChatViewComponent: React.ForwardRefRenderFunction<ChatViewRef, ChatViewProps> = (
	{ isHidden, showAnnouncement, hideAnnouncement },
	ref,
) => {
	const { t } = useAppTranslation()

	const {
		mirrorMessages: messages,
		fileEdits,
		currentTaskItem,
		currentTaskTodos,
		taskHistory,
		apiConfiguration,
		organizationAllowList,
		mode,
		setMode,
		alwaysAllowModeSwitch,
		customModes,
		soundEnabled,
		soundVolume,
		messageQueue = [],
		showWorktreesInHomeScreen,
		setApiConfiguration,
		routerModels,
		tabs,
		activeTabId,
		currentTaskId,
		currentSessionId,
		sessionNames,
		sessionNotes,
		disableTabBar,
		isWaitingForCallback,
		waitingForCallbackCommand,
		activeTerminals = [],
	} = useExtensionState()

	const scrollLifecycleRef = useRef<ReturnType<typeof useScrollLifecycle> | null>(null)
	const pendingAnchorNewPromptRef = useRef(false)
	const handleSendMessageScroll = useCallback(() => {
		// Only arm the anchor. The anchor effect below performs the actual scroll via
		// navigateToIndex; scrolling to the bottom here raced with it and sometimes
		// won, which is why the sent message did not always land on top.
		pendingAnchorNewPromptRef.current = true
	}, [])

	// ── Use the extracted hook for all message state, effects, and handlers ──
	const msg = useChatMessages({
		messages,
		currentTaskItem,
		currentTaskTodos,
		apiConfiguration,
		organizationAllowList,
		mode,
		setMode,
		setApiConfiguration,
		customModes,
		soundEnabled: soundEnabled ?? false,
		soundVolume: soundVolume ?? 0.5,
		messageQueue,
		isHidden,
		routerModels,
		t,
		onSendMessage: handleSendMessageScroll,
	})

	const {
		virtuosoRef,
		scrollContainerRef,
		textAreaRef,
		inputValueRef,
		mirrorAskRef,

		inputValue,
		setInputValue,
		selectedImages,
		setSelectedImages,
		modeShortcutText,
		sendingDisabled,
		mirrorAsk,
		enableButtons,
		primaryButtonText,
		secondaryButtonText,
		expandedRows,
		activeHeaderPanel,
		setActiveHeaderPanel,
		checkpointWarning,
		isCondensing,
		isProfileDisabled,
		optimisticQueue,
		effectiveQueue,
		removeOptimisticQueueItem,
		appendOptimisticUserMessage,
		showRetiredProviderWarning,
		setShowRetiredProviderWarning,
		aggregatedCostsMap,
		showAnnouncementModal,
		setShowAnnouncementModal,
		messageLimit,
		setMessageLimit,
		hasEarlierMessages,
		hiddenEarlierCount,
		loadEarlierMessages,

		task,
		latestTodos,
		apiMetrics,
		modifiedMessages,
		displayedMessages,
		hasLatestCheckpoint,
		currentFollowUpTs,
		isStreaming,
		messageWillQueue,
		modelActivity,
		modelPickerConfig,
		modelOptions,
		modelId,
		model,
		placeholderText,
		shouldDisableImages,

		handleSendMessage,
		handleStopTask,
		handleEnqueueCurrentMessage,
		handlePrimaryButtonClick,
		handleSecondaryButtonClick,
		handleCondenseContext,
		handleChatReset,
		handleModelChange,
		switchToMode,
		handleSuggestionClickInRow,
		handleBatchFileResponse,
		handleFollowUpUnmount,
		handleScrollToBottomAndResetCheckpointCursor: _handleScrollToBottomAndResetCheckpointCursor,
		handleScrollToLatestCheckpoint,
		handleNavigateToMessage,
		handleRangeChanged: _handleRangeChanged,
		virtuosoComponents,
	} = msg

	const scrollLifecycle = useScrollLifecycle({
		virtuosoRef,
		scrollContainerRef,
		taskId: activeTabId || currentTaskId || currentTaskItem?.id || (task?.ts ? String(task.ts) : undefined),
		isStreaming,
		isHidden,
		hasTask: !!task,
	})
	scrollLifecycleRef.current = scrollLifecycle

	const {
		showScrollToBottom: showScrollToBottom2,
		handleRowHeightChange: handleRowHeightChange2,
		handleScrollToBottomClick: handleScrollToBottomClick2,
		enterUserBrowsingHistory: enterUserBrowsingHistory2,
		followOutputCallback: followOutputCallback2,
		atBottomStateChangeCallback: atBottomStateChangeCallback2,
		scrollToBottomAuto: scrollToBottomAuto2,
		navigateToIndex: navigateToIndex2,
		resetToBottom: resetToBottom2,
		isAtBottomRef: isAtBottomRef2,
		scrollPhaseRef: scrollPhaseRef2,
	} = scrollLifecycle
	// ── Anchor newly sent user_feedback at the top of the viewport with clean space below ──
	const [footerMinHeight, setFooterMinHeight] = useState<number>(16)
	const manualTailExpansionRef = useRef(false)
	const footerMinHeightRef = useRef(footerMinHeight)
	footerMinHeightRef.current = footerMinHeight
	const anchoredPromptIndexRef = useRef<number | null>(null)

	const latestUserFeedback = useMemo(() => {
		for (let i = displayedMessages.length - 1; i >= 0; i--) {
			const m = displayedMessages[i]
			if (
				m.say === "user_feedback" &&
				!m.text?.startsWith("[Terminal Callback:") &&
				!m.text?.startsWith("[Terminal Notice:")
			) {
				return { index: i, ts: m.ts }
			}
		}
		return null
	}, [displayedMessages])
	const latestUserFeedbackTs = latestUserFeedback?.ts
	const latestUserFeedbackIndex = latestUserFeedback?.index
	const prevUserFeedbackKeyRef = useRef<{ taskId?: string; ts?: number }>({})

	// ── Auto-scroll to bottom when task completes (completion_result arrives) ──
	const lastDisplayedMessage = displayedMessages.at(-1)
	const isTaskCompleted =
		mirrorAsk === "completion_result" ||
		lastDisplayedMessage?.ask === "completion_result" ||
		lastDisplayedMessage?.say === "completion_result"

	useEffect(() => {
		if (isTaskCompleted && isAtBottomRef2.current && scrollPhaseRef2.current !== "USER_BROWSING_HISTORY") {
			setFooterMinHeight(16)
			resetToBottom2()
			const rafId = requestAnimationFrame(() => {
				scrollToBottomAuto2()
			})
			return () => cancelAnimationFrame(rafId)
		}
	}, [isTaskCompleted, lastDisplayedMessage?.ts, resetToBottom2, scrollToBottomAuto2])

	// ── Wrap scroll-to-bottom to integrate hook + scroll lifecycle ──
	// When clicking "Working..." / "Waiting...":
	// - If the active turn fits in the viewport, anchor the latest user message at the top.
	// - If the working stream has crossed the viewport height (user message would go off-screen),
	//   collapse any tail spacer and scroll to the middle of the current working stream.
	const handleScrollToBottomAndResetCheckpointCursor = useCallback(() => {
		_handleScrollToBottomAndResetCheckpointCursor()
		const shouldAnchorUserMessage = (isStreaming || isWaitingForCallback) && latestUserFeedbackIndex !== undefined

		if (shouldAnchorUserMessage) {
			const container = scrollContainerRef.current
			const viewportHeight = container?.clientHeight ?? 0
			const promptEl = container?.querySelector<HTMLElement>(`[data-index="${latestUserFeedbackIndex}"]`)
			const lastEl = container?.querySelector<HTMLElement>(`[data-index="${displayedMessages.length - 1}"]`)
			const turnExceedsViewport =
				viewportHeight > 0 &&
				((promptEl &&
					lastEl &&
					lastEl.getBoundingClientRect().bottom - promptEl.getBoundingClientRect().top >=
						viewportHeight - 60) ||
					(!promptEl && Boolean(lastEl)))

			if (!turnExceedsViewport) {
				const initialSpacer = viewportHeight > 120 ? Math.max(16, viewportHeight - 100) : 16
				anchoredPromptIndexRef.current = latestUserFeedbackIndex
				manualTailExpansionRef.current = false
				footerMinHeightRef.current = initialSpacer
				setFooterMinHeight(initialSpacer)
				navigateToIndex2(latestUserFeedbackIndex)
				return
			}

			// Working stream exceeds viewport height: collapse spacer and center around
			// the midpoint of the current working stream (so the active output sits near mid-screen).
			if (footerMinHeightRef.current > 16) {
				anchoredPromptIndexRef.current = null
				manualTailExpansionRef.current = false
				footerMinHeightRef.current = 16
				setFooterMinHeight(16)
			}
			if (container && lastEl) {
				const containerRect = container.getBoundingClientRect()
				const streamBottom = lastEl.getBoundingClientRect().bottom - containerRect.top + container.scrollTop
				const streamTop = promptEl
					? promptEl.getBoundingClientRect().bottom - containerRect.top + container.scrollTop
					: Math.max(0, streamBottom - viewportHeight)
				const streamMid = streamTop + (streamBottom - streamTop) * 0.5
				const maxScrollTop = Math.max(0, container.scrollHeight - viewportHeight)
				const targetTop = Math.max(0, Math.min(maxScrollTop, streamMid - viewportHeight * 0.5))
				requestAnimationFrame(() => {
					container.scrollTo({ top: targetTop, behavior: "auto" })
				})
				return
			}
		}

		// Collapse any tail spacer before jumping to the bottom so clicking "Jump to bottom"
		// (or "Working..." on a turn taller than the viewport) never scrolls into empty space.
		if (footerMinHeightRef.current > 16) {
			anchoredPromptIndexRef.current = null
			manualTailExpansionRef.current = false
			footerMinHeightRef.current = 16
			setFooterMinHeight(16)
		}
		handleScrollToBottomClick2()
		requestAnimationFrame(() => {
			handleScrollToBottomClick2()
		})
	}, [
		_handleScrollToBottomAndResetCheckpointCursor,
		displayedMessages.length,
		handleScrollToBottomClick2,
		isStreaming,
		isWaitingForCallback,
		latestUserFeedbackIndex,
		navigateToIndex2,
		scrollContainerRef,
	])

	useEffect(() => {
		const activeKey = activeTabId || currentTaskId || currentTaskItem?.id
		const prev = prevUserFeedbackKeyRef.current
		prevUserFeedbackKeyRef.current = { taskId: activeKey, ts: latestUserFeedbackTs }

		// Reset spacer when switching tasks/tabs
		if (prev.taskId !== activeKey) {
			pendingAnchorNewPromptRef.current = false
			anchoredPromptIndexRef.current = null
			manualTailExpansionRef.current = false
			setFooterMinHeight(16)
			return
		}

		if (
			pendingAnchorNewPromptRef.current &&
			latestUserFeedbackTs !== undefined &&
			latestUserFeedbackIndex !== undefined &&
			latestUserFeedbackTs > (prev.ts ?? 0)
		) {
			pendingAnchorNewPromptRef.current = false
			anchoredPromptIndexRef.current = latestUserFeedbackIndex
			manualTailExpansionRef.current = false
			// Size the tail spacer to the viewport so the newly sent user message can
			// immediately scroll to the top of the viewport instead of dead-ending near
			// the bottom while the response is still short.
			const viewportHeight = scrollContainerRef.current?.clientHeight ?? 0
			const initialSpacer = viewportHeight > 120 ? Math.max(16, viewportHeight - 100) : 16
			footerMinHeightRef.current = initialSpacer
			setFooterMinHeight(initialSpacer)

			// Route through the scroll lifecycle so the navigation lock and
			// USER_BROWSING_HISTORY phase suppress followOutput. A raw scrollToIndex
			// left the phase in ANCHORED_FOLLOWING, so the streaming response yanked
			// the view back to the bottom and the prompt did not stay pinned on top.
			scrollLifecycleRef.current?.navigateToIndex(latestUserFeedbackIndex)
		}
	}, [
		activeTabId,
		currentTaskId,
		currentTaskItem?.id,
		latestUserFeedbackTs,
		latestUserFeedbackIndex,
		scrollContainerRef,
		virtuosoRef,
	])

	// ── Grow the tail spacer when the user scrolls past the end ──
	// Without this the newest prompt dead-ends mid-screen on turns shorter than
	// the viewport: scrolling stops while the prompt still sits halfway down.
	useEffect(() => {
		const container = scrollContainerRef.current
		if (!container || latestUserFeedbackIndex === undefined) return
		const promptIdx = latestUserFeedbackIndex

		const handleWheel = (event: WheelEvent) => {
			if (event.deltaY <= 0) return
			// Only react at the physical end of the transcript.
			if (container.scrollTop + container.clientHeight < container.scrollHeight - 2) return

			const promptEl = container.querySelector<HTMLElement>(`[data-index="${promptIdx}"]`)
			if (!promptEl) return
			const deficit = promptEl.getBoundingClientRect().top - container.getBoundingClientRect().top
			if (!needsTailGrowth(deficit)) return

			const nextHeight = nextTailFooterHeight({
				deficit,
				footerHeight: footerMinHeightRef.current,
				viewportHeight: container.clientHeight,
				deltaY: event.deltaY,
			})
			if (nextHeight <= footerMinHeightRef.current) return

			manualTailExpansionRef.current = true
			footerMinHeightRef.current = nextHeight
			setFooterMinHeight(nextHeight)
			// The wheel was a deliberate read attempt: stop auto-following so new
			// output cannot yank the viewport back to the bottom.
			enterUserBrowsingHistory2("tail-overflow")
		}

		container.addEventListener("wheel", handleWheel, { passive: true })
		return () => container.removeEventListener("wheel", handleWheel)
	}, [latestUserFeedbackIndex, scrollContainerRef])

	// Collapse the bottom spacer once the model finishes working or when the new turn fills the viewport
	useEffect(() => {
		if (footerMinHeight <= 16) return
		if (manualTailExpansionRef.current) return
		if (!isStreaming && !isWaitingForCallback && !pendingAnchorNewPromptRef.current) {
			// Give a brief moment for the final message to settle before collapsing if not streaming
			const timer = setTimeout(() => {
				if (!isStreaming && !isWaitingForCallback && !manualTailExpansionRef.current) {
					anchoredPromptIndexRef.current = null
					setFooterMinHeight(16)
				}
			}, 600)
			return () => clearTimeout(timer)
		}
		if (anchoredPromptIndexRef.current === null) return
		const promptIdx = latestUserFeedbackIndex ?? anchoredPromptIndexRef.current
		const container = scrollContainerRef.current
		if (!container) return
		const promptEl = container.querySelector<HTMLElement>(`[data-index="${promptIdx}"]`)
		if (!promptEl) return
		const containerRect = container.getBoundingClientRect()
		const promptTop = promptEl.getBoundingClientRect().top
		const lastIdx = displayedMessages.length - 1
		const lastEl = container.querySelector<HTMLElement>(`[data-index="${lastIdx}"]`)
		if (!lastEl) return
		const turnHeight = lastEl.getBoundingClientRect().bottom - promptTop
		const remainingSpacer = Math.max(16, containerRect.height - 140 - turnHeight)
		if (turnHeight >= containerRect.height - 60 || remainingSpacer <= 16) {
			anchoredPromptIndexRef.current = null
			setFooterMinHeight(16)
			if (scrollPhaseRef2.current !== "USER_BROWSING_HISTORY") {
				scrollToBottomAuto2()
			}
		} else if (Math.abs(remainingSpacer - footerMinHeight) > 8) {
			setFooterMinHeight(remainingSpacer)
		}
	}, [
		displayedMessages,
		footerMinHeight,
		isStreaming,
		isWaitingForCallback,
		latestUserFeedbackIndex,
		scrollContainerRef,
		scrollToBottomAuto2,
	])

	const chatVirtuosoComponents = useMemo(
		() => ({
			...virtuosoComponents,
			Header: hasEarlierMessages
				? () => (
						<div className="flex justify-center py-2">
							<button
								type="button"
								onClick={loadEarlierMessages}
								className="px-3 py-1 text-xs rounded-full bg-vscode-button-secondaryBackground hover:bg-vscode-button-secondaryHoverBackground text-vscode-button-secondaryForeground border border-vscode-panel-border cursor-pointer">
								Show earlier messages ({hiddenEarlierCount} more)
							</button>
						</div>
					)
				: undefined,
			Footer: () => <div style={{ minHeight: footerMinHeight }} className="shrink-0" />,
		}),
		[virtuosoComponents, footerMinHeight, hasEarlierMessages, hiddenEarlierCount, loadEarlierMessages],
	)

	// Always follow new output. The previous version disabled following while the
	// prompt-anchor spacer was active, so when the turn ended the list stayed
	// anchored at the earlier user message and the view jumped back to it.
	const followOutputWithAnchor = useCallback(
		(isAtBottom?: boolean) => followOutputCallback2(isAtBottom),
		[followOutputCallback2],
	)

	// ── Row expansion → notify scroll lifecycle ──
	const prevExpandedRef = useRef<Record<number, boolean>>({})
	useEffect(() => {
		const prev = prevExpandedRef.current
		let wasExpanded = false
		for (const [tsKey, isExpanded] of Object.entries(expandedRows)) {
			if (isExpanded && !(prev[Number(tsKey)] ?? false)) {
				wasExpanded = true
				break
			}
		}
		if (wasExpanded) {
			enterUserBrowsingHistory2("row-expansion")
		}
		prevExpandedRef.current = expandedRows
	}, [expandedRows, enterUserBrowsingHistory2])

	const [visibleRange, setVisibleRange] = useState<{ startIndex: number; endIndex: number }>({
		startIndex: 0,
		endIndex: 0,
	})
	const visibleRangeRef = useRef(visibleRange)
	visibleRangeRef.current = visibleRange

	const updateStickyRange = useCallback(
		(fallbackRange?: { startIndex: number; endIndex: number }) => {
			const container = scrollContainerRef.current
			const baseRange = fallbackRange ?? visibleRangeRef.current
			if (!container) {
				if (fallbackRange) setVisibleRange(fallbackRange)
				return
			}
			const containerRect = container.getBoundingClientRect()
			const itemEls = container.querySelectorAll<HTMLElement>("[data-index]")
			if (itemEls.length === 0) {
				if (fallbackRange) setVisibleRange(fallbackRange)
				return
			}
			let firstVisibleIndex: number | null = null
			let lastVisibleIndex: number | null = null
			const topThreshold = containerRect.top + 32
			itemEls.forEach((el) => {
				const idxAttr = el.getAttribute("data-index")
				if (idxAttr === null) return
				const idx = Number(idxAttr)
				if (Number.isNaN(idx)) return
				const rect = el.getBoundingClientRect()
				if (rect.bottom > topThreshold && firstVisibleIndex === null) {
					firstVisibleIndex = idx
				}
				if (rect.top < containerRect.bottom && rect.bottom > containerRect.top) {
					lastVisibleIndex = idx
				}
			})
			const nextStart = firstVisibleIndex ?? baseRange.startIndex
			const nextEnd = lastVisibleIndex ?? baseRange.endIndex
			setVisibleRange((prev) =>
				prev.startIndex === nextStart && prev.endIndex === nextEnd
					? prev
					: { startIndex: nextStart, endIndex: nextEnd },
			)
		},
		[scrollContainerRef],
	)

	useEffect(() => {
		const container = scrollContainerRef.current
		if (!container) return
		let rafId: number | null = null
		const onScroll = () => {
			if (rafId !== null) return
			rafId = requestAnimationFrame(() => {
				rafId = null
				updateStickyRange()
			})
		}
		container.addEventListener("scroll", onScroll, { passive: true })
		return () => {
			container.removeEventListener("scroll", onScroll)
			if (rafId !== null) cancelAnimationFrame(rafId)
		}
	}, [scrollContainerRef, updateStickyRange, displayedMessages.length])

	const handleRangeChanged = useCallback(
		(range: { startIndex: number; endIndex: number }) => {
			_handleRangeChanged?.(range)
			updateStickyRange(range)
		},
		[_handleRangeChanged, updateStickyRange],
	)

	const handleNavigateToMessageSafe = useCallback(
		(ts: number) => {
			const messageIndex = displayedMessages.findIndex((msg) => msg.ts === ts)
			if (messageIndex >= 0) {
				navigateToIndex2(messageIndex)
			}
		},
		[displayedMessages, navigateToIndex2],
	)

	const handleJumpToMessage = useCallback(
		(index: number) => {
			if (index >= displayedMessages.length - 1) {
				handleScrollToBottomAndResetCheckpointCursor()
			} else {
				navigateToIndex2(index)
			}
		},
		[displayedMessages.length, handleScrollToBottomAndResetCheckpointCursor, navigateToIndex2],
	)

	// ── itemContent: Virtuoso item renderer (needs child components) ──
	const renderChatRow = useCallback(
		(msgItem: MirrorMessage, isLastItem: boolean, nextMessage?: MirrorMessage) => {
			const hasCheckpoint = modifiedMessages.some((message) => message.say === "checkpoint_saved")

			const isAskTool = msgItem.type === "ask" && msgItem.ask === "tool"
			const isUpdateTodoList = isAskTool && msgItem.text?.includes("updateTodoList")
			const previousTodos = isUpdateTodoList ? getPreviousTodos(displayedMessages, msgItem.ts) : undefined

			let childTaskId: string | undefined = undefined
			let isFollowedBySubtaskResult: boolean | undefined = undefined
			if (isAskTool && msgItem.text?.includes("newTask")) {
				const newTaskMessages = displayedMessages.filter((msg) => {
					if (msg.type === "ask" && msg.ask === "tool") {
						const t = safeJsonParse<MirrorSayTool>(msg.text)
						return t?.tool === "newTask"
					}
					return false
				})
				const thisNewTaskIndex = newTaskMessages.findIndex((msg) => msg.ts === msgItem.ts)
				const childIds = currentTaskItem?.childIds || []
				childTaskId =
					thisNewTaskIndex >= 0 && thisNewTaskIndex < childIds.length ? childIds[thisNewTaskIndex] : undefined

				isFollowedBySubtaskResult = nextMessage?.type === "say" && nextMessage?.say === "subtask_result"
			}

			return (
				<ChatRow
					key={msgItem.ts}
					message={msgItem}
					isExpanded={expandedRows[msgItem.ts] || false}
					onToggleExpand={msg.toggleRowExpansion}
					lastModifiedMessage={modifiedMessages.at(-1)}
					isLast={isLastItem}
					onHeightChange={handleRowHeightChange2}
					isStreaming={isStreaming}
					onSuggestionClick={handleSuggestionClickInRow}
					onBatchFileResponse={handleBatchFileResponse}
					onFollowUpUnmount={handleFollowUpUnmount}
					isFollowUpAnswered={msgItem.isAnswered === true || msgItem.ts === currentFollowUpTs}
					isFollowUpAutoApprovalPaused={msg.isFollowUpAutoApprovalPaused}
					editable={
						isAskTool &&
						(() => {
							let tool: any = {}
							try {
								tool = JSON.parse(msgItem.text || "{}")
							} catch (_) {
								if (msgItem.text?.includes("updateTodoList")) {
									tool = { tool: "updateTodoList" }
								}
							}
							return tool.tool === "updateTodoList" && enableButtons && !!primaryButtonText
						})()
					}
					hasCheckpoint={hasCheckpoint}
					onJumpToPreviousCheckpoint={handleScrollToLatestCheckpoint}
					isSticky={false}
					onNavigateToMessage={handleNavigateToMessageSafe}
					previousTodos={previousTodos}
					childTaskId={childTaskId}
					isFollowedBySubtaskResult={isFollowedBySubtaskResult}
				/>
			)
		},
		[
			expandedRows,
			msg.toggleRowExpansion,
			modifiedMessages,
			displayedMessages,
			currentTaskItem,
			handleRowHeightChange2,
			isStreaming,
			handleSuggestionClickInRow,
			handleBatchFileResponse,
			handleFollowUpUnmount,
			currentFollowUpTs,
			msg.isFollowUpAutoApprovalPaused,
			enableButtons,
			primaryButtonText,
			handleScrollToLatestCheckpoint,
			handleNavigateToMessageSafe,
		],
	)

	const itemContent = useCallback(
		(index: number, messageOrGroup: MirrorMessage) => {
			if ((messageOrGroup as any).say === "work_group") {
				const workItems: MirrorMessage[] = (messageOrGroup as any).workGroupItems || []
				const durationMs: number = (messageOrGroup as any).workGroupDurationMs ?? 1000
				const isLastGroup = index === displayedMessages.length - 1
				const hasActiveTerminals = isWaitingForCallback || activeTerminals.length > 0
				return (
					<WorkGroupRow
						items={workItems}
						durationMs={durationMs}
						isWorking={isLastGroup && (isStreaming || hasActiveTerminals)}
						renderItem={(item, idx) => {
							const workIdx = workItems.indexOf(item)
							const resolvedIdx = workIdx >= 0 ? workIdx : idx
							return renderChatRow(
								item,
								isLastGroup && resolvedIdx === workItems.length - 1,
								workItems[resolvedIdx + 1],
							)
						}}
					/>
				)
			}

			return renderChatRow(messageOrGroup, index === displayedMessages.length - 1, displayedMessages[index + 1])
		},
		[displayedMessages, isStreaming, isWaitingForCallback, activeTerminals.length, renderChatRow],
	)

	// ── Imperative handle (acceptInput) ──
	useImperativeHandle(ref, () => ({
		acceptInput: () => {
			const hasInput = inputValue.trim() || selectedImages.length > 0

			if (enableButtons && primaryButtonText && mirrorAskRef.current !== "command_output") {
				handlePrimaryButtonClick(inputValue, selectedImages)
			} else if (!isProfileDisabled && hasInput) {
				handleSendMessage(inputValue, selectedImages)
			}
		},
	}))

	// ── Button visibility ──
	const areButtonsVisible = Boolean(primaryButtonText || secondaryButtonText)

	// ── Select images handler ──
	const selectImages = useCallback(() => vscode.postMessage({ type: "selectImages" }), [])

	const [showImageNotSupportedDialog, setShowImageNotSupportedDialog] = useState(false)
	const [pendingSendAction, setPendingSendAction] = useState<"send" | "enqueue" | null>(null)

	const modelSupportsImages = model?.supportsImages ?? true

	const handleRequestSend = useCallback(() => {
		if (selectedImages.length > 0 && !modelSupportsImages) {
			setPendingSendAction("send")
			setShowImageNotSupportedDialog(true)
			return
		}
		handleSendMessage(inputValue, selectedImages)
	}, [selectedImages, modelSupportsImages, handleSendMessage, inputValue])

	const handleRequestEnqueue = useCallback(() => {
		if (selectedImages.length > 0 && !modelSupportsImages) {
			setPendingSendAction("enqueue")
			setShowImageNotSupportedDialog(true)
			return
		}
		handleEnqueueCurrentMessage()
	}, [selectedImages, modelSupportsImages, handleEnqueueCurrentMessage])

	const handleContinueWithoutImages = useCallback(() => {
		setShowImageNotSupportedDialog(false)
		setSelectedImages([])
		if (pendingSendAction === "enqueue") {
			handleEnqueueCurrentMessage([])
		} else {
			handleSendMessage(inputValue, [])
		}
		setPendingSendAction(null)
	}, [pendingSendAction, setSelectedImages, handleEnqueueCurrentMessage, handleSendMessage, inputValue])

	// ── Render ──
	return (
		<div
			data-testid="chat-view"
			className={isHidden ? "hidden" : "fixed top-0 left-0 right-0 bottom-0 flex flex-col overflow-hidden"}>
			{(showAnnouncement || showAnnouncementModal) && (
				<Announcement
					hideAnnouncement={() => {
						if (showAnnouncementModal) {
							setShowAnnouncementModal(false)
						}
						if (showAnnouncement) {
							hideAnnouncement()
						}
					}}
				/>
			)}
			<ChatToolbar
				task={task}
				modelActivity={modelActivity}
				currentTaskItem={currentTaskItem}
				apiMetrics={apiMetrics}
				aggregatedCostsMap={aggregatedCostsMap}
				activeHeaderPanel={activeHeaderPanel}
				setActiveHeaderPanel={setActiveHeaderPanel}
				latestTodos={latestTodos}
				sendingDisabled={sendingDisabled}
				modelId={modelId}
				model={model}
				apiConfiguration={apiConfiguration}
				setShowRetiredProviderWarning={setShowRetiredProviderWarning}
				handleCondenseContext={handleCondenseContext}
				t={t}
				currentSessionId={currentSessionId}
				sessionNames={sessionNames}
				sessionNotes={sessionNotes}
			/>
			{!disableTabBar && <TabBar tabs={tabs} activeTabId={activeTabId} />}

			{!task && <ChatWelcomeContent taskHistoryLength={taskHistory.length} />}

			{task && (
				<>
					{checkpointWarning && (
						<div className="px-3 shrink-0 mb-2">
							<CheckpointWarning warning={checkpointWarning} />
						</div>
					)}
					<div className="relative grow min-h-0 min-w-0 max-w-full">
						<Virtuoso
							ref={virtuosoRef as any}
							scrollerRef={(ref) => {
								;(scrollContainerRef as any).current = ref as HTMLDivElement | null
							}}
							key={
								activeTabId ||
								currentTaskId ||
								currentTaskItem?.id ||
								(task?.ts ? String(task.ts) : "chat-virtuoso")
							}
							style={{ position: "absolute", inset: 0 }}
							className="scrollable overflow-y-auto overflow-x-hidden min-w-0 max-w-full"
							increaseViewportBy={{ top: 800, bottom: 800 }}
							initialTopMostItemIndex={
								displayedMessages.length > 0 ? { index: displayedMessages.length - 1, align: "end" } : 0
							}
							data={displayedMessages}
							itemContent={itemContent}
							followOutput={followOutputWithAnchor}
							atBottomStateChange={atBottomStateChangeCallback2}
							atBottomThreshold={48}
							rangeChanged={handleRangeChanged}
							components={chatVirtuosoComponents}
						/>
						<StickyUserMessageHud
							displayedMessages={displayedMessages}
							visibleRange={visibleRange}
							onJumpToMessage={handleJumpToMessage}
							hasFloatingChatHud={showScrollToBottom2}
						/>
						<FloatingChatHud
							show={showScrollToBottom2}
							isStreaming={isStreaming}
							isWaitingForCallback={isWaitingForCallback}
							lastMessage={displayedMessages[displayedMessages.length - 1]}
							hasLatestCheckpoint={hasLatestCheckpoint}
							onScrollToBottom={handleScrollToBottomAndResetCheckpointCursor}
							onScrollToCheckpoint={handleScrollToLatestCheckpoint}
						/>
					</div>
					{areButtonsVisible && (
						<ChatActionBar
							primaryButtonText={primaryButtonText}
							secondaryButtonText={secondaryButtonText}
							enableButtons={enableButtons}
							inputValue={inputValue}
							selectedImages={selectedImages}
							onPrimaryButtonClick={(text, images) =>
								handlePrimaryButtonClick(text ?? inputValue, images ?? selectedImages)
							}
							onSecondaryButtonClick={(text, images) =>
								handleSecondaryButtonClick(text ?? inputValue, images ?? selectedImages)
							}
							t={t}
						/>
					)}
				</>
			)}

			<QueuedMessages
				queue={effectiveQueue}
				onRemove={(index) => {
					if (effectiveQueue[index]) {
						const queuedMsg = effectiveQueue[index]
						removeOptimisticQueueItem(queuedMsg.id, queuedMsg.text)
						const targetTaskId = activeTabId || currentTaskId
						vscode.postMessage({
							type: "removeQueuedMessage",
							text: queuedMsg.id,
							...(targetTaskId ? { taskId: targetTaskId } : {}),
							payload: {
								id: queuedMsg.id,
								text: queuedMsg.text,
							},
						})
					}
				}}
				onUpdate={(index, newText) => {
					if (effectiveQueue[index]) {
						const targetTaskId = activeTabId || currentTaskId
						vscode.postMessage({
							type: "editQueuedMessage",
							...(targetTaskId ? { taskId: targetTaskId } : {}),
							payload: {
								id: effectiveQueue[index].id,
								text: newText,
								images: effectiveQueue[index].images,
							},
						})
					}
				}}
				onForceSend={(index) => {
					if (effectiveQueue[index]) {
						const targetTaskId = activeTabId || currentTaskId
						const queuedMsg = effectiveQueue[index]
						removeOptimisticQueueItem(queuedMsg.id, queuedMsg.text)
						appendOptimisticUserMessage(queuedMsg.text, queuedMsg.images)
						scrollLifecycleRef.current?.resetToBottom()
						vscode.postMessage({
							type: "forceSendQueuedMessage",
							text: queuedMsg.id,
							...(targetTaskId ? { taskId: targetTaskId } : {}),
							payload: {
								id: queuedMsg.id,
								text: queuedMsg.text,
								images: queuedMsg.images,
							},
						})
					}
				}}
			/>
			{showRetiredProviderWarning && (
				<div className="px-[15px] py-1">
					<WarningRow
						title={t("chat:retiredProvider.title")}
						message={t(
							apiConfiguration?.apiProvider === "mirror"
								? "chat:retiredProvider.mirrorMessage"
								: "chat:retiredProvider.message",
						)}
						actionText={t("chat:retiredProvider.openSettings")}
						onAction={() => vscode.postMessage({ type: "switchTab", tab: "settings" })}
					/>
				</div>
			)}
			<div className="px-3 mb-1 flex items-center gap-2 flex-wrap empty:hidden">
				{showWorktreesInHomeScreen && <WorktreeSelector />}
				<FileChangesPanel mirrorMessages={messages} fileEdits={fileEdits} />
			</div>
			<ChatTextArea
				ref={textAreaRef as any}
				inputValue={inputValue}
				setInputValue={setInputValue}
				sendingDisabled={sendingDisabled || isProfileDisabled}
				selectApiConfigDisabled={sendingDisabled && mirrorAsk !== "api_req_failed"}
				placeholderText={placeholderText}
				selectedImages={selectedImages}
				setSelectedImages={setSelectedImages}
				onSend={handleRequestSend}
				onSelectImages={selectImages}
				shouldDisableImages={shouldDisableImages}
				supportsImages={modelSupportsImages}
				onHeightChange={() => {
					if (isAtBottomRef2.current && scrollPhaseRef2.current !== "USER_BROWSING_HISTORY") {
						scrollToBottomAuto2()
					}
				}}
				mode={mode}
				setMode={setMode}
				modeShortcutText={modeShortcutText}
				isStreaming={isStreaming}
				messageWillQueue={messageWillQueue}
				onStop={handleStopTask}
				onEnqueueMessage={handleRequestEnqueue}
				modelId={
					apiConfiguration?.apiProvider === "free-router"
						? apiConfiguration?.apiModelId || ""
						: modelPickerConfig
							? (apiConfiguration?.[modelPickerConfig.modelIdKey] as string) || modelId
							: undefined
				}
				modelOptions={modelOptions}
				onModelChange={handleModelChange}
			/>

			{isProfileDisabled && (
				<div className="px-3">
					<ProfileViolationWarning />
				</div>
			)}

			<AlertDialog open={showImageNotSupportedDialog} onOpenChange={setShowImageNotSupportedDialog}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("chat:imageNotSupported.title")}</AlertDialogTitle>
						<AlertDialogDescription>
							{inputValue.trim()
								? t("chat:imageNotSupported.description", {
										model: modelId || t("chat:imageNotSupported.defaultModel"),
									})
								: t("chat:imageNotSupported.descriptionNoText", {
										model: modelId || t("chat:imageNotSupported.defaultModel"),
									})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel onClick={() => setShowImageNotSupportedDialog(false)}>
							{t("chat:cancel.title")}
						</AlertDialogCancel>
						{inputValue.trim().length > 0 && (
							<AlertDialogAction onClick={handleContinueWithoutImages}>
								{t("chat:imageNotSupported.continueWithoutImages")}
							</AlertDialogAction>
						)}
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			<div id="mirror-portal" />
		</div>
	)
}

const ChatView = forwardRef(ChatViewComponent)

export default ChatView
