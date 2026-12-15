/**
 * useChatMessages
 *
 * Extracted from ChatView.tsx (~2,445 lines) to reduce component complexity.
 * Owns all message state, computed values, effects, and callback handlers.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useDeepCompareEffect, useEvent } from "react-use"
import useSound from "use-sound"
import { useExtensionState } from "../../../context/ExtensionStateContext"
import { LRUCache } from "lru-cache"
import removeMd from "remove-markdown"
import { VirtuosoHandle } from "react-virtuoso"

import type {
	MirrorAsk,
	MirrorSayTool,
	MirrorMessage,
	ExtensionMessage,
	AudioType,
	ProviderSettings,
	ModelInfo,
	QueuedMessage,
	SuggestionItem,
} from "@mirror-vs/types"
import { isRetiredProvider, type ProviderName, type RouterModels } from "@mirror-vs/types"

import { findLast, findLastIndex } from "@shared/array"
import { combineApiRequests } from "@shared/combineApiRequests"
import { combineCommandSequences, COMMAND_OUTPUT_STRING } from "@shared/combineCommandSequences"
import { getApiMetrics } from "@shared/getApiMetrics"
import { getAllModes } from "@shared/modes"
import { ProfileValidator } from "@shared/ProfileValidator"
import { getLatestTodo } from "@shared/todo"
import { safeJsonParse } from "@shared/core"

import { vscode } from "@src/utils/vscode"
import { useDebounceEffect } from "@src/utils/useDebounceEffect"
import { appendImages } from "@src/utils/imageUtils"
import { batchConsecutive } from "@src/utils/batchConsecutive"
import { useSelectedModel } from "@src/components/ui/hooks/useSelectedModel"
import { getDefaultModelIdForProvider, getProviderServiceConfig } from "../../settings/utils/providerModelConfig"
import { MODELS_BY_PROVIDER } from "../../settings/constants"

import type { ModelActivity } from "@src/components/welcome/MirrorHero"
import { getModelMaxOutputTokens } from "@shared/api"
import { formatLargeNumber } from "@src/utils/format"
import { MAX_IMAGES_PER_MESSAGE } from "../ChatView"
import { parseCommandAndOutput } from "../CommandExecution"
import { useComposerFocusIntent } from "./useComposerFocusIntent"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UseChatMessagesOptions {
	messages: MirrorMessage[]
	currentTaskItem: any
	currentTaskTodos: any[] | undefined
	apiConfiguration: ProviderSettings | undefined
	organizationAllowList: any
	mode: string
	setMode: (mode: string) => void
	setApiConfiguration: (value: ProviderSettings) => void
	customModes: any[]
	soundEnabled: boolean
	soundVolume: number
	messageQueue: QueuedMessage[]
	isHidden: boolean
	routerModels: RouterModels | undefined
	t: (key: string) => string
	/** From useScrollLifecycle — called when user starts browsing history via row expansion */
	onUserExpandedRow?: (source: string) => void
	/** From useScrollLifecycle — called when user sends a message or submits an action */
	onSendMessage?: () => void
}

export interface UseChatMessagesReturn {
	// ── Refs (stable, for Virtuoso Item) ──
	virtuosoRef: React.RefObject<VirtuosoHandle | null>
	scrollContainerRef: React.RefObject<HTMLDivElement | null>
	textAreaRef: React.RefObject<HTMLTextAreaElement | null>
	inputValueRef: React.MutableRefObject<string>
	displayedMessagesRef: React.MutableRefObject<MirrorMessage[]>
	checkpointJumpCursorRef: React.MutableRefObject<number | null>
	mirrorAskRef: React.MutableRefObject<MirrorAsk | undefined>

	// ── UI State ──
	inputValue: string
	setInputValue: React.Dispatch<React.SetStateAction<string>>
	selectedImages: string[]
	setSelectedImages: React.Dispatch<React.SetStateAction<string[]>>
	currentFollowUpTs: number | null
	modeShortcutText: string
	sendingDisabled: boolean
	setSendingDisabled: React.Dispatch<React.SetStateAction<boolean>>
	mirrorAsk: MirrorAsk | undefined
	setMirrorAsk: React.Dispatch<React.SetStateAction<MirrorAsk | undefined>>
	enableButtons: boolean
	primaryButtonText: string | undefined
	secondaryButtonText: string | undefined
	expandedRows: Record<number, boolean>
	activeHeaderPanel: "stats" | "todos" | "notes" | "none"
	setActiveHeaderPanel: React.Dispatch<React.SetStateAction<"stats" | "todos" | "notes" | "none">>
	checkpointWarning: { type: "WAIT_TIMEOUT" | "INIT_TIMEOUT"; timeout: number } | undefined
	isCondensing: boolean
	isFollowUpAutoApprovalPaused: boolean
	isProfileDisabled: boolean
	optimisticQueue: QueuedMessage[]
	effectiveQueue: QueuedMessage[]
	removeOptimisticQueueItem: (id: string, text?: string) => void
	showRetiredProviderWarning: boolean
	setShowRetiredProviderWarning: React.Dispatch<React.SetStateAction<boolean>>
	aggregatedCostsMap: Map<string, { totalCost: number; ownCost: number; childrenCost: number }>
	showAnnouncementModal: boolean
	setShowAnnouncementModal: React.Dispatch<React.SetStateAction<boolean>>
	messageLimit: number
	setMessageLimit: React.Dispatch<React.SetStateAction<number>>
	hasEarlierMessages: boolean
	hiddenEarlierCount: number
	loadEarlierMessages: () => void

	// ── Computed values ──
	task: MirrorMessage | undefined
	latestTodos: any[] | undefined
	apiMetrics: ReturnType<typeof getApiMetrics>
	modifiedMessages: MirrorMessage[]
	visibleMessages: MirrorMessage[]
	groupedMessages: MirrorMessage[]
	displayedMessages: MirrorMessage[]
	checkpointIndices: number[]
	hasLatestCheckpoint: boolean
	isStreaming: boolean
	messageWillQueue: boolean
	modelActivity: ModelActivity
	lastMessage: MirrorMessage | undefined
	modelPickerConfig: {
		modelIdKey:
			| "apiModelId"
			| "openRouterModelId"
			| "requestyModelId"
			| "unboundModelId"
			| "litellmModelId"
			| "vercelAiGatewayModelId"
			| "openAiModelId"
			| "ollamaModelId"
			| "lmStudioModelId"
			| "vsCodeLmModelSelector"
			| "customModelId"
		models: Record<string, ModelInfo> | null
		defaultModelId: string
		serviceName: string
		serviceUrl: string
	} | null
	modelOptions: Array<{ value: string; label: string }> | undefined
	modelId: string | undefined
	model: ModelInfo | undefined
	latestUserMessage: MirrorMessage | null
	placeholderText: string
	shouldDisableImages: boolean

	// ── Handlers ──
	handleSendMessage: (text: string, images: string[], forceSend?: boolean) => void
	handleSetChatBoxMessage: (text: string, images: string[]) => void
	handleStopTask: () => void
	handleEnqueueCurrentMessage: (imagesOverride?: string[]) => void
	handlePrimaryButtonClick: (text?: string, images?: string[]) => void
	handleSecondaryButtonClick: (text?: string, images?: string[]) => void
	handleSetExpandedRow: (ts: number, expand?: boolean) => void
	toggleRowExpansion: (ts: number) => void
	handleCondenseContext: (taskId: string) => void
	markFollowUpAsAnswered: () => void
	handleChatReset: () => void
	handleModelChange: (newModelId: string) => void
	switchToMode: (modeSlug: string) => void
	handleSuggestionClickInRow: (suggestion: SuggestionItem, event?: React.MouseEvent) => void
	handleBatchFileResponse: (response: { [key: string]: boolean }) => void
	handleFollowUpUnmount: () => void
	playSound: (audioType: AudioType) => void
	handleScrollToBottomAndResetCheckpointCursor: () => void
	handleScrollToLatestCheckpoint: () => void
	handleNavigateToMessage: (ts: number) => void
	handleRangeChanged: (range: { startIndex: number; endIndex: number }) => void
	virtuosoComponents: {
		Item: (props: any) => JSX.Element
	}
}

const playScifiSuccess = (volume: number) => {
	try {
		const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
		if (!AudioContextClass) return
		const ctx = new AudioContextClass()
		const now = ctx.currentTime

		// Subtle, clean two-note warm completion chime (E5 -> B5)
		const notes = [659.25, 987.77]
		notes.forEach((freq, index) => {
			const osc = ctx.createOscillator()
			const gain = ctx.createGain()

			osc.type = "sine"
			const start = now + index * 0.085
			osc.frequency.setValueAtTime(freq, start)

			gain.gain.setValueAtTime(0, start)
			gain.gain.linearRampToValueAtTime(volume * 0.16, start + 0.015)
			gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28)

			osc.connect(gain)
			gain.connect(ctx.destination)

			osc.start(start)
			osc.stop(start + 0.3)
		})
	} catch (e) {
		console.error("Sci-fi sound play error:", e)
	}
}

const playScifiError = (volume: number) => {
	try {
		const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
		if (!AudioContextClass) return
		const ctx = new AudioContextClass()
		const now = ctx.currentTime

		const osc = ctx.createOscillator()
		const gain = ctx.createGain()

		osc.type = "triangle"
		osc.frequency.setValueAtTime(240, now)
		osc.frequency.exponentialRampToValueAtTime(75, now + 0.35)

		const lfo = ctx.createOscillator()
		const lfoGain = ctx.createGain()
		lfo.frequency.value = 14
		lfoGain.gain.value = 35

		lfo.connect(lfoGain)
		lfoGain.connect(osc.frequency)

		gain.gain.setValueAtTime(volume * 0.35, now)
		gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4)

		osc.connect(gain)
		gain.connect(ctx.destination)

		lfo.start(now)
		osc.start(now)

		lfo.stop(now + 0.45)
		osc.stop(now + 0.45)
	} catch (e) {
		console.error("Sci-fi sound play error:", e)
	}
}

const playScifiProgress = (volume: number) => {
	try {
		const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
		if (!AudioContextClass) return
		const ctx = new AudioContextClass()
		const now = ctx.currentTime

		const osc = ctx.createOscillator()
		const gain = ctx.createGain()

		osc.type = "sine"
		osc.frequency.setValueAtTime(880, now)
		osc.frequency.exponentialRampToValueAtTime(440, now + 0.1)

		gain.gain.setValueAtTime(volume * 0.15, now)
		gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1)

		osc.connect(gain)
		gain.connect(ctx.destination)

		osc.start(now)
		osc.stop(now + 0.12)
	} catch (e) {
		console.error("Sci-fi sound play error:", e)
	}
}

const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useChatMessages(options: UseChatMessagesOptions): UseChatMessagesReturn {
	const {
		messages,
		currentTaskItem,
		currentTaskTodos,
		apiConfiguration,
		organizationAllowList,
		mode,
		setMode,
		setApiConfiguration,
		customModes,
		soundEnabled,
		soundVolume,
		messageQueue = [],
		isHidden,
		routerModels,
		t,
		onUserExpandedRow,
		onSendMessage,
	} = options

	const { activeTerminals = [], currentTaskId, activeTabId, tabs = [] } = useExtensionState()

	// ── Tab Drafts & State Isolation ──
	const currentTabId = activeTabId || currentTaskId || undefined
	const tabDraftsRef = useRef<Map<string, { text: string; images: string[] }>>(new Map())
	const prevTabIdRef = useRef<string | undefined>(currentTabId)

	// ── Constants ──
	const [audioBaseUri] = useState(() => {
		return (window as unknown as { AUDIO_BASE_URI?: string }).AUDIO_BASE_URI || ""
	})
	const modeShortcutText = `${isMac ? "⌘" : "Ctrl"} + . ${t("chat:forNextMode")}, ${isMac ? "⌘" : "Ctrl"} + Shift + . ${t("chat:forPreviousMode")}`

	// ── Optimistic User Messages (for instant render on auto-loaded / existing tabs) ──
	const [optimisticUserMessages, setOptimisticUserMessages] = useState<MirrorMessage[]>([])

	useEffect(() => {
		setOptimisticUserMessages([])
	}, [currentTabId, currentTaskItem?.id])

	useEffect(() => {
		if (optimisticUserMessages.length === 0) return
		setOptimisticUserMessages((prev) =>
			prev.filter(
				(opt) =>
					!messages.some(
						(m) =>
							m.say === "user_feedback" && (m.text || "") === (opt.text || "") && m.ts >= opt.ts - 5000,
					),
			),
		)
	}, [messages, optimisticUserMessages.length])

	// ── Optimistic Queue ──
	const [optimisticQueue, setOptimisticQueue] = useState<QueuedMessage[]>([])
	const effectiveQueue = useMemo(() => {
		if (!messageQueue || messageQueue.length === 0) {
			return optimisticQueue
		}
		const backendTexts = new Set(messageQueue.map((m) => m.text))
		const pendingOptimistic = optimisticQueue.filter((m) => !backendTexts.has(m.text))
		return [...messageQueue, ...pendingOptimistic]
	}, [messageQueue, optimisticQueue])

	useEffect(() => {
		if (messageQueue.length > 0) {
			const backendTexts = new Set(messageQueue.map((m) => m.text))
			setOptimisticQueue((prev) => prev.filter((m) => !backendTexts.has(m.text)))
		}
	}, [messageQueue])

	const removeOptimisticQueueItem = useCallback((id: string, text?: string) => {
		setOptimisticQueue((prev) => prev.filter((m) => m.id !== id && (text === undefined || m.text !== text)))
	}, [])

	useEffect(() => {
		if (optimisticQueue.length > 0) {
			const hasMatchingFeedback = messages.some(
				(m) => m.say === "user_feedback" && optimisticQueue.some((q) => q.text === m.text),
			)
			if (hasMatchingFeedback) {
				setOptimisticQueue([])
			}
		}
	}, [messages, optimisticQueue])

	// ── UI State ──
	const [showRetiredProviderWarning, setShowRetiredProviderWarning] = useState(false)
	const [activeHeaderPanel, setActiveHeaderPanel] = useState<"stats" | "todos" | "notes" | "none">("none")
	const [messageLimit, setMessageLimit] = useState(120)

	const providerName = apiConfiguration?.apiProvider
	useEffect(() => {
		setShowRetiredProviderWarning(false)
	}, [providerName])

	const messagesRef = useRef(messages)
	useEffect(() => {
		messagesRef.current = messages
	}, [messages])

	const task = useMemo(() => messages.at(0), [messages])

	const latestTodos = useMemo(() => {
		if (currentTaskTodos && currentTaskTodos.length > 0) {
			const messageBasedTodos = getLatestTodo(messages)
			if (messageBasedTodos && messageBasedTodos.length > 0) {
				return messageBasedTodos
			}
			return currentTaskTodos
		}
		return getLatestTodo(messages)
	}, [messages, currentTaskTodos])

	const modifiedMessages = useMemo(() => combineApiRequests(combineCommandSequences(messages)), [messages])

	const apiMetrics = useMemo(() => getApiMetrics(modifiedMessages), [modifiedMessages])

	const [inputValue, setInputValue] = useState("")
	const inputValueRef = useRef(inputValue)
	const textAreaRef = useRef<HTMLTextAreaElement>(null)
	const focusIntentRef = useComposerFocusIntent(textAreaRef)
	const [sendingDisabled, setSendingDisabled] = useState(false)
	const [selectedImages, setSelectedImages] = useState<string[]>([])

	// Sync per-tab input drafts when switching tabs
	useEffect(() => {
		if (prevTabIdRef.current !== currentTabId) {
			if (prevTabIdRef.current) {
				tabDraftsRef.current.set(prevTabIdRef.current, {
					text: inputValueRef.current,
					images: selectedImages,
				})
			}
			const newDraft = currentTabId ? tabDraftsRef.current.get(currentTabId) : undefined
			setInputValue(newDraft?.text || "")
			setSelectedImages(newDraft?.images || [])
			prevTabIdRef.current = currentTabId
			setOptimisticQueue([])
		}
	}, [currentTabId, selectedImages])

	const [mirrorAsk, setMirrorAsk] = useState<MirrorAsk | undefined>(undefined)
	const [enableButtons, setEnableButtons] = useState<boolean>(false)
	const [primaryButtonText, setPrimaryButtonText] = useState<string | undefined>(undefined)
	const [secondaryButtonText, setSecondaryButtonText] = useState<string | undefined>(undefined)
	const [_didClickCancel, setDidClickCancel] = useState(false)
	const virtuosoRef = useRef<VirtuosoHandle>(null)
	const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({})
	const prevExpandedRowsRef = useRef<Record<number, boolean>>()
	const scrollContainerRef = useRef<HTMLDivElement>(null)
	const lastTtsRef = useRef<string>("")
	const [wasStreaming, setWasStreaming] = useState<boolean>(false)
	const [checkpointWarning, setCheckpointWarning] = useState<
		{ type: "WAIT_TIMEOUT" | "INIT_TIMEOUT"; timeout: number } | undefined
	>(undefined)
	const [isCondensing, setIsCondensing] = useState<boolean>(false)
	const [showAnnouncementModal, setShowAnnouncementModal] = useState(false)
	const everVisibleMessagesTsRef = useRef<LRUCache<number, boolean>>(
		new LRUCache({
			max: 100,
			ttl: 1000 * 60 * 5,
		}),
	)
	const autoApproveTimeoutRef = useRef<NodeJS.Timeout | null>(null)
	const userRespondedRef = useRef<boolean>(false)
	const [currentFollowUpTs, setCurrentFollowUpTs] = useState<number | null>(null)
	const [aggregatedCostsMap, setAggregatedCostsMap] = useState<
		Map<
			string,
			{
				totalCost: number
				ownCost: number
				childrenCost: number
			}
		>
	>(new Map())

	const mirrorAskRef = useRef(mirrorAsk)
	useEffect(() => {
		mirrorAskRef.current = mirrorAsk
	}, [mirrorAsk])

	useEffect(() => {
		inputValueRef.current = inputValue
	}, [inputValue])

	const isFollowUpAutoApprovalPaused = useMemo(() => {
		return !!(inputValue && inputValue.trim().length > 0 && mirrorAsk === "followup")
	}, [inputValue, mirrorAsk])

	useEffect(() => {
		if (isFollowUpAutoApprovalPaused) {
			vscode.postMessage({ type: "cancelAutoApproval" })
		}
	}, [isFollowUpAutoApprovalPaused])

	const isProfileDisabled = useMemo(
		() => !!apiConfiguration && !ProfileValidator.isProfileAllowed(apiConfiguration, organizationAllowList),
		[apiConfiguration, organizationAllowList],
	)

	const lastMessage = useMemo(() => messages.at(-1), [messages])
	const secondLastMessage = useMemo(() => messages.at(-2), [messages])

	// ── Sound ──
	const volume = typeof soundVolume === "number" ? soundVolume : 0.5
	const [playNotification] = useSound(`${audioBaseUri}/notification.wav`, {
		volume,
		soundEnabled,
		interrupt: true,
	})
	const [playCelebration] = useSound(`${audioBaseUri}/celebration.wav`, {
		volume,
		soundEnabled,
		interrupt: true,
	})
	const [playProgressLoop] = useSound(`${audioBaseUri}/progress_loop.wav`, {
		volume,
		soundEnabled,
		interrupt: true,
	})

	const { soundTheme = "classic" } = useExtensionState()
	const lastPlayedRef = useRef<Record<string, number>>({})
	const lastPlayedCelebrationTsRef = useRef<number | null>(null)

	const playSound = useCallback(
		(audioType: AudioType) => {
			if (!soundEnabled) {
				return
			}

			const now = Date.now()
			const lastPlayed = lastPlayedRef.current[audioType] ?? 0
			const cooldownMs = audioType === "celebration" ? 1500 : 100
			if (now - lastPlayed < cooldownMs) {
				return
			}
			lastPlayedRef.current[audioType] = now

			if (soundTheme === "scifi") {
				switch (audioType) {
					case "notification":
						// Play synthesized sci-fi warning sweep
						playScifiError(volume)
						break
					case "celebration":
						// Play synthesized sci-fi success chime arpeggio
						playScifiSuccess(volume)
						break
					case "progress_loop":
						// Play synthesized sci-fi click
						playScifiProgress(volume)
						break
					default:
						console.warn(`Unknown audio type: ${audioType}`)
				}
				return
			}

			switch (audioType) {
				case "notification":
					playNotification()
					break
				case "celebration":
					playCelebration()
					break
				case "progress_loop":
					playProgressLoop()
					break
				default:
					console.warn(`Unknown audio type: ${audioType}`)
			}
		},
		[soundEnabled, soundTheme, volume, playNotification, playCelebration, playProgressLoop],
	)

	function playTts(text: string) {
		vscode.postMessage({ type: "playTts", text })
	}

	// ── Main ask/say effect ──
	useDeepCompareEffect(() => {
		if (lastMessage) {
			switch (lastMessage.type) {
				case "ask":
					userRespondedRef.current = false
					const isPartial = lastMessage.partial === true
					if (
						lastMessage.isAnswered === true &&
						(lastMessage.ask === "tool" ||
							lastMessage.ask === "command" ||
							lastMessage.ask === "use_mcp_server")
					) {
						setSendingDisabled(false)
						setMirrorAsk(undefined)
						setEnableButtons(false)
						setPrimaryButtonText(undefined)
						setSecondaryButtonText(undefined)
						break
					}
					switch (lastMessage.ask) {
						case "api_req_failed":
							playSound("progress_loop")
							setSendingDisabled(true)
							setMirrorAsk("api_req_failed")
							setEnableButtons(true)
							setPrimaryButtonText(t("chat:retry.title"))
							setSecondaryButtonText(undefined)
							break
						case "mistake_limit_reached":
							playSound("progress_loop")
							setSendingDisabled(false)
							setMirrorAsk("mistake_limit_reached")
							setEnableButtons(true)
							setPrimaryButtonText(t("chat:proceedAnyways.title"))
							setSecondaryButtonText(undefined)
							break
						case "followup":
							setSendingDisabled(isPartial)
							setMirrorAsk("followup")
							setEnableButtons(true)
							setPrimaryButtonText(undefined)
							setSecondaryButtonText(undefined)
							break
						case "tool":
							setSendingDisabled(isPartial)
							setMirrorAsk("tool")
							setEnableButtons(!isPartial)
							const tool = JSON.parse(lastMessage.text || "{}") as MirrorSayTool
							switch (tool.tool) {
								case "editedExistingFile":
								case "appliedDiff":
								case "newFileCreated":
									if (tool.batchDiffs && Array.isArray(tool.batchDiffs)) {
										setPrimaryButtonText(t("chat:edit-batch.approve.title"))
										setSecondaryButtonText(t("chat:edit-batch.deny.title"))
									} else {
										setPrimaryButtonText(t("chat:save.title"))
										setSecondaryButtonText(t("chat:reject.title"))
									}
									break
								case "generateImage":
									setPrimaryButtonText(t("chat:save.title"))
									setSecondaryButtonText(t("chat:reject.title"))
									break
								case "finishTask":
									setPrimaryButtonText(t("chat:completeSubtaskAndReturn"))
									setSecondaryButtonText(undefined)
									break
								case "readFile":
									if (tool.batchFiles && Array.isArray(tool.batchFiles)) {
										setPrimaryButtonText(t("chat:read-batch.approve.title"))
										setSecondaryButtonText(t("chat:read-batch.deny.title"))
									} else {
										setPrimaryButtonText(t("chat:approve.title"))
										setSecondaryButtonText(t("chat:reject.title"))
									}
									break
								case "listFilesTopLevel":
								case "listFilesRecursive":
									if (tool.batchDirs && Array.isArray(tool.batchDirs)) {
										setPrimaryButtonText(t("chat:list-batch.approve.title"))
										setSecondaryButtonText(t("chat:list-batch.deny.title"))
									} else {
										setPrimaryButtonText(t("chat:approve.title"))
										setSecondaryButtonText(t("chat:reject.title"))
									}
									break
								default:
									setPrimaryButtonText(t("chat:approve.title"))
									setSecondaryButtonText(t("chat:reject.title"))
									break
							}
							break
						case "command": {
							const isExecuting = lastMessage.text?.includes(COMMAND_OUTPUT_STRING)
							// Check if the command is currently in the active terminals list to prevent showing buttons after start
							const cmdStr = lastMessage.text || ""
							const isCurrentlyRunning =
								activeTerminals.some((t) => t.command && cmdStr.includes(t.command)) || isExecuting

							if (isCurrentlyRunning) {
								setSendingDisabled(false)
								setMirrorAsk(undefined)
								setEnableButtons(false)
								setPrimaryButtonText(undefined)
								setSecondaryButtonText(undefined)
							} else {
								setSendingDisabled(isPartial)
								setMirrorAsk("command")
								setEnableButtons(!isPartial)
								setPrimaryButtonText(t("chat:runCommand.title"))
								setSecondaryButtonText(t("chat:reject.title"))
							}
							break
						}
						case "command_output":
							setSendingDisabled(false)
							setMirrorAsk("command_output")
							setEnableButtons(true)
							setPrimaryButtonText(t("chat:proceedWhileRunning.title"))
							setSecondaryButtonText(t("chat:killCommand.title"))
							break
						case "use_mcp_server":
							setSendingDisabled(isPartial)
							setMirrorAsk("use_mcp_server")
							setEnableButtons(!isPartial)
							setPrimaryButtonText(t("chat:approve.title"))
							setSecondaryButtonText(t("chat:reject.title"))
							break
						case "context_truncation":
							setSendingDisabled(true)
							setMirrorAsk("context_truncation")
							setEnableButtons(true)
							setPrimaryButtonText("Remove Older Messages")
							setSecondaryButtonText("Retry Condense")
							break
						case "completion_result":
							if (
								!isPartial &&
								messageQueue.length === 0 &&
								lastMessage.ts !== lastPlayedCelebrationTsRef.current
							) {
								lastPlayedCelebrationTsRef.current = lastMessage.ts
								playSound("celebration")
							}
							setSendingDisabled(isPartial)
							setMirrorAsk("completion_result")
							setEnableButtons(!isPartial)
							setPrimaryButtonText(t("chat:startNewTask.title"))
							setSecondaryButtonText(undefined)
							break
						case "resume_task":
							setSendingDisabled(false)
							setMirrorAsk("resume_task")
							setEnableButtons(true)
							const isCompletedSubtask =
								currentTaskItem?.parentTaskId &&
								messages.some(
									(msg) => msg.ask === "completion_result" || msg.say === "completion_result",
								)
							if (isCompletedSubtask) {
								setPrimaryButtonText(t("chat:startNewTask.title"))
								setSecondaryButtonText(undefined)
							} else {
								setPrimaryButtonText(t("chat:resumeTask.title"))
								setSecondaryButtonText(t("chat:terminate.title"))
							}
							setDidClickCancel(false)
							break
						case "resume_completed_task":
							setSendingDisabled(false)
							setMirrorAsk("resume_completed_task")
							setEnableButtons(true)
							setPrimaryButtonText(t("chat:startNewTask.title"))
							setSecondaryButtonText(undefined)
							setDidClickCancel(false)
							break
					}
					break
				case "say":
					switch (lastMessage.say) {
						case "api_req_retry_delayed":
						case "api_req_rate_limit_wait":
							setSendingDisabled(true)
							break
						case "api_req_started": {
							const info = safeJsonParse<{
								cost?: number
								cancelReason?: string
								streamingFailedMessage?: string
							}>(lastMessage.text)
							const isDoneOrCancelled = Boolean(
								info && (info.cost !== undefined || info.cancelReason || info.streamingFailedMessage),
							)
							setSendingDisabled(!isDoneOrCancelled)
							setMirrorAsk(undefined)
							setEnableButtons(false)
							setPrimaryButtonText(undefined)
							setSecondaryButtonText(undefined)
							break
						}
						case "api_req_finished":
						case "error":
						case "text":
						case "command_output":
						case "mcp_server_request_started":
						case "mcp_server_response":
						case "completion_result":
							break
					}
					break
			}
		}
	}, [lastMessage, secondLastMessage, activeTerminals])

	// Update button text when messages change for subtasks in resume_task state
	useEffect(() => {
		if (mirrorAsk === "resume_task" && currentTaskItem?.parentTaskId) {
			const hasCompletionResult = messages.some(
				(msg) => msg.ask === "completion_result" || msg.say === "completion_result",
			)
			if (hasCompletionResult) {
				setPrimaryButtonText(t("chat:startNewTask.title"))
				setSecondaryButtonText(undefined)
			}
		}
	}, [mirrorAsk, currentTaskItem?.parentTaskId, messages, t])

	useEffect(() => {
		if (messages.length === 0) {
			setSendingDisabled(false)
			setMirrorAsk(undefined)
			setEnableButtons(false)
			setPrimaryButtonText(undefined)
			setSecondaryButtonText(undefined)
		}
	}, [messages.length])

	// Reset UI states when task changes
	useEffect(() => {
		setExpandedRows({})
		everVisibleMessagesTsRef.current.clear()
		setCurrentFollowUpTs(null)
		setIsCondensing(false)

		if (autoApproveTimeoutRef.current) {
			clearTimeout(autoApproveTimeoutRef.current)
			autoApproveTimeoutRef.current = null
		}
		userRespondedRef.current = false
	}, [task?.ts])

	const taskTs = task?.ts

	// Request aggregated costs when task changes and has childIds
	useEffect(() => {
		if (taskTs && currentTaskItem?.childIds && currentTaskItem.childIds.length > 0) {
			vscode.postMessage({
				type: "getTaskWithAggregatedCosts",
				text: currentTaskItem.id,
			})
		}
	}, [taskTs, currentTaskItem?.id, currentTaskItem?.childIds])

	useEffect(() => {
		if (isHidden) {
			everVisibleMessagesTsRef.current.clear()
		}
	}, [isHidden])

	useEffect(() => {
		const cache = everVisibleMessagesTsRef.current
		return () => {
			cache.clear()
		}
	}, [])

	// ── Computed values ──
	const isStreaming = useMemo(() => {
		const lastMsg = modifiedMessages.at(-1)
		const isLastAsk = !!lastMsg?.ask && !lastMsg?.partial

		// If waiting on user response to an ask (followup question, tool approval, resume, etc.), it is NOT streaming
		if (isLastAsk || (mirrorAsk !== undefined && mirrorAsk !== "command_output" && !lastMsg?.partial)) {
			return false
		}

		// Check if active tab status from backend is "streaming" (e.g. executing tool or streaming response)
		const activeTab = tabs.find((t) => t.taskId === currentTabId)
		if (activeTab && activeTab.status === "streaming" && mirrorAsk === undefined) {
			return true
		}

		if (lastMsg?.partial === true) {
			return true
		} else {
			const lastApiReqStarted = findLast(
				modifiedMessages,
				(message: MirrorMessage) => message.say === "api_req_started",
			)

			if (
				lastApiReqStarted &&
				lastApiReqStarted.text !== null &&
				lastApiReqStarted.text !== undefined &&
				lastApiReqStarted.say === "api_req_started"
			) {
				try {
					const info = JSON.parse(lastApiReqStarted.text)
					if (info.cost === undefined && !info.cancelReason && !info.streamingFailedMessage) {
						return true
					}
				} catch {}
			}
		}

		return false
	}, [modifiedMessages, mirrorAsk, tabs, currentTabId])

	const messageWillQueue = useMemo(() => {
		if (!(inputValue.trim() || selectedImages.length > 0)) {
			return false
		}
		const isFirstMessage = messages.length === 0
		if (isFirstMessage) {
			return false
		}
		// command_output is an active ask — treat it like any other ask (responds directly, never queues)
		const isRespondingToAsk = mirrorAsk !== undefined && mirrorAsk !== "command"
		if (isRespondingToAsk) {
			return false
		}
		return isStreaming || mirrorAsk === "command" || messageQueue.length > 0
	}, [inputValue, selectedImages, mirrorAsk, isStreaming, messageQueue.length, messages.length])

	const modelActivity = useMemo((): ModelActivity => {
		if (!isStreaming) {
			return "idle"
		}

		const lastMsg = modifiedMessages.at(-1)
		if (lastMsg?.partial && lastMsg.ask === "tool") {
			try {
				const tool = JSON.parse(lastMsg.text || "{}")
				if (
					tool.tool === "readFile" ||
					tool.tool === "listFilesTopLevel" ||
					tool.tool === "listFilesRecursive"
				) {
					return "reading"
				}
			} catch {
				// ignore
			}
		}

		const lastApiReqStarted = findLast(
			modifiedMessages,
			(message: MirrorMessage) => message.say === "api_req_started",
		)
		if (
			lastApiReqStarted &&
			lastApiReqStarted.text !== null &&
			lastApiReqStarted.text !== undefined &&
			lastApiReqStarted.say === "api_req_started"
		) {
			try {
				const cost = JSON.parse(lastApiReqStarted.text).cost
				if (cost === undefined) {
					return "thinking"
				}
			} catch {
				return "thinking"
			}
		}

		return "writing"
	}, [isStreaming, modifiedMessages])

	// Sync sendingDisabled with streaming state
	useEffect(() => {
		if (!isStreaming && mirrorAsk === undefined && messages.length > 0) {
			setSendingDisabled(false)
		}
	}, [isStreaming, mirrorAsk, messages.length])

	// ── Callbacks ──
	const markFollowUpAsAnswered = useCallback(() => {
		const lastFollowUpMessage = messagesRef.current.findLast((msg: MirrorMessage) => msg.ask === "followup")
		if (lastFollowUpMessage) {
			setCurrentFollowUpTs(lastFollowUpMessage.ts)
		}
	}, [])

	const handleChatReset = useCallback(() => {
		if (autoApproveTimeoutRef.current) {
			clearTimeout(autoApproveTimeoutRef.current)
			autoApproveTimeoutRef.current = null
		}
		userRespondedRef.current = false

		setInputValue("")
		setSendingDisabled(true)
		setSelectedImages([])
		setMirrorAsk(undefined)
		setEnableButtons(false)
		setOptimisticQueue([])
	}, [])

	const handleSendMessage = useCallback(
		(text: string, images: string[], forceSend: boolean = false) => {
			text = text.trim()

			if (text || images.length > 0) {
				if (apiConfiguration?.apiProvider && isRetiredProvider(apiConfiguration.apiProvider)) {
					setShowRetiredProviderWarning(true)
					return
				}

				// Active asks (command, command_output, followup, tool, etc.) respond directly and never queue
				const isRespondingToAsk = !isStreaming && mirrorAskRef.current !== undefined
				// If the chat is empty (first message in a new tab), never queue —
				// send directly as a newTask.
				const isFirstMessageInTab = messagesRef.current.length === 0
				const isTaskBusy = isStreaming || messageQueue.length > 0
				const shouldQueue = !forceSend && !isRespondingToAsk && !isFirstMessageInTab && isTaskBusy

				if (shouldQueue) {
					try {
						console.log("queueMessage", text, images)
						vscode.postMessage({
							type: "queueMessage",
							text,
							images,
							...(currentTabId ? { taskId: currentTabId } : {}),
						})

						setOptimisticQueue((prev) => [
							...prev,
							{
								timestamp: Date.now(),
								id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
								text,
								images: images.length > 0 ? images : undefined,
							},
						])

						setInputValue("")
						setSelectedImages([])
					} catch (error) {
						console.error(
							`Failed to queue message: ${error instanceof Error ? error.message : String(error)}`,
						)
					}

					return
				}

				userRespondedRef.current = true
				onSendMessage?.()

				if (messagesRef.current.length === 0) {
					vscode.postMessage({
						type: "newTask",
						text,
						images,
						sessionMode: "continueOrCreate",
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
				} else if (mirrorAskRef.current) {
					if (mirrorAskRef.current === "followup") {
						markFollowUpAsAnswered()
					}
					// Every ask state accepts a freeform message. Keeping this generic
					// prevents newer ask types (or stale ask UI state) from silently
					// dropping the user's send because they were omitted from a switch.
					vscode.postMessage({
						type: "askResponse",
						askResponse: "messageResponse",
						text,
						images,
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
				} else {
					vscode.postMessage({
						type: "askResponse",
						askResponse: "messageResponse",
						text,
						images,
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
				}

				if (messagesRef.current.length > 0 && (text || images.length > 0)) {
					setOptimisticUserMessages((prev) => [
						...prev,
						{
							ts: Date.now(),
							type: "say",
							say: "user_feedback",
							text,
							images: images.length > 0 ? images : undefined,
						},
					])
				}

				handleChatReset()
				virtuosoRef.current?.scrollToIndex({ index: "LAST", align: "end", behavior: "auto" })
			}
		},
		[
			handleChatReset,
			markFollowUpAsAnswered,
			sendingDisabled,
			isStreaming,
			messageQueue.length,
			apiConfiguration?.apiProvider,
			currentTabId,
		],
	)

	const handleSetChatBoxMessage = useCallback(
		(text: string, images: string[]) => {
			let newValue = text

			if (inputValue !== "") {
				newValue = inputValue + " " + text
			}

			setInputValue(newValue)
			setSelectedImages([...selectedImages, ...images])
		},
		[inputValue, selectedImages],
	)

	const handleStopTask = useCallback(() => {
		vscode.postMessage({ type: "cancelTask", ...(currentTabId ? { taskId: currentTabId } : {}) })
		setDidClickCancel(true)
	}, [setDidClickCancel, currentTabId])

	const handleEnqueueCurrentMessage = useCallback(
		(imagesOverride?: string[]) => {
			const text = inputValue.trim()
			const imagesToSend = imagesOverride !== undefined ? imagesOverride : selectedImages
			if (text || imagesToSend.length > 0) {
				vscode.postMessage({
					type: "queueMessage",
					text,
					images: imagesToSend,
					...(currentTabId ? { taskId: currentTabId } : {}),
				})

				setOptimisticQueue((prev) => [
					...prev,
					{
						timestamp: Date.now(),
						id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
						text,
						images: imagesToSend.length > 0 ? imagesToSend : undefined,
					},
				])

				setInputValue("")
				setSelectedImages([])
			}
		},
		[inputValue, selectedImages, currentTabId],
	)

	const handlePrimaryButtonClick = useCallback(
		(text?: string, images?: string[]) => {
			userRespondedRef.current = true
			onSendMessage?.()

			const trimmedInput = text?.trim()

			switch (mirrorAsk) {
				case "api_req_failed":
				case "command":
				case "tool":
				case "use_mcp_server":
				case "context_truncation":
				case "mistake_limit_reached":
					vscode.postMessage({
						type: "askResponse",
						askResponse: "yesButtonClicked",
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
					break
				case "resume_task":
					const isCompletedSubtaskForClick =
						currentTaskItem?.parentTaskId &&
						messagesRef.current.some(
							(msg) => msg.ask === "completion_result" || msg.say === "completion_result",
						)
					if (!isCompletedSubtaskForClick) {
						vscode.postMessage({
							type: "askResponse",
							askResponse: "yesButtonClicked",
							...(currentTabId ? { taskId: currentTabId } : {}),
						})
					}
					break
				case "completion_result":
				case "resume_completed_task":
					vscode.postMessage({
						type: "newTask",
						text: "",
						images: [],
					})
					break
				case "command_output":
					vscode.postMessage({
						type: "terminalOperation",
						terminalOperation: "continue",
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
					if (trimmedInput || (images && images.length > 0)) {
						vscode.postMessage({
							type: "queueMessage",
							text: trimmedInput || "",
							images: images || [],
							...(currentTabId ? { taskId: currentTabId } : {}),
						})

						setOptimisticQueue((prev) => [
							...prev,
							{
								timestamp: Date.now(),
								id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
								text: trimmedInput || "",
								images: images && images.length > 0 ? images : undefined,
							},
						])

						setInputValue("")
						setSelectedImages([])
					}
					break
			}

			setSendingDisabled(true)
			setMirrorAsk(undefined)
			setEnableButtons(false)
			setPrimaryButtonText(undefined)
			setSecondaryButtonText(undefined)
			virtuosoRef.current?.scrollToIndex({ index: "LAST", align: "end", behavior: "auto" })
		},
		[mirrorAsk, currentTaskItem?.parentTaskId, currentTabId],
	)

	const handleSecondaryButtonClick = useCallback(
		(text?: string, images?: string[]) => {
			userRespondedRef.current = true
			onSendMessage?.()

			const trimmedInput = text?.trim()

			if (isStreaming) {
				vscode.postMessage({ type: "cancelTask", ...(currentTabId ? { taskId: currentTabId } : {}) })
				setDidClickCancel(true)
				return
			}

			switch (mirrorAsk) {
				case "api_req_failed":
				case "mistake_limit_reached":
				case "resume_task":
					break
				case "command":
				case "tool":
				case "use_mcp_server":
				case "context_truncation":
					vscode.postMessage({
						type: "askResponse",
						askResponse: "noButtonClicked",
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
					break
				case "command_output":
					vscode.postMessage({
						type: "terminalOperation",
						terminalOperation: "abort",
						...(currentTabId ? { taskId: currentTabId } : {}),
					})
					break
			}
			setSendingDisabled(true)
			setMirrorAsk(undefined)
			setEnableButtons(false)
		},
		[mirrorAsk, isStreaming, setDidClickCancel, currentTabId],
	)

	// ── Model picker ──
	const { id: modelId, info: model } = useSelectedModel(apiConfiguration)

	const selectImages = useCallback(() => vscode.postMessage({ type: "selectImages" }), [])

	const shouldDisableImages = selectedImages.length >= MAX_IMAGES_PER_MESSAGE

	// Uses the passed-in setApiConfiguration from ExtensionStateContext
	const setApiConfigurationField = useCallback(
		<K extends keyof ProviderSettings>(field: K, value: ProviderSettings[K]) => {
			if (apiConfiguration) {
				setApiConfiguration({ ...apiConfiguration, [field]: value })
			}
		},
		[apiConfiguration, setApiConfiguration],
	)

	const provider = apiConfiguration?.apiProvider as ProviderName | undefined

	const modelPickerConfig = useMemo<{
		modelIdKey:
			| "apiModelId"
			| "openRouterModelId"
			| "requestyModelId"
			| "unboundModelId"
			| "litellmModelId"
			| "vercelAiGatewayModelId"
			| "openAiModelId"
			| "ollamaModelId"
			| "lmStudioModelId"
			| "vsCodeLmModelSelector"
			| "customModelId"
		models: Record<string, ModelInfo> | null
		defaultModelId: string
		serviceName: string
		serviceUrl: string
	} | null>(() => {
		if (!provider || isRetiredProvider(provider) || provider === "free-router") return null

		const routerModelConfigs: Record<
			string,
			{
				modelIdKey:
					| "openRouterModelId"
					| "requestyModelId"
					| "unboundModelId"
					| "litellmModelId"
					| "vercelAiGatewayModelId"
				routerKey: string
			}
		> = {
			openrouter: { modelIdKey: "openRouterModelId", routerKey: "openrouter" },
			requesty: { modelIdKey: "requestyModelId", routerKey: "requesty" },
			unbound: { modelIdKey: "unboundModelId", routerKey: "unbound" },
			litellm: { modelIdKey: "litellmModelId", routerKey: "litellm" },
			"vercel-ai-gateway": { modelIdKey: "vercelAiGatewayModelId", routerKey: "vercel-ai-gateway" },
		}

		if (provider in routerModelConfigs) {
			const config = routerModelConfigs[provider]
			const providerModels = (routerModels as RouterModels | undefined)?.[
				config.routerKey as keyof RouterModels
			] as Record<string, ModelInfo> | undefined
			return {
				modelIdKey: config.modelIdKey,
				models: providerModels ?? null,
				defaultModelId: getDefaultModelIdForProvider(provider),
				serviceName: getProviderServiceConfig(provider).serviceName,
				serviceUrl: getProviderServiceConfig(provider).serviceUrl,
			}
		}

		if (provider === "poe") {
			return {
				modelIdKey: "apiModelId" as const,
				models: (routerModels as RouterModels | undefined)?.poe ?? null,
				defaultModelId: "",
				serviceName: "Poe",
				serviceUrl: "https://poe.com",
			}
		}

		if (provider === "vscode-lm") {
			return {
				modelIdKey: "vsCodeLmModelSelector" as const,
				models: null,
				defaultModelId: "",
				serviceName: "VS Code LM",
				serviceUrl: "",
			}
		}

		if (provider === "custom") {
			return {
				modelIdKey: "customModelId" as const,
				models: null,
				defaultModelId: "",
				serviceName: "Custom API",
				serviceUrl: "",
			}
		}

		if (provider === "openai") {
			return {
				modelIdKey: "openAiModelId",
				models: null,
				defaultModelId: "",
				serviceName: "OpenAI Compatible",
				serviceUrl: "",
			}
		}

		const staticModels = MODELS_BY_PROVIDER[provider]
		if (staticModels) {
			return {
				modelIdKey: "apiModelId",
				models: staticModels,
				defaultModelId: getDefaultModelIdForProvider(provider, apiConfiguration),
				serviceName: getProviderServiceConfig(provider).serviceName,
				serviceUrl: getProviderServiceConfig(provider).serviceUrl,
			}
		}

		return null
	}, [provider, apiConfiguration, routerModels])

	const modelOptions = useMemo(() => {
		if (!modelPickerConfig?.models) return undefined
		const builtIn = Object.keys(modelPickerConfig.models)
		let custom: string[] = []
		try {
			const saved = localStorage.getItem(
				`custom_models_${apiConfiguration?.apiProvider}_${modelPickerConfig.modelIdKey}`,
			)
			if (saved) {
				custom = JSON.parse(saved)
			}
		} catch {}
		let deleted: string[] = []
		try {
			const saved = localStorage.getItem(
				`deleted_models_${apiConfiguration?.apiProvider}_${modelPickerConfig.modelIdKey}`,
			)
			if (saved) {
				deleted = JSON.parse(saved)
			}
		} catch {}
		const currentId = (apiConfiguration?.[modelPickerConfig.modelIdKey] as string) || modelId
		const allKeys = [...new Set([...(currentId ? [currentId] : []), ...builtIn, ...custom])].filter(
			(key) => !deleted.includes(key) || key === currentId,
		)
		return allKeys.map((key) => ({
			value: key,
			label: key.includes("/") ? key.split("/").pop() || key : key,
		}))
	}, [
		modelPickerConfig?.models,
		modelPickerConfig?.modelIdKey,
		apiConfiguration?.apiProvider,
		apiConfiguration,
		modelId,
	])

	const handleModelChange = useCallback(
		(newModelId: string) => {
			if (provider === "free-router") {
				const modelVal = newModelId || undefined
				setApiConfigurationField("apiModelId", modelVal as any)
				vscode.postMessage({
					type: "modelChange",
					apiConfiguration: {
						...apiConfiguration,
						apiModelId: modelVal,
					},
				})
				return
			}
			if (modelPickerConfig) {
				setApiConfigurationField(modelPickerConfig.modelIdKey, newModelId)
				vscode.postMessage({
					type: "modelChange",
					apiConfiguration: {
						...apiConfiguration,
						[modelPickerConfig.modelIdKey]: newModelId,
					},
				})
			}
		},
		[provider, modelPickerConfig, setApiConfigurationField, apiConfiguration],
	)

	// ── Message handler (window event) ──
	const handleMessage = useCallback(
		(e: MessageEvent) => {
			const message: ExtensionMessage = e.data

			switch (message.type) {
				case "action":
					switch (message.action!) {
						case "didBecomeVisible":
							if (!isHidden) {
								if (sendingDisabled && !isStreaming && mirrorAsk === undefined) {
									setSendingDisabled(false)
								}
								if (!sendingDisabled && !enableButtons && focusIntentRef.current) {
									textAreaRef.current?.focus()
								}
							}
							break
						case "focusInput": {
							// Take the DOM focus only when this webview already owns the
							// window focus. When the user is typing in the editor or the
							// terminal, focusing the textarea moves their cursor into the
							// chat input after every completed edit or turn.
							const focusIfWindowFocused = () => {
								if (!message.forceFocus && !focusIntentRef.current) return false
								if (typeof document === "undefined" || !document.hasFocus()) {
									return false
								}
								const active = document.activeElement as HTMLElement | null
								if (active && active !== document.body && active !== textAreaRef.current) {
									return false
								}
								if (message.forceFocus) focusIntentRef.current = true
								textAreaRef.current?.focus()
								return true
							}
							if ((message.forceFocus || focusIntentRef.current) && !focusIfWindowFocused() && typeof requestAnimationFrame === "function") {
								// The view may be revealed in the same tick as this message;
								// one frame later it owns the focus and the retry succeeds.
								requestAnimationFrame(() => focusIfWindowFocused())
							}
							break
						}
					}
					break
				case "selectedImages":
					if (message.context !== "edit") {
						setSelectedImages((prevImages: string[]) =>
							appendImages(prevImages, message.images, MAX_IMAGES_PER_MESSAGE),
						)
					}
					break
				case "invoke":
					switch (message.invoke!) {
						case "newChat":
							handleChatReset()
							break
						case "sendMessage":
							handleSendMessage(message.text ?? "", message.images ?? [])
							break
						case "setChatBoxMessage":
							handleSetChatBoxMessage(message.text ?? "", message.images ?? [])
							break
						case "primaryButtonClick":
							handlePrimaryButtonClick(message.text ?? "", message.images ?? [])
							break
						case "secondaryButtonClick":
							handleSecondaryButtonClick(message.text ?? "", message.images ?? [])
							break
					}
					break
				case "condenseTaskContextStarted":
					if (message.text) {
						setIsCondensing(true)
					}
					break
				case "condenseTaskContextResponse":
					if (message.text) {
						if (isCondensing && sendingDisabled) {
							setSendingDisabled(false)
						}
						setIsCondensing(false)
					}
					break
				case "checkpointInitWarning":
					setCheckpointWarning(message.checkpointWarning)
					break
				case "interactionRequired":
					playSound("notification")
					break
				case "taskWithAggregatedCosts":
					if (message.text && message.aggregatedCosts) {
						setAggregatedCostsMap((prev) => {
							const newMap = new Map(prev)
							newMap.set(message.text!, message.aggregatedCosts!)
							return newMap
						})
					}
					break
			}
		},
		[
			isCondensing,
			isHidden,
			sendingDisabled,
			enableButtons,
			isStreaming,
			mirrorAsk,
			handleChatReset,
			handleSendMessage,
			handleSetChatBoxMessage,
			handlePrimaryButtonClick,
			handleSecondaryButtonClick,
			setCheckpointWarning,
			playSound,
		],
	)

	useEvent("message", handleMessage)

	// Window raw messages in very long chats so per-chunk streaming updates stay O(1)
	// while still allowing the user to expand earlier history on demand.
	const rawWindowSize = Math.max(messageLimit * 8, 600)
	const windowedModifiedMessages = useMemo(() => {
		if (modifiedMessages.length <= rawWindowSize) {
			return modifiedMessages
		}
		return modifiedMessages.slice(modifiedMessages.length - rawWindowSize)
	}, [modifiedMessages, rawWindowSize])

	// ── Message filtering & grouping ──
	const visibleMessages = useMemo(() => {
		// Keep only the latest updateTodoList per user turn so the todo card updates
		// in-place instead of repeating every time the model advances a step.
		const latestTodoIndexByTurn = new Set<number>()
		let currentTurnLastTodoIdx = -1
		windowedModifiedMessages.forEach((msg, idx) => {
			if (
				msg.type === "say" &&
				msg.say === "user_feedback" &&
				!msg.text?.startsWith("[Terminal Callback:") &&
				!msg.text?.startsWith("[Terminal Notice:")
			) {
				if (currentTurnLastTodoIdx !== -1) {
					latestTodoIndexByTurn.add(currentTurnLastTodoIdx)
					currentTurnLastTodoIdx = -1
				}
			} else if (msg.type === "ask" && msg.ask === "tool" && msg.text) {
				const parsed = safeJsonParse<{ tool?: string }>(msg.text)
				if (parsed?.tool === "updateTodoList") {
					currentTurnLastTodoIdx = idx
				}
			}
		})
		if (currentTurnLastTodoIdx !== -1) {
			latestTodoIndexByTurn.add(currentTurnLastTodoIdx)
		}

		const newVisibleMessages = windowedModifiedMessages.filter((message, idx) => {
			// Checkpoints remain in mirrorMessages so message revert / delete-restore can
			// roll back workspace files, but we hide standalone checkpoint rows from the chat UI.
			if (message.say === "checkpoint_saved") {
				return false
			}

			// System-generated browser notifications injected into older sessions must not render as user messages.
			if (message.say === "user_feedback" && message.text?.startsWith("[Browser Notification]")) {
				return false
			}

			if (message.type === "ask" && message.ask === "tool" && message.text) {
				const parsed = safeJsonParse<{ tool?: string }>(message.text)
				if (parsed?.tool === "updateTodoList" && !latestTodoIndexByTurn.has(idx)) {
					return false
				}
			}

			// Successfully finished api_req_started (has cost, no error/cancel) shouldn't render
			// as an empty ghost row in the chat since live session cost is already shown in the top toolbar.
			if (message.say === "api_req_started" && message.text) {
				const info = safeJsonParse<{ cost?: number; cancelReason?: string; streamingFailedMessage?: string }>(
					message.text,
				)
				if (info?.cost !== undefined && !info.cancelReason && !info.streamingFailedMessage) {
					return false
				}
			}

			if (everVisibleMessagesTsRef.current.has(message.ts)) {
				const alwaysHiddenOnceProcessedAsk: MirrorAsk[] = [
					"api_req_failed",
					"resume_task",
					"resume_completed_task",
				]
				const alwaysHiddenOnceProcessedSay = [
					"api_req_finished",
					"api_req_retried",
					"api_req_deleted",
					"mcp_server_request_started",
				]
				if (message.ask && alwaysHiddenOnceProcessedAsk.includes(message.ask)) return false
				if (message.say && alwaysHiddenOnceProcessedSay.includes(message.say)) return false
				if (message.say === "text" && (message.text ?? "") === "" && (message.images?.length ?? 0) === 0) {
					return false
				}
				// A stale partial rate-limit row (e.g. its finalize say was missed
				// after an abort/retry) must not keep spinning once newer messages
				// exist — same "only when last" rule as the non-ever-visible path.
				if (message.say === "api_req_rate_limit_wait" && message.partial === true) {
					if (message !== modifiedMessages.at(-1)) {
						return false
					}
				}
				return true
			}

			switch (message.ask) {
				case "completion_result":
					if (message.text === "") return false
					break
				case "api_req_failed":
				case "resume_task":
				case "resume_completed_task":
					return false
			}
			switch (message.say) {
				case "api_req_finished":
				case "api_req_retried":
				case "api_req_deleted":
					return false
				case "api_req_retry_delayed":
				case "api_req_rate_limit_wait":
					const last1 = modifiedMessages.at(-1)
					const last2 = modifiedMessages.at(-2)
					if (last1?.ask === "resume_task" && last2 === message) {
						return true
					} else if (message !== last1) {
						return false
					}
					break
				case "text":
					if ((message.text ?? "") === "" && (message.images?.length ?? 0) === 0) return false
					break
				case "mcp_server_request_started":
					return false
			}
			return true
		})

		const viewportStart = Math.max(0, newVisibleMessages.length - 100)
		newVisibleMessages
			.slice(viewportStart)
			.forEach((msg: MirrorMessage) => everVisibleMessagesTsRef.current.set(msg.ts, true))

		return newVisibleMessages
	}, [windowedModifiedMessages, modifiedMessages])

	// LRU cache cleanup interval
	useEffect(() => {
		const cleanupInterval = setInterval(() => {
			const cache = everVisibleMessagesTsRef.current
			const currentMessageIds = new Set(modifiedMessages.map((m: MirrorMessage) => m.ts))
			const viewportMessages = visibleMessages.slice(Math.max(0, visibleMessages.length - 100))
			const viewportMessageIds = new Set(viewportMessages.map((m: MirrorMessage) => m.ts))

			cache.forEach((_value: boolean, key: number) => {
				if (!currentMessageIds.has(key) && !viewportMessageIds.has(key)) {
					cache.delete(key)
				}
			})
		}, 60000)

		return () => clearInterval(cleanupInterval)
	}, [modifiedMessages, visibleMessages])

	// Focus the input only when the user is not doing something else.
	// Previously this stole focus on every state flip (after each turn, when a
	// command finished, ...), yanking the cursor out of other panels.
	const focusInputIfIdle = () => {
		if (isHidden || sendingDisabled || enableButtons || !focusIntentRef.current) return
		if (typeof document === "undefined" || !document.hasFocus()) return
		const active = document.activeElement as HTMLElement | null
		if (active && active !== document.body && active !== textAreaRef.current) {
			// The user is editing a field, a menu or a button: never steal focus.
			return
		}
		textAreaRef.current?.focus()
	}

	useDebounceEffect(focusInputIfIdle, 50, [isHidden, sendingDisabled, enableButtons])

	// Entering command-output mode no longer steals focus; the user stays where
	// they were and can still click the input.

	// TTS effect
	useEffect(() => {
		if (lastMessage && messages.length > 1) {
			if (
				typeof lastMessage.text === "string" &&
				(lastMessage.say === "text" || lastMessage.say === "completion_result") &&
				!lastMessage.partial &&
				!lastMessage.text.startsWith("{")
			) {
				let text = lastMessage?.text || ""
				const mermaidRegex = /```mermaid[\s\S]*?```/g
				text = text.replace(mermaidRegex, "")
				text = removeMd(text)

				if (text !== lastTtsRef.current) {
					try {
						playTts(text)
						lastTtsRef.current = text
					} catch (error) {
						console.error("Failed to execute text-to-speech:", error)
					}
				}
			}
		}

		setWasStreaming(isStreaming)
	}, [isStreaming, lastMessage, wasStreaming, messages.length])

	const latestUserMessage = useMemo(() => {
		for (let i = visibleMessages.length - 1; i >= 0; i--) {
			const msg = visibleMessages[i]
			if (msg.say === "user_feedback" && msg.text) {
				return msg
			}
		}
		return null
	}, [visibleMessages])

	const groupedMessages = useMemo(() => {
		const filtered: MirrorMessage[] = visibleMessages

		const isReadFileAsk = (msg: MirrorMessage): boolean => {
			if (msg.type !== "ask" || msg.ask !== "tool") return false
			try {
				const tool = JSON.parse(msg.text || "{}")
				return tool.tool === "readFile" && !tool.batchFiles
			} catch {
				return false
			}
		}

		const isListFilesAsk = (msg: MirrorMessage): boolean => {
			if (msg.type !== "ask" || msg.ask !== "tool") return false
			try {
				const tool = JSON.parse(msg.text || "{}")
				return (tool.tool === "listFilesTopLevel" || tool.tool === "listFilesRecursive") && !tool.batchDirs
			} catch {
				return false
			}
		}

		const editFileTools = new Set([
			"editedExistingFile",
			"appliedDiff",
			"newFileCreated",
			"insertContent",
			"searchAndReplace",
			"search_and_replace",
			"search_replace",
			"edit",
			"edit_file",
			"apply_patch",
			"apply_diff",
		])

		const isEditFileAsk = (msg: MirrorMessage): boolean => {
			if (msg.type !== "ask" || msg.ask !== "tool") return false
			try {
				const tool = JSON.parse(msg.text || "{}")
				return editFileTools.has(tool.tool) && !tool.batchDiffs
			} catch {
				return false
			}
		}

		const searchTools = new Set(["codebaseSearch", "searchFiles", "codebase_search", "search_files"])

		const isSearchAsk = (msg: MirrorMessage): boolean => {
			if (msg.type !== "ask" || msg.ask !== "tool") return false
			try {
				const tool = JSON.parse(msg.text || "{}")
				return searchTools.has(tool.tool) && !tool.batchSearches
			} catch {
				return false
			}
		}

		const synthesizeReadFileBatch = (batch: MirrorMessage[]): MirrorMessage => {
			const batchFiles = batch.map((batchMsg) => {
				try {
					const tool = JSON.parse(batchMsg.text || "{}")
					return {
						path: tool.path || "",
						lineSnippet: tool.reason || "",
						isOutsideWorkspace: tool.isOutsideWorkspace || false,
						key: `${tool.path}${tool.reason ? ` (${tool.reason})` : ""}`,
						content: tool.content || "",
					}
				} catch {
					return { path: "", lineSnippet: "", key: "", content: "" }
				}
			})

			let firstTool
			try {
				firstTool = JSON.parse(batch[0].text || "{}")
			} catch {
				return batch[0]
			}
			const allAnswered = batch.every((m) => m.isAnswered)
			return {
				...batch[batch.length - 1],
				ts: batch[0].ts,
				isAnswered: allAnswered,
				text: JSON.stringify({ ...firstTool, batchFiles }),
			}
		}

		const synthesizeListFilesBatch = (batch: MirrorMessage[]): MirrorMessage => {
			const batchDirs = batch.map((batchMsg) => {
				try {
					const tool = JSON.parse(batchMsg.text || "{}")
					return {
						path: tool.path || "",
						recursive: tool.tool === "listFilesRecursive",
						isOutsideWorkspace: tool.isOutsideWorkspace || false,
						key: tool.path || "",
					}
				} catch {
					return { path: "", recursive: false, key: "" }
				}
			})

			let firstTool
			try {
				firstTool = JSON.parse(batch[0].text || "{}")
			} catch {
				return batch[0]
			}
			const allAnswered = batch.every((m) => m.isAnswered)
			return {
				...batch[batch.length - 1],
				ts: batch[0].ts,
				isAnswered: allAnswered,
				text: JSON.stringify({ ...firstTool, batchDirs }),
			}
		}

		const synthesizeEditFileBatch = (batch: MirrorMessage[]): MirrorMessage => {
			const batchDiffs = batch.map((batchMsg, idx) => {
				try {
					const tool = JSON.parse(batchMsg.text || "{}")
					return {
						path: tool.path || "",
						changeCount: 1,
						key: `${tool.path || ""}-${idx}`,
						content: tool.content || tool.diff || "",
						diffStats: tool.diffStats,
					}
				} catch {
					return { path: "", changeCount: 0, key: `${idx}`, content: "" }
				}
			})

			let firstTool
			try {
				firstTool = JSON.parse(batch[0].text || "{}")
			} catch {
				return batch[0]
			}
			const allAnswered = batch.every((m) => m.isAnswered)
			return {
				...batch[batch.length - 1],
				ts: batch[0].ts,
				isAnswered: allAnswered,
				text: JSON.stringify({ ...firstTool, tool: "editedExistingFile", batchDiffs }),
			}
		}

		const synthesizeSearchBatch = (batch: MirrorMessage[]): MirrorMessage => {
			const batchSearches = batch.map((batchMsg, idx) => {
				try {
					const tool = JSON.parse(batchMsg.text || "{}")
					return {
						tool: tool.tool || "codebaseSearch",
						query: tool.query || tool.regex || "",
						regex: tool.regex || tool.query || "",
						path: tool.path || "",
						filePattern: tool.filePattern || "",
						isOutsideWorkspace: tool.isOutsideWorkspace || false,
						content: tool.content || "",
						key: `${tool.tool}-${tool.query || tool.regex || ""}-${tool.path || ""}-${idx}`,
					}
				} catch {
					return {
						tool: "codebaseSearch",
						query: "",
						regex: "",
						path: "",
						filePattern: "",
						isOutsideWorkspace: false,
						content: "",
						key: `search-${idx}`,
					}
				}
			})

			let firstTool
			try {
				firstTool = JSON.parse(batch[0].text || "{}")
			} catch {
				return batch[0]
			}
			const allAnswered = batch.every((m) => m.isAnswered)
			return {
				...batch[batch.length - 1],
				ts: batch[0].ts,
				isAnswered: allAnswered,
				text: JSON.stringify({ ...firstTool, batchSearches }),
			}
		}

		const isCommandAsk = (msg: MirrorMessage): boolean => {
			return msg.type === "ask" && msg.ask === "command" && !msg.batchCommands
		}

		const synthesizeCommandBatch = (batch: MirrorMessage[]): MirrorMessage => {
			const batchCommands = batch.map((batchMsg, idx) => {
				const { command, output } = parseCommandAndOutput(batchMsg.text)
				return {
					executionId: batchMsg.ts.toString(),
					command,
					output,
					text: batchMsg.text,
					isAnswered: batchMsg.isAnswered,
					ts: batchMsg.ts,
					key: `cmd-${batchMsg.ts}-${idx}`,
				}
			})

			const allAnswered = batch.every((m) => m.isAnswered)
			return {
				...batch[batch.length - 1],
				ts: batch[0].ts,
				isAnswered: allAnswered,
				batchCommands,
			}
		}

		const readFileBatched = batchConsecutive(filtered, isReadFileAsk, synthesizeReadFileBatch)
		const listFilesBatched = batchConsecutive(readFileBatched, isListFilesAsk, synthesizeListFilesBatch)
		const editFilesBatched = batchConsecutive(listFilesBatched, isEditFileAsk, synthesizeEditFileBatch)
		const searchBatched = batchConsecutive(editFilesBatched, isSearchAsk, synthesizeSearchBatch)
		const result = batchConsecutive(searchBatched, isCommandAsk, synthesizeCommandBatch)

		if (isCondensing) {
			result.push({
				type: "say",
				say: "condense_context",
				ts: Date.now(),
				partial: true,
			} as MirrorMessage)
		}
		return result
	}, [isCondensing, visibleMessages])

	// Retain 100% of groupedMessages in the frontend so chat history is never truncated.
	// Collapse consecutive completed tool/terminal/reasoning steps into Antigravity-style "Worked for Xs >" groups.
	const { displayedMessages, hasEarlierMessages, hiddenEarlierCount } = useMemo(() => {
		// Add pending user messages before grouping. Appending them after grouping can
		// place a user bubble underneath a work row that started after the message,
		// and makes the optimistic order differ from the persisted chat after reload.
		const chronologicalMessages = mergeOptimisticUserMessages(groupedMessages, optimisticUserMessages)
		const grouped = groupWorkMessages(chronologicalMessages)
		const isWindowed = grouped.length > messageLimit
		const sliced = isWindowed ? grouped.slice(grouped.length - messageLimit) : grouped
		const rawOmitted = Math.max(0, modifiedMessages.length - windowedModifiedMessages.length)
		const groupedOmitted = Math.max(0, grouped.length - sliced.length)
		return {
			displayedMessages: sliced,
			hasEarlierMessages: isWindowed || rawOmitted > 0,
			hiddenEarlierCount: groupedOmitted + rawOmitted,
		}
	}, [
		groupedMessages,
		optimisticUserMessages,
		messageLimit,
		modifiedMessages.length,
		windowedModifiedMessages.length,
	])

	const loadEarlierMessages = useCallback(() => {
		setMessageLimit((prev) => prev + 120)
	}, [])

	const displayedMessagesRef = useRef(displayedMessages)
	displayedMessagesRef.current = displayedMessages

	const handleRangeChanged = useCallback((_range: { startIndex: number; endIndex: number }) => {
		// Intentionally no-op
	}, [])

	const virtuosoComponents = useMemo(
		() => ({
			Item: ({ children, ...props }: any) => {
				return (
					<div {...props} className="min-w-0 max-w-full">
						{children}
					</div>
				)
			},
			Footer: () => <div className="h-4 shrink-0" />,
		}),
		[],
	)

	const checkpointIndices = useMemo(() => {
		const indices: number[] = []
		for (let i = 0; i < displayedMessages.length; i++) {
			const msg = displayedMessages[i] as any
			if (
				msg?.say === "checkpoint_saved" ||
				(msg?.say === "work_group" &&
					msg?.workGroupItems?.some((item: any) => item?.say === "checkpoint_saved"))
			) {
				indices.push(i)
			}
		}
		return indices
	}, [displayedMessages])

	const hasLatestCheckpoint = checkpointIndices.length > 0
	const checkpointJumpCursorRef = useRef<number | null>(null)

	useEffect(() => {
		checkpointJumpCursorRef.current = null
	}, [task?.ts, checkpointIndices])

	// Row expansion — detect user-expanded rows and notify ChatView via callback
	useEffect(() => {
		const prev = prevExpandedRowsRef.current
		let wasAnyRowExpandedByUser = false
		if (prev) {
			for (const [tsKey, isExpanded] of Object.entries(expandedRows)) {
				const ts = Number(tsKey)
				if (isExpanded && !(prev[ts] ?? false)) {
					wasAnyRowExpandedByUser = true
					break
				}
			}
		}

		if (wasAnyRowExpandedByUser) {
			onUserExpandedRow?.("row-expansion")
		}

		prevExpandedRowsRef.current = expandedRows
	}, [expandedRows, onUserExpandedRow])

	const handleSetExpandedRow = useCallback(
		(ts: number, expand?: boolean) => {
			setExpandedRows((prev: Record<number, boolean>) => ({
				...prev,
				[ts]: expand === undefined ? !prev[ts] : expand,
			}))
		},
		[setExpandedRows],
	)

	const toggleRowExpansion = useCallback(
		(ts: number) => {
			handleSetExpandedRow(ts)
		},
		[handleSetExpandedRow],
	)

	// Clear checkpoint warning when messages appear or task changes
	useEffect(() => {
		if (isHidden || !task) {
			setCheckpointWarning(undefined)
		}
	}, [modifiedMessages.length, isStreaming, isHidden, task])

	const placeholderText = task ? t("chat:typeMessage") : t("chat:typeTask")

	// ── Mode switching ──
	const switchToMode = useCallback(
		(modeSlug: string): void => {
			setMode(modeSlug)
			vscode.postMessage({ type: "mode", text: modeSlug })
		},
		[setMode],
	)

	const handleSuggestionClickInRow = useCallback(
		(suggestion: SuggestionItem, event?: React.MouseEvent) => {
			if (event) {
				userRespondedRef.current = true
			}

			if (mirrorAsk === "followup" && !event?.shiftKey) {
				markFollowUpAsAnswered()
			}

			if (suggestion.mode) {
				const isManualClick = !!event
				if (isManualClick) {
					switchToMode(suggestion.mode)
				}
			}

			if (event?.shiftKey) {
				setInputValue((currentValue: string) => {
					return currentValue !== "" ? `${currentValue} \n${suggestion.answer}` : suggestion.answer
				})
			} else {
				const preservedInput = inputValueRef.current
				handleSendMessage(suggestion.answer, [])
				setInputValue(preservedInput)
			}
		},
		[handleSendMessage, setInputValue, switchToMode, mirrorAsk, markFollowUpAsAnswered],
	)

	const handleBatchFileResponse = useCallback((response: { [key: string]: boolean }) => {
		vscode.postMessage({ type: "askResponse", askResponse: "objectResponse", text: JSON.stringify(response) })
	}, [])

	const handleFollowUpUnmount = useCallback(() => {
		vscode.postMessage({ type: "cancelAutoApproval" })
	}, [])

	const handleScrollToBottomAndResetCheckpointCursor = useCallback(() => {
		checkpointJumpCursorRef.current = null
		// ChatView wraps this with handleScrollToBottomClick from useScrollLifecycle
		// via the onScrollToBottomClick option if needed
	}, [])

	const handleScrollToLatestCheckpoint = useCallback(() => {
		if (checkpointIndices.length === 0) {
			return
		}

		const previousCursor = checkpointJumpCursorRef.current
		const nextCursor = previousCursor === null ? checkpointIndices.length - 1 : Math.max(0, previousCursor - 1)
		const nextCheckpointIndex = checkpointIndices[nextCursor]
		checkpointJumpCursorRef.current = nextCursor

		virtuosoRef.current?.scrollToIndex({
			index: nextCheckpointIndex,
			align: "center",
			behavior: "smooth",
		})
	}, [checkpointIndices])

	const handleNavigateToMessage = useCallback(
		(ts: number) => {
			const messageIndex = displayedMessages.findIndex((msg) => msg.ts === ts)
			if (messageIndex >= 0) {
				virtuosoRef.current?.scrollToIndex({
					index: messageIndex,
					align: "start",
					behavior: "auto",
				})
			}
		},
		[displayedMessages],
	)

	// Keyboard shortcuts
	const switchToNextMode = useCallback(() => {
		const allModes = getAllModes(customModes)
		const currentModeIndex = allModes.findIndex((m) => m.slug === mode)
		const nextModeIndex = (currentModeIndex + 1) % allModes.length
		switchToMode(allModes[nextModeIndex].slug)
	}, [mode, customModes, switchToMode])

	const switchToPreviousMode = useCallback(() => {
		const allModes = getAllModes(customModes)
		const currentModeIndex = allModes.findIndex((m) => m.slug === mode)
		const previousModeIndex = (currentModeIndex - 1 + allModes.length) % allModes.length
		switchToMode(allModes[previousModeIndex].slug)
	}, [mode, customModes, switchToMode])

	const handleKeyDown = useCallback(
		(event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key === ".") {
				event.preventDefault()
				if (event.shiftKey) {
					switchToPreviousMode()
				} else {
					switchToNextMode()
				}
			}
		},
		[switchToNextMode, switchToPreviousMode],
	)

	useEffect(() => {
		window.addEventListener("keydown", handleKeyDown)

		return () => {
			window.removeEventListener("keydown", handleKeyDown)
		}
	}, [handleKeyDown])

	// Condense context
	const handleCondenseContext = (taskId: string) => {
		if (isCondensing || sendingDisabled) {
			return
		}
		setIsCondensing(true)
		setSendingDisabled(true)
		vscode.postMessage({ type: "condenseTaskContextRequest", text: taskId })
	}

	// ── Return everything ──
	return {
		virtuosoRef,
		scrollContainerRef,
		textAreaRef,
		inputValueRef,
		displayedMessagesRef,
		checkpointJumpCursorRef,
		mirrorAskRef,

		inputValue,
		setInputValue,
		selectedImages,
		setSelectedImages,
		currentFollowUpTs,
		modeShortcutText,
		sendingDisabled,
		setSendingDisabled,
		mirrorAsk,
		setMirrorAsk,
		enableButtons,
		primaryButtonText,
		secondaryButtonText,
		expandedRows,
		activeHeaderPanel,
		setActiveHeaderPanel,
		checkpointWarning,
		isCondensing,
		isFollowUpAutoApprovalPaused,
		isProfileDisabled,
		optimisticQueue,
		effectiveQueue,
		removeOptimisticQueueItem,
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
		visibleMessages,
		groupedMessages,
		displayedMessages,
		checkpointIndices,
		hasLatestCheckpoint,
		isStreaming,
		messageWillQueue,
		modelActivity,
		lastMessage,
		modelPickerConfig,
		modelOptions,
		modelId,
		model,
		latestUserMessage,
		placeholderText,
		shouldDisableImages,

		handleSendMessage,
		handleSetChatBoxMessage,
		handleStopTask,
		handleEnqueueCurrentMessage,
		handlePrimaryButtonClick,
		handleSecondaryButtonClick,
		handleSetExpandedRow,
		toggleRowExpansion,
		handleCondenseContext,
		markFollowUpAsAnswered,
		handleChatReset,
		handleModelChange,
		switchToMode,
		handleSuggestionClickInRow,
		handleBatchFileResponse,
		handleFollowUpUnmount,
		playSound,
		handleScrollToBottomAndResetCheckpointCursor,
		handleScrollToLatestCheckpoint,
		handleNavigateToMessage,
		handleRangeChanged,
		virtuosoComponents,
	}
}

const WORK_SAY_TYPES = new Set([
	"reasoning",
	"terminal_callback",
	"mcp_server_started",
	"mcp_server_response",
	"mcp_server_request_started",
	"browser_action",
	"browser_action_result",
	"shell_integration_warning",
	"command_output",
])

const WORK_ASK_TYPES = new Set(["tool", "command", "use_mcp_server", "browser_action_launch"])

function isWorkMessage(msg: MirrorMessage, idx: number, total: number): boolean {
	if (msg.type === "say") {
		if (msg.say === "user_feedback") {
			return Boolean(msg.text?.startsWith("[Terminal Callback:") || msg.text?.startsWith("[Terminal Notice:"))
		}
		if (msg.say === "api_req_started") {
			const info = safeJsonParse<{
				cost?: number
				cancelReason?: string
				streamingFailedMessage?: string
				apiRequestFailedMessage?: string
			}>(msg.text)
			// Keep failed/errored API requests outside the working panel so errors never disappear into it
			if (info?.streamingFailedMessage || info?.apiRequestFailedMessage || info?.cancelReason) {
				return false
			}
			if (idx < total - 1) return true
			return Boolean(info && info.cost === undefined)
		}
		// Active rate-limit/retry error cards stay outside the working panel;
		// finished ones render null in ChatRow and must not split work groups.
		if (msg.say === "api_req_rate_limit_wait" || msg.say === "api_req_retry_delayed") {
			return msg.partial !== true
		}
		if (msg.say === "text") {
			const trimmed = (msg.text ?? "").trim()
			const isStreamingWorkNotePrefix =
				msg.partial === true && trimmed.startsWith("<") && "<work_note>".startsWith(trimmed)
			if (
				(trimmed === "" && (msg.images?.length ?? 0) === 0) ||
				trimmed.startsWith("<work_note>") ||
				isStreamingWorkNotePrefix
			) {
				return true
			}
			return false
		}
		return Boolean(msg.say && WORK_SAY_TYPES.has(msg.say))
	}
	if (msg.type === "ask") {
		return Boolean(msg.ask && WORK_ASK_TYPES.has(msg.ask))
	}
	return false
}

function isTerminalCallbackMsg(msg: MirrorMessage): boolean {
	return (
		(msg.type === "say" && msg.say === "terminal_callback") ||
		(msg.type === "say" &&
			msg.say === "user_feedback" &&
			Boolean(msg.text?.startsWith("[Terminal Callback:") || msg.text?.startsWith("[Terminal Notice:")))
	)
}

function isCommandWithSameCmd(prev: MirrorMessage | undefined, callbackMsg: MirrorMessage): boolean {
	if (!prev || prev.type !== "ask" || prev.ask !== "command") return false
	const cbText = callbackMsg.text || ""
	const cmd = parseCommandAndOutput(prev.text).command.trim()
	if (!cmd) return false
	return cbText.includes(`'${cmd}'`)
}

export function mergeOptimisticUserMessages(messages: MirrorMessage[], optimistic: MirrorMessage[]): MirrorMessage[] {
	const pending = optimistic.filter(
		(opt) =>
			!messages.some(
				(message) =>
					message.say === "user_feedback" &&
					(message.text || "") === (opt.text || "") &&
					message.ts >= opt.ts - 5000,
			),
	)
	return pending.length > 0 ? [...messages, ...pending].sort((a, b) => a.ts - b.ts) : messages
}

export function groupWorkMessages(messages: MirrorMessage[]): MirrorMessage[] {
	// Deduplicate immediate back-to-back command + callback pairs (when nothing ran in between)
	const deduped: MirrorMessage[] = []
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i]
		if (isTerminalCallbackMsg(msg) && isCommandWithSameCmd(deduped[deduped.length - 1], msg)) {
			continue
		}
		deduped.push(msg)
	}

	const result: MirrorMessage[] = []
	let run: MirrorMessage[] = []

	const flush = () => {
		if (run.length === 0) return
		// Wrap in work_group if there are substantive work items OR an active in-progress api_req_started
		// so "Working for Xs" is immediately visible while waiting for the model's first token.
		const hasActiveApiReq = run.some((m) => {
			if (m.say !== "api_req_started") return false
			const info = safeJsonParse<{
				cost?: number
				cancelReason?: string
				streamingFailedMessage?: string
				apiRequestFailedMessage?: string
			}>(m.text)
			return Boolean(
				info &&
					info.cost === undefined &&
					!info.cancelReason &&
					!info.streamingFailedMessage &&
					!info.apiRequestFailedMessage,
			)
		})
		const hasSubstantiveWork = hasActiveApiReq || run.some((m) => m.say !== "api_req_started")
		if (!hasSubstantiveWork) {
			result.push(...run)
		} else {
			const firstTs = run[0]?.ts ?? 0
			let endTs = run[run.length - 1]?.ts ?? firstTs
			for (const item of run) {
				const itemDuration = typeof (item as any).duration === "number" ? (item as any).duration : 0
				if (item.ts + itemDuration > endTs) {
					endTs = item.ts + itemDuration
				}
			}
			result.push({
				type: "say",
				say: "work_group" as any,
				ts: firstTs,
				workGroupItems: run,
				workGroupDurationMs: Math.max(1000, endTs - firstTs),
			} as any)
		}
		run = []
	}

	for (let i = 0; i < deduped.length; i++) {
		const msg = deduped[i]
		if (isWorkMessage(msg, i, deduped.length)) {
			run.push(msg)
		} else {
			flush()
			result.push(msg)
		}
	}
	flush()
	return result
}
