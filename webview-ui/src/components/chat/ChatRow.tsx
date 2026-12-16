import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation, Trans } from "react-i18next"
import deepEqual from "fast-deep-equal"
import { VSCodeBadge } from "@vscode/webview-ui-toolkit/react"

import type {
	MirrorMessage,
	FollowUpData,
	SuggestionItem,
	MirrorApiReqInfo,
	MirrorAskUseMcpServer,
	MirrorSayTool,
} from "@mirror-vs/types"

import { Mode } from "@shared/modes"

import { COMMAND_OUTPUT_STRING } from "@shared/combineCommandSequences"
import { safeJsonParse } from "@shared/core"

import { useExtensionState } from "@src/context/ExtensionStateContext"
import { findMatchingResourceOrTemplate } from "@src/utils/mcp"
import { vscode } from "@src/utils/vscode"
import { formatPathTooltip } from "@src/utils/formatPathTooltip"

import { ToolUseBlock, ToolUseBlockHeader } from "../common/ToolUseBlock"
import UpdateTodoListToolBlock from "./UpdateTodoListToolBlock"
import { TodoChangeDisplay } from "./TodoChangeDisplay"
import CodeAccordion from "../common/CodeAccordion"
import MarkdownBlock from "../common/MarkdownBlock"
import { ReasoningBlock } from "./ReasoningBlock"
import Thumbnails from "../common/Thumbnails"
import ImageBlock from "../common/ImageBlock"
import ErrorRow from "./ErrorRow"
import WarningRow from "./WarningRow"

import McpResourceRow from "../mcp/McpResourceRow"

import { Mention } from "./Mention"
import { CheckpointSaved } from "./checkpoints/CheckpointSaved"
import { ChatRowErrorBoundary } from "./ChatRowErrorBoundary"
import { FollowUpSuggest } from "./FollowUpSuggest"
import { BatchFilePermission } from "./BatchFilePermission"
import { BatchDiffApproval } from "./BatchDiffApproval"
import { BatchListFilesPermission } from "./BatchListFilesPermission"
import { BatchSearchDisplay } from "./BatchSearchDisplay"
import { ProgressIndicator } from "./ProgressIndicator"
import { ImageProgressRow } from "./ImageProgressRow"
import { Markdown } from "./Markdown"
import { CommandExecution } from "./CommandExecution"
import { BatchCommandExecution } from "./BatchCommandExecution"
import { CommandExecutionError } from "./CommandExecutionError"
import { TerminalCallbackNudge } from "./TerminalCallbackNudge"
import { MIRROR_LOGO_DATA_URI } from "@/assets/logoData"
import { AutoApprovedRequestLimitWarning } from "./AutoApprovedRequestLimitWarning"
import { InProgressRow, CondensationResultRow, CondensationErrorRow, TruncationResultRow } from "./context-management"
import CodebaseSearchResultsDisplay from "./CodebaseSearchResultsDisplay"
import { FileOperationItem, getFileBadge, parsePathAndLines } from "./FileOperationItem"
import { getFirstDiffLine } from "./FileChangesPanel"
import { ToolDisclosure } from "./ToolDisclosure"
import { appendImages } from "@src/utils/imageUtils"
import { McpExecution } from "./McpExecution"
import { ChatTextArea } from "./ChatTextArea"
import { MAX_IMAGES_PER_MESSAGE } from "./ChatView"
import { useSelectedModel } from "../ui/hooks/useSelectedModel"
import {
	BookOpen,
	FileDiff,
	ListTree,
	CircleUser,
	Edit,
	Trash2,
	RotateCcw,
	MessageCircleQuestionMark,
	SquareArrowOutUpRight,
	PocketKnife,
	FolderTree,
	TerminalSquare,
	Sparkles,
	Repeat2,
	Split,
	ArrowRight,
	Check,
	Copy,
	ChevronUp,
	ChevronDown,
	Search,
	FileEdit,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { PathTooltip } from "../ui/PathTooltip"
import { OpenMarkdownPreviewButton } from "./OpenMarkdownPreviewButton"

// Helper function to get previous todos before a specific message
export function getPreviousTodos(messages: MirrorMessage[], currentMessageTs: number): any[] {
	// Find the previous updateTodoList message before the current one
	const previousUpdateIndex = messages
		.slice()
		.reverse()
		.findIndex((msg) => {
			if (msg.ts >= currentMessageTs) return false
			if (msg.type === "ask" && msg.ask === "tool") {
				try {
					const tool = JSON.parse(msg.text || "{}")
					return tool.tool === "updateTodoList"
				} catch {
					return false
				}
			}
			return false
		})

	if (previousUpdateIndex !== -1) {
		const previousMessage = messages.slice().reverse()[previousUpdateIndex]
		try {
			const tool = JSON.parse(previousMessage.text || "{}")
			return tool.todos || []
		} catch {
			return []
		}
	}

	// If no previous updateTodoList message, return empty array
	return []
}

interface ChatRowProps {
	message: MirrorMessage
	lastModifiedMessage?: MirrorMessage
	isExpanded: boolean
	isLast: boolean
	isStreaming: boolean
	onToggleExpand: (ts: number) => void
	onHeightChange: (isTaller: boolean) => void
	onSuggestionClick?: (suggestion: SuggestionItem, event?: React.MouseEvent) => void
	onBatchFileResponse?: (response: { [key: string]: boolean }) => void
	onFollowUpUnmount?: () => void
	isFollowUpAnswered?: boolean
	isFollowUpAutoApprovalPaused?: boolean
	editable?: boolean
	hasCheckpoint?: boolean
	onJumpToPreviousCheckpoint?: () => void
	isSticky?: boolean
	onNavigateToMessage?: (ts: number) => void
	previousTodos?: any[]
	childTaskId?: string
	isFollowedBySubtaskResult?: boolean
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface ChatRowContentProps extends Omit<ChatRowProps, "onHeightChange"> {}

const ChatRow = memo(
	(props: ChatRowProps) => {
		const { isLast, onHeightChange, message } = props
		const rowRef = useRef<HTMLDivElement | null>(null)
		const prevHeightRef = useRef(0)
		const debounceTimeoutRef = useRef<number | null>(null)

		useEffect(() => {
			if (!isLast || !rowRef.current) {
				if (debounceTimeoutRef.current !== null) {
					window.clearTimeout(debounceTimeoutRef.current)
					debounceTimeoutRef.current = null
				}
				return
			}

			const target = rowRef.current
			const observer = new ResizeObserver((entries) => {
				for (const entry of entries) {
					const height = entry.contentRect.height
					const isHeightValid = height > 0 && height !== Infinity
					const isInitialRender = prevHeightRef.current === 0

					if (isHeightValid && Math.abs(height - prevHeightRef.current) >= 6) {
						if (!isInitialRender) {
							if (debounceTimeoutRef.current !== null) {
								window.clearTimeout(debounceTimeoutRef.current)
							}
							debounceTimeoutRef.current = window.setTimeout(() => {
								onHeightChange(height > prevHeightRef.current)
								debounceTimeoutRef.current = null
							}, 50)
						}
						prevHeightRef.current = height
					}
				}
			})

			observer.observe(target)

			return () => {
				observer.disconnect()
				if (debounceTimeoutRef.current !== null) {
					window.clearTimeout(debounceTimeoutRef.current)
					debounceTimeoutRef.current = null
				}
			}
		}, [isLast, onHeightChange])

		return (
			<div ref={rowRef} className="px-3 py-1.5" data-ts={message.ts}>
				<ChatRowErrorBoundary message={message}>
					<ChatRowContent {...props} />
				</ChatRowErrorBoundary>
			</div>
		)
	},
	// memo does shallow comparison of props, so we need to do deep comparison of arrays/objects whose properties might change
	deepEqual,
)

export default ChatRow

export const ChatRowContent = ({
	message,
	lastModifiedMessage,
	isExpanded,
	isLast,
	isStreaming,
	onToggleExpand,
	onSuggestionClick,
	onFollowUpUnmount,
	onBatchFileResponse,
	isFollowUpAnswered,
	isFollowUpAutoApprovalPaused,
	onJumpToPreviousCheckpoint,
	isSticky,
	onNavigateToMessage,
	previousTodos: propPreviousTodos,
	childTaskId: propChildTaskId,
	isFollowedBySubtaskResult: propIsFollowedBySubtaskResult,
}: ChatRowContentProps) => {
	const { t, i18n } = useTranslation()

	const {
		mcpServers,
		alwaysAllowMcp,
		currentCheckpoint,
		mode,
		apiConfiguration,
		currentTaskItem,
		isWaitingForCallback,
	} = useExtensionState()
	const { info: model } = useSelectedModel(apiConfiguration)
	const [isEditing, setIsEditing] = useState(false)
	const [editedContent, setEditedContent] = useState("")
	const [editMode, setEditMode] = useState<Mode>(mode || "code")
	const [editImages, setEditImages] = useState<string[]>([])
	const [isUserMessageExpanded, setIsUserMessageExpanded] = useState(false)

	// Handle message events for image selection during edit mode
	useEffect(() => {
		const handleMessage = (event: MessageEvent) => {
			const msg = event.data
			if (msg.type === "selectedImages" && msg.context === "edit" && msg.messageTs === message.ts && isEditing) {
				setEditImages((prevImages) => appendImages(prevImages, msg.images, MAX_IMAGES_PER_MESSAGE))
			}
		}

		window.addEventListener("message", handleMessage)
		return () => window.removeEventListener("message", handleMessage)
	}, [isEditing, message.ts])

	// Memoized callback to prevent re-renders caused by inline arrow functions.
	const handleToggleExpand = useCallback(() => {
		onToggleExpand(message.ts)
	}, [onToggleExpand, message.ts])

	const [isBatchExpanded, setIsBatchExpanded] = useState<boolean>(() => !message.isAnswered)
	const prevAnsweredRef = useRef(message.isAnswered)
	useEffect(() => {
		if (!prevAnsweredRef.current && message.isAnswered) {
			setIsBatchExpanded(false)
		}
		prevAnsweredRef.current = message.isAnswered
	}, [message.isAnswered])

	const handleToggleBatchExpand = useCallback(() => {
		setIsBatchExpanded((prev) => !prev)
		handleToggleExpand()
	}, [handleToggleExpand])

	// Handle edit button click
	const handleEditClick = useCallback(() => {
		setIsEditing(true)
		setEditedContent(message.text || "")
		setEditImages(message.images || [])
		setEditMode(mode || "code")
		// Edit mode is now handled entirely in the frontend
		// No need to notify the backend
	}, [message.text, message.images, mode])

	// Handle cancel edit
	const handleCancelEdit = useCallback(() => {
		setIsEditing(false)
		setEditedContent(message.text || "")
		setEditImages(message.images || [])
		setEditMode(mode || "code")
	}, [message.text, message.images, mode])

	// Handle save edit
	const handleSaveEdit = useCallback(() => {
		setIsEditing(false)
		// Send edited message to backend
		vscode.postMessage({
			type: "submitEditedMessage",
			value: message.ts,
			editedMessageContent: editedContent,
			images: editImages,
		})
	}, [message.ts, editedContent, editImages])

	// Handle image selection for editing
	const handleSelectImages = useCallback(() => {
		vscode.postMessage({ type: "selectImages", context: "edit", messageTs: message.ts })
	}, [message.ts])

	const [cost, apiReqCancelReason, apiReqStreamingFailedMessage, reqApiProvider, reqModelId] = useMemo(() => {
		if (message.text !== null && message.text !== undefined && message.say === "api_req_started") {
			const info = safeJsonParse<MirrorApiReqInfo>(message.text)
			return [info?.cost, info?.cancelReason, info?.streamingFailedMessage, info?.apiProvider, info?.modelId]
		}

		return [undefined, undefined, undefined, undefined, undefined]
	}, [message.text, message.say])

	const executingProvider = message.apiProvider || reqApiProvider
	const executingModelId = message.modelId || reqModelId

	// When resuming task, last won't be api_req_failed but a resume_task
	// message, so api_req_started will show loading spinner. That's why we just
	// remove the last api_req_started that failed without streaming anything.
	const apiRequestFailedMessage =
		isLast && lastModifiedMessage?.ask === "api_req_failed" // if request is retried then the latest message is a api_req_retried
			? lastModifiedMessage?.text
			: undefined

	const isCommandExecuting =
		isLast && lastModifiedMessage?.ask === "command" && lastModifiedMessage?.text?.includes(COMMAND_OUTPUT_STRING)

	const isMcpServerResponding = isLast && lastModifiedMessage?.say === "mcp_server_request_started"

	const type = message.type === "ask" ? message.ask : message.say

	const normalColor = "var(--vscode-foreground)"
	const errorColor = "var(--vscode-errorForeground)"
	const successColor = "var(--vscode-charts-green)"
	const cancelledColor = "var(--vscode-descriptionForeground)"

	const [icon, title] = useMemo(() => {
		switch (type) {
			case "error":
			case "mistake_limit_reached":
				return [null, null] // These will be handled by ErrorRow component
			case "command":
				const isWaiting = isLast && isWaitingForCallback
				return [
					isWaiting || isCommandExecuting ? (
						<ProgressIndicator />
					) : (
						<TerminalSquare className="size-4" aria-label="Terminal icon" />
					),
					<span style={{ color: normalColor, fontWeight: "bold" }}>
						{isWaiting ? "Waiting..." : t("chat:commandExecution.running")}
					</span>,
				]
			case "use_mcp_server":
				const mcpServerUse = safeJsonParse<MirrorAskUseMcpServer>(message.text)
				if (mcpServerUse === undefined) {
					return [null, null]
				}
				return [
					isMcpServerResponding ? (
						<ProgressIndicator />
					) : (
						<span
							className="codicon codicon-server"
							style={{ color: normalColor, marginBottom: "-1.5px" }}></span>
					),
					<span style={{ color: normalColor, fontWeight: "bold" }}>
						{mcpServerUse.type === "use_mcp_tool"
							? t("chat:mcp.wantsToUseTool", { serverName: mcpServerUse.serverName })
							: t("chat:mcp.wantsToAccessResource", { serverName: mcpServerUse.serverName })}
					</span>,
				]
			case "completion_result":
				return [
					<span
						className="codicon codicon-check"
						style={{ color: successColor, marginBottom: "-1.5px" }}></span>,
					<span style={{ color: successColor, fontWeight: "bold" }}>{t("chat:taskCompleted")}</span>,
				]
			case "api_req_rate_limit_wait":
				return []
			case "api_req_retry_delayed":
				return []
			case "api_req_started":
				const getIconSpan = (iconName: string, color: string) => (
					<div
						style={{
							width: 16,
							height: 16,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
						}}>
						<span
							className={`codicon codicon-${iconName}`}
							style={{ color, fontSize: 16, marginBottom: "-1.5px" }}
						/>
					</div>
				)
				return [
					apiReqCancelReason !== null && apiReqCancelReason !== undefined ? (
						apiReqCancelReason === "user_cancelled" ? (
							getIconSpan("error", cancelledColor)
						) : (
							getIconSpan("error", errorColor)
						)
					) : cost !== null && cost !== undefined ? null : apiRequestFailedMessage ? ( // actually in progress. // The live spinner (below) only shows while the request is // stuck spinner; the cost badge already marks the finished row. // Request completed — no icon. A static icon here reads as a
						getIconSpan("error", errorColor)
					) : isLast ? (
						<ProgressIndicator />
					) : null,
					apiReqCancelReason !== null && apiReqCancelReason !== undefined ? (
						apiReqCancelReason === "user_cancelled" ? (
							<span style={{ color: normalColor, fontWeight: "bold" }}>
								{t("chat:apiRequest.cancelled")}
							</span>
						) : (
							<span style={{ color: errorColor, fontWeight: "bold" }}>
								{t("chat:apiRequest.streamingFailed")}
							</span>
						)
					) : cost !== null && cost !== undefined ? (
						<span style={{ color: normalColor }}></span>
					) : apiRequestFailedMessage ? (
						<span style={{ color: errorColor }}>{t("chat:apiRequest.failed")}</span>
					) : (
						<span style={{ color: normalColor }}>{t("chat:apiRequest.streaming")}</span>
					),
				]
			case "followup":
				return [
					<MessageCircleQuestionMark className="w-4 shrink-0" aria-label="Question icon" />,
					<span style={{ color: normalColor, fontWeight: "bold" }}>{t("chat:questions.hasQuestion")}</span>,
				]
			default:
				return [null, null]
		}
	}, [
		type,
		isCommandExecuting,
		message,
		isMcpServerResponding,
		apiReqCancelReason,
		cost,
		apiRequestFailedMessage,
		t,
		isLast,
		isWaitingForCallback,
	])

	const headerStyle: React.CSSProperties = {
		display: "flex",
		alignItems: "center",
		gap: "10px",
		cursor: "default",
		marginBottom: "6px",
		wordBreak: "break-word",
	}

	const tool = useMemo(
		() => (message.ask === "tool" ? safeJsonParse<MirrorSayTool>(message.text) : null),
		[message.ask, message.text],
	)

	// Unified diff content (provided by backend when relevant)
	const unifiedDiff = useMemo(() => {
		if (!tool) return undefined
		return (tool.content ?? tool.diff) as string | undefined
	}, [tool])

	const onJumpToCreatedFile = useMemo(() => {
		if (!tool || tool.tool !== "newFileCreated" || !tool.path) {
			return undefined
		}

		return () => vscode.postMessage({ type: "openFile", text: "./" + tool.path })
	}, [tool])

	const followUpData = useMemo(() => {
		if (message.type === "ask" && message.ask === "followup" && !message.partial) {
			return safeJsonParse<FollowUpData>(message.text)
		}
		return null
	}, [message.type, message.ask, message.partial, message.text])

	if (tool) {
		const toolIcon = (name: string) => (
			<span
				className={`codicon codicon-${name}`}
				style={{ color: "var(--vscode-foreground)", marginBottom: "-1.5px" }}></span>
		)

		const renderBatchSearch = (batchSearches: any[]) => {
			const searchCount = batchSearches.length

			return (
				<ToolDisclosure
					title={`Searched ${searchCount} ${searchCount === 1 ? "location" : "locations"}`}
					isExpanded={isBatchExpanded}
					onToggle={handleToggleBatchExpand}
					status={message.isAnswered ? <span className="text-emerald-400">✓ Done</span> : undefined}>
					<BatchSearchDisplay searches={batchSearches} ts={message?.ts} />
				</ToolDisclosure>
			)
		}

		switch (tool.tool as string) {
			case "editedExistingFile":
			case "appliedDiff":
			case "newFileCreated":
			case "searchAndReplace":
			case "search_and_replace":
			case "search_replace":
			case "edit":
			case "edit_file":
			case "apply_patch":
			case "apply_diff":
				// Check if this is a batch diff request
				const batchDiffs = tool.batchDiffs
				if (batchDiffs && Array.isArray(batchDiffs) && batchDiffs.length > 0) {
					const diffCount = batchDiffs.length

					return (
						<ToolDisclosure
							title={`Edited ${diffCount} ${diffCount === 1 ? "file" : "files"}`}
							isExpanded={isBatchExpanded}
							onToggle={handleToggleBatchExpand}
							status={
								message.isAnswered ? <span className="text-emerald-400">✓ Applied</span> : undefined
							}>
							<BatchDiffApproval files={batchDiffs} ts={message.ts} />
						</ToolDisclosure>
					)
				}

				// Regular single file diff / write
				const editFileName = tool.path ? tool.path.split(/[\/\\]/).pop() : "file"
				const isNewFile = tool.tool === "newFileCreated"
				const isEditInProgress = Boolean(message.partial || (isLast && isStreaming && !message.isAnswered))
				const editVerb = isEditInProgress
					? isNewFile
						? "Creating"
						: "Editing"
					: isNewFile
						? "Created"
						: "Edited"
				return (
					<ToolDisclosure
						isActive={isEditInProgress}
						title={
							<div className="flex items-center gap-1.5 min-w-0 flex-1">
								<span
									className={cn(
										"shrink-0",
										isEditInProgress
											? "text-vscode-foreground/90 font-medium"
											: "text-vscode-descriptionForeground/70 font-normal",
									)}>
									{editVerb}
								</span>
								{getFileBadge(tool.path || "")}
								<span className="font-semibold text-vscode-foreground truncate">{editFileName}</span>
								{tool.diffStats && (tool.diffStats.added > 0 || tool.diffStats.removed > 0) && (
									<span className="text-[11px] font-mono flex items-center gap-1 font-medium ml-1 shrink-0">
										{tool.diffStats.added > 0 && (
											<span className="text-vscode-charts-green">+{tool.diffStats.added}</span>
										)}
										{tool.diffStats.removed > 0 && (
											<span className="text-vscode-charts-red">-{tool.diffStats.removed}</span>
										)}
									</span>
								)}
							</div>
						}
						defaultExpanded={false}
						onRowClick={() => {
							if (tool.path) {
								const targetLine =
									parsePathAndLines(tool.path).startLine ??
									getFirstDiffLine(unifiedDiff ?? tool.diff ?? (tool.content as string | undefined))
								vscode.postMessage({
									type: "openFile",
									text: tool.path,
									values: targetLine ? { line: targetLine } : undefined,
								})
							}
						}}
						status={
							message.isAnswered ? (
								<span className="text-emerald-400 font-medium text-[11px]">✓</span>
							) : isLast && isStreaming ? (
								<span className="text-mirror-brand-via animate-pulse text-[11px]">...</span>
							) : null
						}>
						<CodeAccordion
							path={tool.path}
							code={unifiedDiff ?? tool.diff}
							language="diff"
							progressStatus={message.progressStatus}
							isLoading={message.partial}
							isExpanded={isExpanded}
							onToggleExpand={handleToggleExpand}
							diffStats={tool.diffStats}
							hideHeader={true}
						/>
					</ToolDisclosure>
				)
			case "insertContent": {
				const insertFileName = tool.path ? tool.path.split(/[\/\\]/).pop() : "file"
				const isInsertInProgress = (isLast && isStreaming) || message.partial
				return (
					<ToolDisclosure
						title={isInsertInProgress ? `Editing ${insertFileName}` : `Edited ${insertFileName}`}
						defaultExpanded={false}
						onRowClick={() => {
							if (tool.path) {
								const targetLine =
									parsePathAndLines(tool.path).startLine ??
									getFirstDiffLine(unifiedDiff ?? tool.diff ?? (tool.content as string | undefined))
								vscode.postMessage({
									type: "openFile",
									text: tool.path,
									values: targetLine ? { line: targetLine } : undefined,
								})
							}
						}}
						status={message.isAnswered ? <span className="text-emerald-400">✓ Applied</span> : undefined}>
						<CodeAccordion
							path={tool.path}
							code={unifiedDiff ?? tool.diff}
							language="diff"
							progressStatus={message.progressStatus}
							isLoading={message.partial}
							isExpanded={isExpanded}
							onToggleExpand={handleToggleExpand}
							diffStats={tool.diffStats}
							hideHeader={true}
						/>
					</ToolDisclosure>
				)
			}
			case "codebaseSearch":
			case "codebase_search": {
				const batchSearches = tool.batchSearches
				if (batchSearches && Array.isArray(batchSearches) && batchSearches.length > 0) {
					return renderBatchSearch(batchSearches)
				}
				return (
					<ToolDisclosure
						title={`Searched codebase for "${tool.query}"`}
						defaultExpanded={true}
						status={message.isAnswered ? <span className="text-emerald-400">✓ Done</span> : undefined}>
						<FileOperationItem
							verb="Searched"
							filePath={tool.path || "codebase"}
							lineRange={tool.query ? `"${tool.query}"` : undefined}
						/>
					</ToolDisclosure>
				)
			}
			case "updateTodoList" as any: {
				const todos = (tool as any).todos || []
				const previousTodos = propPreviousTodos || []

				return <TodoChangeDisplay previousTodos={previousTodos} newTodos={todos} />
			}
			case "readFile": {
				// Check if this is a batch file permission request
				const batchFiles = tool.batchFiles
				const isBatchRequest = Boolean(batchFiles && Array.isArray(batchFiles) && batchFiles.length > 0)

				if (isBatchRequest && batchFiles) {
					const fileCount = batchFiles.length

					return (
						<ToolDisclosure
							title={`Explored ${fileCount} ${fileCount === 1 ? "file" : "files"}`}
							isExpanded={isBatchExpanded}
							onToggle={handleToggleBatchExpand}
							status={message.isAnswered ? <span className="text-emerald-400">✓ Done</span> : undefined}>
							<BatchFilePermission
								files={batchFiles}
								onPermissionResponse={(response) => {
									onBatchFileResponse?.(response)
								}}
								ts={message?.ts}
							/>
						</ToolDisclosure>
					)
				}

				// Regular single file read request
				const singlePath = tool.path || tool.content || ""
				const parsedSingle = parsePathAndLines(singlePath, tool.reason)
				const resolvedStartLine = tool.startLine ?? parsedSingle.startLine
				const resolvedEndLine = (tool as any).endLine ?? parsedSingle.endLine
				const resolvedLineRange = resolvedStartLine
					? resolvedEndLine
						? `L${resolvedStartLine}-${resolvedEndLine}`
						: `L${resolvedStartLine}`
					: tool.reason

				return (
					<ToolDisclosure
						title="Explored 1 file"
						defaultExpanded={false}
						status={message.isAnswered ? <span className="text-emerald-400">✓ Done</span> : undefined}>
						<FileOperationItem
							verb="Analyzed"
							filePath={parsedSingle.displayPath || singlePath}
							lineRange={resolvedLineRange}
							startLine={resolvedStartLine}
							endLine={resolvedEndLine}
							onClick={() =>
								vscode.postMessage({
									type: "openFile",
									text: parsedSingle.displayPath || singlePath,
									values:
										resolvedStartLine !== undefined
											? { line: resolvedStartLine, endLine: resolvedEndLine }
											: undefined,
								})
							}
						/>
					</ToolDisclosure>
				)
			}
			case "skill": {
				const skillInfo = tool
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("book")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:skill.wantsToLoad") : t("chat:skill.didLoad")}
							</span>
						</div>
						<div
							style={{
								marginTop: "4px",
								backgroundColor: "var(--vscode-editor-background)",
								border: "1px solid var(--vscode-editorGroup-border)",
								borderRadius: "4px",
								overflow: "hidden",
								cursor: "pointer",
							}}
							onClick={handleToggleExpand}>
							<ToolUseBlockHeader
								className="group"
								style={{
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									padding: "10px 12px",
								}}>
								<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
									<span style={{ fontWeight: "500", fontSize: "var(--vscode-font-size)" }}>
										{skillInfo.skill}
									</span>
									{skillInfo.source && (
										<VSCodeBadge style={{ fontSize: "calc(var(--vscode-font-size) - 2px)" }}>
											{skillInfo.source}
										</VSCodeBadge>
									)}
								</div>
								<span
									className={`codicon codicon-chevron-${isExpanded ? "up" : "down"} opacity-0 group-hover:opacity-100 transition-opacity duration-200`}></span>
							</ToolUseBlockHeader>
							{isExpanded && (skillInfo.args || skillInfo.description) && (
								<div
									style={{
										padding: "12px 16px",
										borderTop: "1px solid var(--vscode-editorGroup-border)",
										display: "flex",
										flexDirection: "column",
										gap: "8px",
									}}>
									{skillInfo.description && (
										<div style={{ color: "var(--vscode-descriptionForeground)" }}>
											{skillInfo.description}
										</div>
									)}
									{skillInfo.args && (
										<div>
											<span style={{ fontWeight: "500" }}>Arguments: </span>
											<span style={{ color: "var(--vscode-descriptionForeground)" }}>
												{skillInfo.args}
											</span>
										</div>
									)}
								</div>
							)}
						</div>
					</>
				)
			}
			case "listFilesTopLevel": {
				const batchDirs = tool.batchDirs
				const isBatchDirs = Boolean(batchDirs && Array.isArray(batchDirs) && batchDirs.length > 0)
				if (isBatchDirs && batchDirs) {
					const dirCount = batchDirs.length
					const isPendingApproval = message.type === "ask" && !message.isAnswered

					return (
						<div className="group">
							<div
								className="flex items-center justify-between cursor-pointer select-none"
								style={{
									...headerStyle,
									marginBottom: isBatchExpanded ? 6 : 0,
								}}
								onClick={handleToggleBatchExpand}>
								<div className="flex items-center gap-2">
									<ListTree className="w-4 shrink-0" aria-label="List files icon" />
									<span style={{ fontWeight: "bold" }}>
										{isPendingApproval
											? t("chat:directoryOperations.wantsToViewTopLevel")
											: t("chat:directoryOperations.didViewTopLevel")}
									</span>
									<span className="text-xs text-vscode-descriptionForeground mt-0.5">
										({dirCount} {dirCount === 1 ? "directory" : "directories"})
									</span>
								</div>
								<div className="flex items-center gap-2">
									{message.isAnswered && (
										<span className="text-emerald-400 text-xs font-normal mr-1">✓ Approved</span>
									)}
									<ChevronUp
										className={cn(
											"w-4 transition-all opacity-0 group-hover:opacity-100",
											!isBatchExpanded && "-rotate-180",
										)}
									/>
								</div>
							</div>
							{isBatchExpanded && (
								<div className="pl-6">
									<BatchListFilesPermission dirs={batchDirs} ts={message?.ts} />
								</div>
							)}
						</div>
					)
				}

				return (
					<>
						<div style={headerStyle}>
							<ListTree className="w-4 shrink-0" aria-label="List files icon" />
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? tool.isOutsideWorkspace
										? t("chat:directoryOperations.wantsToViewTopLevelOutsideWorkspace")
										: t("chat:directoryOperations.wantsToViewTopLevel")
									: tool.isOutsideWorkspace
										? t("chat:directoryOperations.didViewTopLevelOutsideWorkspace")
										: t("chat:directoryOperations.didViewTopLevel")}
							</span>
						</div>
						<div className="pl-6">
							<CodeAccordion
								path={tool.path}
								code={tool.content}
								language="shell-session"
								isExpanded={isExpanded}
								onToggleExpand={handleToggleExpand}
							/>
						</div>
					</>
				)
			}
			case "listFilesRecursive": {
				const batchDirs = tool.batchDirs
				const isBatchDirs = Boolean(batchDirs && Array.isArray(batchDirs) && batchDirs.length > 0)
				if (isBatchDirs && batchDirs) {
					const dirCount = batchDirs.length
					const isPendingApproval = message.type === "ask" && !message.isAnswered

					return (
						<div className="group">
							<div
								className="flex items-center justify-between cursor-pointer select-none"
								style={{
									...headerStyle,
									marginBottom: isBatchExpanded ? 6 : 0,
								}}
								onClick={handleToggleBatchExpand}>
								<div className="flex items-center gap-2">
									<FolderTree className="w-4 shrink-0" aria-label="Folder tree icon" />
									<span style={{ fontWeight: "bold" }}>
										{isPendingApproval
											? t("chat:directoryOperations.wantsToViewRecursiveOutsideWorkspace")
											: t("chat:directoryOperations.didViewRecursive")}
									</span>
									<span className="text-xs text-vscode-descriptionForeground mt-0.5">
										({dirCount} {dirCount === 1 ? "directory" : "directories"})
									</span>
								</div>
								<div className="flex items-center gap-2">
									{message.isAnswered && (
										<span className="text-emerald-400 text-xs font-normal mr-1">✓ Approved</span>
									)}
									<ChevronUp
										className={cn(
											"w-4 transition-all opacity-0 group-hover:opacity-100",
											!isBatchExpanded && "-rotate-180",
										)}
									/>
								</div>
							</div>
							{isBatchExpanded && (
								<div className="pl-6">
									<BatchListFilesPermission dirs={batchDirs} ts={message?.ts} />
								</div>
							)}
						</div>
					)
				}

				return (
					<>
						<div style={headerStyle}>
							<FolderTree className="w-4 shrink-0" aria-label="Folder tree icon" />
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? tool.isOutsideWorkspace
										? t("chat:directoryOperations.wantsToViewRecursiveOutsideWorkspace")
										: t("chat:directoryOperations.wantsToViewRecursive")
									: tool.isOutsideWorkspace
										? t("chat:directoryOperations.didViewRecursiveOutsideWorkspace")
										: t("chat:directoryOperations.didViewRecursive")}
							</span>
						</div>
						<div className="pl-6">
							<CodeAccordion
								path={tool.path}
								code={tool.content}
								language="shellsession"
								isExpanded={isExpanded}
								onToggleExpand={handleToggleExpand}
							/>
						</div>
					</>
				)
			}
			case "searchFiles":
			case "search_files": {
				const batchSearches = tool.batchSearches
				if (batchSearches && Array.isArray(batchSearches) && batchSearches.length > 0) {
					return renderBatchSearch(batchSearches)
				}
				const searchPath = tool.path! + (tool.filePattern ? `/(${tool.filePattern})` : "")
				return (
					<ToolDisclosure
						title={`Searched "${tool.regex}"${tool.path ? ` in ${tool.path}` : ""}`}
						defaultExpanded={true}
						status={message.isAnswered ? <span className="text-emerald-400">✓ Done</span> : undefined}>
						<FileOperationItem
							verb="Searched"
							filePath={searchPath}
							lineRange={tool.regex ? `"${tool.regex}"` : undefined}
							onClick={tool.content ? handleToggleExpand : undefined}
						/>
						{isExpanded && tool.content && (
							<div className="pl-4 pt-1">
								<CodeAccordion
									path={searchPath}
									code={tool.content}
									language="shellsession"
									isExpanded={true}
									onToggleExpand={() => {}}
								/>
							</div>
						)}
					</ToolDisclosure>
				)
			}
			case "switchMode":
				return (
					<>
						<div style={headerStyle}>
							<PocketKnife className="w-4 shrink-0" aria-label="Switch mode icon" />
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? (
									<>
										{tool.reason ? (
											<Trans
												i18nKey="chat:modes.wantsToSwitchWithReason"
												components={{ code: <code className="font-medium">{tool.mode}</code> }}
												values={{ mode: tool.mode, reason: tool.reason }}
											/>
										) : (
											<Trans
												i18nKey="chat:modes.wantsToSwitch"
												components={{ code: <code className="font-medium">{tool.mode}</code> }}
												values={{ mode: tool.mode }}
											/>
										)}
									</>
								) : (
									<>
										{tool.reason ? (
											<Trans
												i18nKey="chat:modes.didSwitchWithReason"
												components={{ code: <code className="font-medium">{tool.mode}</code> }}
												values={{ mode: tool.mode, reason: tool.reason }}
											/>
										) : (
											<Trans
												i18nKey="chat:modes.didSwitch"
												components={{ code: <code className="font-medium">{tool.mode}</code> }}
												values={{ mode: tool.mode }}
											/>
										)}
									</>
								)}
							</span>
						</div>
					</>
				)
			case "newTask":
				const childTaskId = propChildTaskId ?? currentTaskItem?.childIds?.[0]
				const isFollowedBySubtaskResult = propIsFollowedBySubtaskResult

				return (
					<>
						<div style={headerStyle}>
							<Split className="size-4" />
							<span style={{ fontWeight: "bold" }}>
								<Trans
									i18nKey="chat:subtasks.wantsToCreate"
									components={{ code: <code>{tool.mode}</code> }}
									values={{ mode: tool.mode }}
								/>
							</span>
						</div>
						<div className="border-l border-muted-foreground/80 ml-2 pl-4 pb-1">
							<MarkdownBlock markdown={tool.content} />
							<div>
								{childTaskId && !isFollowedBySubtaskResult && (
									<button
										className="cursor-pointer flex gap-1 items-center mt-2 text-vscode-descriptionForeground hover:text-vscode-descriptionForeground hover:underline font-normal"
										onClick={() =>
											vscode.postMessage({ type: "showTaskWithId", text: childTaskId })
										}>
										{t("chat:subtasks.goToSubtask")}
										<ArrowRight className="size-3" />
									</button>
								)}
							</div>
						</div>
					</>
				)
			case "finishTask":
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("check-all")}
							<span style={{ fontWeight: "bold" }}>{t("chat:subtasks.wantsToFinish")}</span>
						</div>
						<div className="text-muted-foreground pl-6">
							<MarkdownBlock markdown={t("chat:subtasks.completionInstructions")} />
						</div>
					</>
				)
			case "runSlashCommand": {
				const slashCommandInfo = tool
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("play")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? t("chat:slashCommand.wantsToRun")
									: t("chat:slashCommand.didRun")}
							</span>
						</div>
						<div
							style={{
								marginTop: "4px",
								backgroundColor: "var(--vscode-editor-background)",
								border: "1px solid var(--vscode-editorGroup-border)",
								borderRadius: "4px",
								overflow: "hidden",
								cursor: "pointer",
							}}
							onClick={handleToggleExpand}>
							<ToolUseBlockHeader
								className="group"
								style={{
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									padding: "10px 12px",
								}}>
								<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
									<span style={{ fontWeight: "500", fontSize: "var(--vscode-font-size)" }}>
										/{slashCommandInfo.command}
									</span>
									{slashCommandInfo.source && (
										<VSCodeBadge style={{ fontSize: "calc(var(--vscode-font-size) - 2px)" }}>
											{slashCommandInfo.source}
										</VSCodeBadge>
									)}
								</div>
								<span
									className={`codicon codicon-chevron-${isExpanded ? "up" : "down"} opacity-0 group-hover:opacity-100 transition-opacity duration-200`}></span>
							</ToolUseBlockHeader>
							{isExpanded && (slashCommandInfo.args || slashCommandInfo.description) && (
								<div
									style={{
										padding: "12px 16px",
										borderTop: "1px solid var(--vscode-editorGroup-border)",
										display: "flex",
										flexDirection: "column",
										gap: "8px",
									}}>
									{slashCommandInfo.args && (
										<div>
											<span style={{ fontWeight: "500" }}>Arguments: </span>
											<span style={{ color: "var(--vscode-descriptionForeground)" }}>
												{slashCommandInfo.args}
											</span>
										</div>
									)}
									{slashCommandInfo.description && (
										<div style={{ color: "var(--vscode-descriptionForeground)" }}>
											{slashCommandInfo.description}
										</div>
									)}
								</div>
							)}
						</div>
					</>
				)
			}
			case "generateImage":
				console.log(
					`[ChatRow] === generateImage tool object received ===`,
					JSON.stringify(
						{
							pipeline: tool.pipeline,
							pipelineName: tool.pipelineName,
							content: (tool.content as string)?.slice(0, 60),
							path: tool.path,
						},
						null,
						2,
					),
				)
				console.log(`[ChatRow] tool.pipeline = "${tool.pipeline}" (type: ${typeof tool.pipeline})`)
				console.log(`[ChatRow] tool.pipelineName = "${tool.pipelineName}" (type: ${typeof tool.pipelineName})`)
				console.log(`[ChatRow] message.type = "${message.type}"`)
				return (
					<>
						<div style={headerStyle}>
							{tool.isProtected ? (
								<span
									className="codicon codicon-lock"
									style={{ color: "var(--vscode-editorWarning-foreground)", marginBottom: "-1.5px" }}
								/>
							) : (
								toolIcon("file-media")
							)}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? tool.isProtected
										? t("chat:fileOperations.wantsToGenerateImageProtected")
										: tool.isOutsideWorkspace
											? t("chat:fileOperations.wantsToGenerateImageOutsideWorkspace")
											: t("chat:fileOperations.wantsToGenerateImage")
									: t("chat:fileOperations.didGenerateImage")}
							</span>
						</div>
						{message.type === "ask" && (
							<div className="pl-6">
								<ToolUseBlock>
									<div className="p-2">
										<div
											className="mb-2 break-words"
											style={{ maxHeight: "200px", overflowY: "auto" }}>
											{tool.content}
										</div>
										<div className="flex items-center gap-2 text-xs text-vscode-descriptionForeground mt-1">
											{tool.provider && (
												<code className="text-[10px] px-1 py-0.5 bg-vscode-badge-background text-vscode-badge-foreground rounded">
													{tool.provider === "comfyui"
														? "🖥 ComfyUI"
														: tool.provider === "openrouter"
															? "☁️ OpenRouter"
															: tool.provider === "comfy_cloud"
																? "☁️ Comfy Cloud"
																: tool.provider === "atlas_cloud"
																	? "🌐 Atlas Cloud"
																	: tool.provider}
												</code>
											)}
											<code className="text-[10px] px-1 py-0.5 bg-vscode-badge-background text-vscode-badge-foreground rounded">
												{tool.pipelineName
													? `${tool.pipeline || "auto"} · ${tool.pipelineName}`
													: tool.pipeline || "auto"}
											</code>
											<span>{tool.path}</span>
											{tool.inputImage && (
												<>
													<span className="text-vscode-descriptionForeground/50">→</span>
													<span className="text-vscode-descriptionForeground/70">
														edit: {tool.inputImage}
													</span>
												</>
											)}
										</div>
									</div>
								</ToolUseBlock>
							</div>
						)}
						{message.type !== "ask" && (tool.pipeline || tool.provider) && (
							<div className="pl-6">
								<div className="flex items-center gap-2 text-xs text-vscode-descriptionForeground mt-1">
									{tool.provider && (
										<code className="text-[10px] px-1 py-0.5 bg-vscode-badge-background text-vscode-badge-foreground rounded">
											{tool.provider === "comfyui"
												? "🖥 ComfyUI"
												: tool.provider === "openrouter"
													? "☁️ OpenRouter"
													: tool.provider === "comfy_cloud"
														? "☁️ Comfy Cloud"
														: tool.provider === "atlas_cloud"
															? "🌐 Atlas Cloud"
															: tool.provider}
										</code>
									)}
									<code className="text-[10px] px-1 py-0.5 bg-vscode-badge-background text-vscode-badge-foreground rounded">
										{tool.pipelineName ? `${tool.pipeline} · ${tool.pipelineName}` : tool.pipeline}
									</code>
									<span>{tool.path}</span>
									{tool.inputImage && (
										<>
											<span className="text-vscode-descriptionForeground/50">→</span>
											<span className="text-vscode-descriptionForeground/70">
												edit: {tool.inputImage}
											</span>
										</>
									)}
								</div>
							</div>
						)}
					</>
				)
			case "device_action": {
				const deviceTool = tool as any
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("device-desktop")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? "Mirror VS wants to control device"
									: "Mirror VS controlled device"}
							</span>
							{deviceTool.action && (
								<code className="text-[10px] px-1.5 py-0.5 bg-vscode-badge-background text-vscode-badge-foreground rounded">
									{deviceTool.action}
								</code>
							)}
						</div>
						{deviceTool.summary && (
							<div className="pl-6">
								<ToolUseBlock>
									<ToolUseBlockHeader className="group">
										<span className="text-xs text-vscode-descriptionForeground break-all">
											{deviceTool.summary}
										</span>
									</ToolUseBlockHeader>
								</ToolUseBlock>
							</div>
						)}
					</>
				)
			}
			case "browserNavigate": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("globe")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? t("chat:browser.wantsToNavigate")
									: t("chat:browser.didNavigate")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<span className="text-xs text-vscode-descriptionForeground break-all">
										{tool.content || tool.url}
									</span>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserClick": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("debug-step-into")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:browser.wantsToClick") : t("chat:browser.didClick")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<code className="text-xs text-vscode-descriptionForeground break-all">
										{tool.content || tool.selector}
									</code>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserType": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("edit")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:browser.wantsToType") : t("chat:browser.didType")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<div className="flex flex-col gap-1 text-xs">
										<code className="text-vscode-descriptionForeground break-all">
											{tool.content || tool.selector}
										</code>
										{tool.content && tool.text && tool.text !== tool.content && (
											<span className="text-vscode-descriptionForeground/70">
												Text: {tool.text}
											</span>
										)}
									</div>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserScreenshot": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("device-camera")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? t("chat:browser.wantsToScreenshot")
									: t("chat:browser.didScreenshot")}
							</span>
						</div>
					</>
				)
			}
			case "browserScroll": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("move")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:browser.wantsToScroll") : t("chat:browser.didScroll")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<span className="text-xs text-vscode-descriptionForeground">
										{tool.content || tool.direction}
										{tool.amount ? ` (${tool.amount}px)` : ""}
									</span>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserSelect": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("check")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:browser.wantsToSelect") : t("chat:browser.didSelect")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<div className="flex flex-col gap-1 text-xs">
										<code className="text-vscode-descriptionForeground break-all">
											{tool.content || tool.selector}
										</code>
										{tool.value && (
											<span className="text-vscode-descriptionForeground/70">
												Value: {tool.value}
											</span>
										)}
									</div>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserEvaluate": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("terminal")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask"
									? t("chat:browser.wantsToEvaluate")
									: t("chat:browser.didEvaluate")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<code className="text-xs text-vscode-descriptionForeground break-all whitespace-pre-wrap max-h-[200px] overflow-y-auto">
										{tool.content || tool.script}
									</code>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			case "browserSnapshot": {
				return (
					<div style={headerStyle}>
						{toolIcon("eye")}
						<span style={{ fontWeight: "bold" }}>
							{message.type === "ask" ? "Wants to inspect page elements" : "Inspected page elements"}
						</span>
					</div>
				)
			}
			case "browserActions": {
				return (
					<div style={headerStyle}>
						{toolIcon("run-all")}
						<span style={{ fontWeight: "bold" }}>
							{message.type === "ask"
								? `Wants to run ${(tool as any).count ?? "batch"} browser actions`
								: `Ran ${(tool as any).count ?? "batch"} browser actions`}
						</span>
					</div>
				)
			}
			case "renderPreview": {
				return (
					<>
						<div style={headerStyle}>
							{toolIcon("preview")}
							<span style={{ fontWeight: "bold" }}>
								{message.type === "ask" ? t("chat:browser.wantsToRender") : t("chat:browser.didRender")}
							</span>
						</div>
						<div className="pl-6">
							<ToolUseBlock>
								<ToolUseBlockHeader className="group">
									<div className="flex flex-col gap-1 text-xs">
										<span className="text-vscode-descriptionForeground break-all">
											{tool.content || tool.url}
										</span>
										{(tool.width || tool.height) && (
											<span className="text-vscode-descriptionForeground/70">
												{tool.width}×{tool.height}
											</span>
										)}
									</div>
								</ToolUseBlockHeader>
							</ToolUseBlock>
						</div>
					</>
				)
			}
			default:
				return null
		}
	}

	switch (message.type) {
		case "say":
			switch (message.say) {
				case "diff_error":
					return (
						<ErrorRow
							type="diff_error"
							message={message.text || ""}
							expandable={true}
							showCopyButton={true}
							provider={executingProvider}
							modelId={executingModelId}
						/>
					)
				case "subtask_result":
					// Get the child task ID that produced this result
					const completedChildTaskId = currentTaskItem?.completedByChildId
					return (
						<div className="border-l border-muted-foreground/80 ml-2 pl-4 pt-2 pb-1 -mt-5">
							<div style={headerStyle}>
								<span style={{ fontWeight: "bold" }}>{t("chat:subtasks.resultContent")}</span>
								<Check className="size-3" />
							</div>
							<MarkdownBlock markdown={message.text} />
							{completedChildTaskId && (
								<button
									className="cursor-pointer flex gap-1 items-center mt-2 text-vscode-descriptionForeground hover:text-vscode-descriptionForeground hover:underline font-normal"
									onClick={() =>
										vscode.postMessage({ type: "showTaskWithId", text: completedChildTaskId })
									}>
									{t("chat:subtasks.goToSubtask")}
									<ArrowRight className="size-3" />
								</button>
							)}
						</div>
					)
				case "reasoning":
					return (
						<ReasoningBlock
							content={message.text || ""}
							ts={message.ts}
							isStreaming={isStreaming}
							isLast={isLast}
							isPartial={message.partial}
							duration={(message as any).duration}
						/>
					)
				case "api_req_started": {
					const hasError =
						((cost === null || cost === undefined) && apiRequestFailedMessage) ||
						apiReqStreamingFailedMessage
					const hasCancel = apiReqCancelReason !== undefined && apiReqCancelReason !== null
					const hasPositiveCost = typeof cost === "number" && cost > 0

					if (!hasError && !hasCancel && !hasPositiveCost) {
						return null
					}

					return (
						<>
							<div className="group text-xs transition-opacity my-1 flex items-center justify-between opacity-45 hover:opacity-100">
								<div className="flex items-center gap-2 flex-grow min-w-0">
									{icon}
									{title}
								</div>
								{hasPositiveCost && (
									<div className="text-[10px] text-vscode-descriptionForeground font-mono bg-vscode-badge-background/10 border border-vscode-editorGroup-border/30 px-1.5 py-0.5 rounded-full">
										${cost.toFixed(4)}
									</div>
								)}
							</div>
							{(((cost === null || cost === undefined) && apiRequestFailedMessage) ||
								apiReqStreamingFailedMessage) && (
								<ErrorRow
									type="api_failure"
									message={apiRequestFailedMessage || apiReqStreamingFailedMessage || ""}
									docsURL={
										apiRequestFailedMessage?.toLowerCase().includes("powershell")
											? "https://github.com/mirror/mirror/wiki/TroubleShooting-%E2%80%90-%22PowerShell-is-not-recognized-as-an-internal-or-external-command%22"
											: undefined
									}
									errorDetails={apiReqStreamingFailedMessage}
									provider={executingProvider}
									modelId={executingModelId}
								/>
							)}
						</>
					)
				}
				case "api_req_retry_delayed":
					let body = t(`chat:apiRequest.failed`)
					let retryInfo, rawError, code, docsURL
					if (message.text !== undefined) {
						// Try to show richer error message for that code, if available
						const potentialCode = parseInt(message.text.substring(0, 3))
						if (!isNaN(potentialCode) && potentialCode >= 400) {
							code = potentialCode
							const stringForError = `chat:apiRequest.errorMessage.${code}`
							if (i18n.exists(stringForError)) {
								body = t(stringForError)
								// Fill this out in upcoming PRs
								// Do not remove this
								// switch(code) {
								// 	case ERROR_CODE:
								// 		docsURL = ???
								// 		break;
								// }
							} else {
								// Non-HTTP-status-code error message - store full text as errorDetails
								body = t("chat:apiRequest.errorMessage.unknown")
								docsURL = "https://github.com/ReflectAIs/mirror-vs/issues/new?template=bug_report.yml"
							}
						}

						// This isn't pretty, but since the retry logic happens at a lower level
						// and the message object is just a flat string, we need to extract the
						// retry information using this "tag" as a convention
						const retryTimerMatch = message.text.match(/<retry_timer>(.*?)<\/retry_timer>/)
						const retryTimer = retryTimerMatch && retryTimerMatch[1] ? parseInt(retryTimerMatch[1], 10) : 0
						rawError = message.text.replace(/<retry_timer>(.*?)<\/retry_timer>/, "").trim()
						retryInfo = retryTimer > 0 && (
							<p
								className={cn(
									"mt-2 font-light text-xs  text-vscode-descriptionForeground cursor-default flex items-center gap-1 transition-all duration-1000",
									retryTimer === 0 ? "opacity-0 max-h-0" : "max-h-2 opacity-100",
								)}>
								<Repeat2 className="size-3" strokeWidth={1.5} />
								<span>{retryTimer}s</span>
							</p>
						)
					}
					return (
						<ErrorRow
							type="api_req_retry_delayed"
							code={code}
							message={body}
							docsURL={docsURL}
							additionalContent={retryInfo}
							errorDetails={rawError}
							provider={executingProvider}
							modelId={executingModelId}
						/>
					)
				case "api_req_rate_limit_wait": {
					const isWaiting = message.partial === true

					const waitSeconds = (() => {
						if (!message.text) return undefined
						try {
							const data = JSON.parse(message.text)
							return typeof data.seconds === "number" ? data.seconds : undefined
						} catch {
							return undefined
						}
					})()

					return isWaiting && waitSeconds !== undefined ? (
						<div
							className={`group text-sm transition-opacity opacity-100`}
							style={{
								...headerStyle,
								marginBottom: 0,
								justifyContent: "space-between",
							}}>
							<div style={{ display: "flex", alignItems: "center", gap: "10px", flexGrow: 1 }}>
								<ProgressIndicator />
								<span style={{ color: normalColor }}>{t("chat:apiRequest.rateLimitWait")}</span>
							</div>
							<span className="text-xs font-light text-vscode-descriptionForeground">{waitSeconds}s</span>
						</div>
					) : null
				}
				case "api_req_finished":
					return null // we should never see this message type
				case "terminal_callback":
					return (
						<TerminalCallbackNudge
							text={message.text}
							onNavigateToMessage={onNavigateToMessage}
							messageTs={message.ts}
						/>
					)
				case "text": {
					const displayText = message.text?.replace(/^<work_note>\s*/i, "").replace(/\s*<\/work_note>$/i, "")
					return (
						<div className="group my-1 px-1 py-0.5 transition-all">
							<div className="leading-[1.6] text-[13px]">
								<Markdown markdown={displayText} partial={message.partial} />
								{message.images && message.images.length > 0 && (
									<div style={{ marginTop: "10px" }}>
										{message.images.map((image, index) => (
											<ImageBlock key={index} imageData={image} />
										))}
									</div>
								)}
							</div>
							{!message.partial && displayText && (
								<div
									className={cn(
										"mt-1.5 flex items-center gap-2 text-[11px] text-vscode-descriptionForeground/60 transition-opacity duration-150",
										isLast ? "opacity-100" : "opacity-0 group-hover:opacity-100",
									)}>
									<button
										type="button"
										onClick={() => {
											navigator.clipboard.writeText(displayText || "")
										}}
										className="p-1 rounded hover:bg-white/[0.06] text-vscode-descriptionForeground/70 hover:text-vscode-foreground transition-colors cursor-pointer bg-transparent border-none"
										title="Copy response">
										<Copy className="size-3" />
									</button>
									<OpenMarkdownPreviewButton markdown={displayText} />
									{message.ts && (
										<span className="text-[10.5px] text-vscode-descriptionForeground/50 select-none">
											{(() => {
												const diffMin = Math.floor((Date.now() - message.ts) / 60000)
												if (diffMin < 1) return "Just now"
												if (diffMin < 60) return `${diffMin}m ago`
												const diffHr = Math.floor(diffMin / 60)
												if (diffHr < 24) return `${diffHr}h ago`
												return `${Math.floor(diffHr / 24)}d ago`
											})()}
										</span>
									)}
								</div>
							)}
						</div>
					)
				}
				case "user_feedback": {
					if (
						message.text?.startsWith("[Terminal Callback:") ||
						message.text?.startsWith("[Terminal Notice:")
					) {
						return (
							<TerminalCallbackNudge
								text={message.text}
								onNavigateToMessage={onNavigateToMessage}
								messageTs={message.ts}
							/>
						)
					}
					const isCollapsible =
						!isLast &&
						!isEditing &&
						!!message.text &&
						(message.text.length > 180 || message.text.split("\n").length > 3)

					return (
						<div
							className={cn(
								"group flex items-center my-2 px-0.5 gap-2",
								isEditing ? "justify-stretch" : "justify-end",
							)}>
							{!isEditing && !isStreaming && (
								<div
									className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 shrink-0"
									onClick={(e) => e.stopPropagation()}>
									<button
										className="cursor-pointer text-vscode-descriptionForeground/70 hover:text-vscode-foreground p-1 rounded hover:bg-white/10 transition-colors shrink-0 bg-transparent border-none"
										title="Revert chat to this message"
										onClick={(e) => {
											e.stopPropagation()
											vscode.postMessage({
												type: "revertHistory",
												messageTs: message.ts,
												inclusive: false,
											})
										}}>
										<RotateCcw className="size-3" aria-label="Revert to here icon" />
									</button>
									<button
										className="cursor-pointer text-vscode-descriptionForeground/70 hover:text-vscode-foreground p-1 rounded hover:bg-white/10 transition-colors shrink-0 bg-transparent border-none"
										title="Edit message"
										onClick={(e) => {
											e.stopPropagation()
											handleEditClick()
										}}>
										<Edit className="size-3" aria-label="Edit message icon" />
									</button>
									<button
										className="cursor-pointer text-vscode-descriptionForeground/70 hover:text-vscode-errorForeground p-1 rounded hover:bg-white/10 transition-colors shrink-0 bg-transparent border-none"
										title="Delete message"
										onClick={(e) => {
											e.stopPropagation()
											vscode.postMessage({ type: "deleteMessage", value: message.ts })
										}}>
										<Trash2 className="size-3" aria-label="Delete message icon" />
									</button>
								</div>
							)}
							<div
								className={cn(
									"rounded-2xl transition-all relative overflow-hidden text-sm",
									isEditing ? "w-full p-3" : "max-w-[85%] px-3.5 py-2",
									isCollapsible && !isUserMessageExpanded && "cursor-pointer hover:bg-[#303034]",
									isSticky
										? "border border-vscode-focusBorder bg-[#2c2c31] shadow-sm"
										: "border border-white/[0.08] bg-[#27272a] hover:border-white/[0.15]",
								)}
								onClick={() => {
									if (isCollapsible && !isUserMessageExpanded) {
										const selection = window.getSelection()?.toString()
										if (!selection) {
											setIsUserMessageExpanded(true)
										}
									}
								}}>
								{isEditing ? (
									<div className="flex flex-col gap-2">
										<ChatTextArea
											inputValue={editedContent}
											setInputValue={setEditedContent}
											sendingDisabled={false}
											selectApiConfigDisabled={true}
											placeholderText={t("chat:editMessage.placeholder")}
											selectedImages={editImages}
											setSelectedImages={setEditImages}
											onSend={handleSaveEdit}
											onSelectImages={handleSelectImages}
											shouldDisableImages={false}
											mode={editMode}
											setMode={setEditMode}
											modeShortcutText=""
											isEditMode={true}
											onCancel={handleCancelEdit}
										/>
									</div>
								) : (
									<div className="w-full">
										<div
											className={cn(
												"flex-grow wrap-anywhere text-zinc-100 whitespace-pre-wrap select-text leading-relaxed font-normal text-[13px]",
												isCollapsible &&
													!isUserMessageExpanded &&
													"line-clamp-4 overflow-hidden",
											)}
											onClick={(e) => {
												const selection = window.getSelection()?.toString()
												if (!selection) {
													if (isCollapsible) {
														setIsUserMessageExpanded((prev) => !prev)
													} else {
														onNavigateToMessage?.(message.ts)
													}
												}
											}}
											title={
												isCollapsible
													? isUserMessageExpanded
														? "Click to collapse message"
														: "Click to expand message"
													: undefined
											}>
											<Mention text={message.text} withShadow />
										</div>
										{isCollapsible && (
											<button
												type="button"
												className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-vscode-textLink-foreground hover:underline cursor-pointer select-none"
												onClick={(e) => {
													e.stopPropagation()
													setIsUserMessageExpanded((prev) => !prev)
												}}>
												<span>{isUserMessageExpanded ? "Show less" : "Show more"}</span>
												<ChevronDown
													className={cn(
														"size-3 transition-transform duration-200",
														isUserMessageExpanded && "rotate-180",
													)}
												/>
											</button>
										)}
									</div>
								)}
								{!isEditing &&
									message.images &&
									message.images.length > 0 &&
									(!isCollapsible || isUserMessageExpanded) && (
										<Thumbnails images={message.images} style={{ marginTop: "8px" }} />
									)}
							</div>
						</div>
					)
				}
				case "user_feedback_diff":
					const tool = safeJsonParse<MirrorSayTool>(message.text)
					return (
						<div style={{ marginTop: -10, width: "100%" }}>
							<CodeAccordion
								code={tool?.diff}
								language="diff"
								isFeedback={true}
								isExpanded={isExpanded}
								onToggleExpand={handleToggleExpand}
							/>
						</div>
					)
				case "error":
					// Check if this is a model response error based on marker strings from backend
					const isNoToolsUsedError = message.text === "MODEL_NO_TOOLS_USED"
					const isNoAssistantMessagesError = message.text === "MODEL_NO_ASSISTANT_MESSAGES"

					if (isNoToolsUsedError) {
						return (
							<ErrorRow
								type="error"
								title={t("chat:modelResponseIncomplete")}
								message={t("chat:modelResponseErrors.noToolsUsed")}
								errorDetails={t("chat:modelResponseErrors.noToolsUsedDetails")}
								provider={executingProvider}
								modelId={executingModelId}
							/>
						)
					}

					if (isNoAssistantMessagesError) {
						return (
							<ErrorRow
								type="error"
								title={t("chat:modelResponseIncomplete")}
								message={t("chat:modelResponseErrors.noAssistantMessages")}
								errorDetails={t("chat:modelResponseErrors.noAssistantMessagesDetails")}
								provider={executingProvider}
								modelId={executingModelId}
							/>
						)
					}

					// Fallback for generic errors
					return (
						<ErrorRow
							type="error"
							message={message.text || t("chat:error")}
							errorDetails={message.text}
							provider={executingProvider}
							modelId={executingModelId}
						/>
					)
				case "completion_result":
					return (
						<div className="group my-1 px-1 py-0.5 transition-all">
							<div className="leading-[1.6] text-[13px]">
								<Markdown markdown={message.text} />
							</div>
							{message.text && (
								<div
									className={cn(
										"mt-1.5 flex items-center gap-2 text-[11px] text-vscode-descriptionForeground/60 transition-opacity duration-150",
										isLast ? "opacity-100" : "opacity-0 group-hover:opacity-100",
									)}>
									<button
										type="button"
										onClick={() => {
											navigator.clipboard.writeText(message.text || "")
										}}
										className="p-1 rounded hover:bg-white/[0.06] text-vscode-descriptionForeground/70 hover:text-vscode-foreground transition-colors cursor-pointer bg-transparent border-none"
										title="Copy response">
										<Copy className="size-3" />
									</button>
									<OpenMarkdownPreviewButton markdown={message.text} />
								</div>
							)}
						</div>
					)
				case "shell_integration_warning":
					return <CommandExecutionError />
				case "checkpoint_saved":
					return (
						<CheckpointSaved
							ts={message.ts!}
							commitHash={message.text!}
							currentHash={currentCheckpoint}
							checkpoint={message.checkpoint}
							onJumpToPreviousCheckpoint={onJumpToPreviousCheckpoint}
						/>
					)
				case "condense_context":
					// In-progress state
					if (message.partial) {
						return <InProgressRow eventType="condense_context" />
					}
					// Completed state
					if (message.contextCondense) {
						return <CondensationResultRow data={message.contextCondense} />
					}
					return null
				case "condense_context_error":
					return <CondensationErrorRow errorText={message.text} />
				case "sliding_window_truncation":
					// In-progress state
					if (message.partial) {
						return <InProgressRow eventType="sliding_window_truncation" />
					}
					// Completed state
					if (message.contextTruncation) {
						return <TruncationResultRow data={message.contextTruncation} />
					}
					return null
				case "codebase_search_result":
					let parsed: {
						content: {
							query: string
							results: Array<{
								filePath: string
								score: number
								startLine: number
								endLine: number
								codeChunk: string
							}>
						}
					} | null = null

					try {
						if (message.text) {
							parsed = JSON.parse(message.text)
						}
					} catch (error) {
						console.error("Failed to parse codebaseSearch content:", error)
					}

					if (parsed && !parsed?.content) {
						console.error("Invalid codebaseSearch content structure:", parsed.content)
						return <div>Error displaying search results.</div>
					}

					const { results = [] } = parsed?.content || {}

					return <CodebaseSearchResultsDisplay results={results} />
				case "user_edit_todos":
					return <UpdateTodoListToolBlock userEdited onChange={() => {}} />
				case "tool" as any:
					// Handle say tool messages
					const sayTool = safeJsonParse<MirrorSayTool>(message.text)
					if (!sayTool) return null

					switch (sayTool.tool) {
						case "runSlashCommand": {
							const slashCommandInfo = sayTool
							return (
								<>
									<div style={headerStyle}>
										<span
											className="codicon codicon-terminal-cmd"
											style={{
												color: "var(--vscode-foreground)",
												marginBottom: "-1.5px",
											}}></span>
										<span style={{ fontWeight: "bold" }}>{t("chat:slashCommand.didRun")}</span>
									</div>
									<div className="pl-6">
										<ToolUseBlock>
											<ToolUseBlockHeader
												style={{
													display: "flex",
													flexDirection: "column",
													alignItems: "flex-start",
													gap: "4px",
													padding: "10px 12px",
												}}>
												<div
													style={{
														display: "flex",
														alignItems: "center",
														gap: "8px",
														width: "100%",
													}}>
													<span
														style={{
															fontWeight: "500",
															fontSize: "var(--vscode-font-size)",
														}}>
														/{slashCommandInfo.command}
													</span>
													{slashCommandInfo.args && (
														<span
															style={{
																color: "var(--vscode-descriptionForeground)",
																fontSize: "var(--vscode-font-size)",
															}}>
															{slashCommandInfo.args}
														</span>
													)}
												</div>
												{slashCommandInfo.description && (
													<div
														style={{
															color: "var(--vscode-descriptionForeground)",
															fontSize: "calc(var(--vscode-font-size) - 1px)",
														}}>
														{slashCommandInfo.description}
													</div>
												)}
												{slashCommandInfo.source && (
													<div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
														<VSCodeBadge
															style={{ fontSize: "calc(var(--vscode-font-size) - 2px)" }}>
															{slashCommandInfo.source}
														</VSCodeBadge>
													</div>
												)}
											</ToolUseBlockHeader>
										</ToolUseBlock>
									</div>
								</>
							)
						}
						case "readCommandOutput": {
							const formatBytes = (bytes: number) => {
								if (bytes < 1024) return `${bytes} B`
								if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
								return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
							}

							// Determine if this is a search operation
							const isSearch = sayTool.searchPattern !== undefined

							let infoText = ""
							if (isSearch) {
								// Search mode: show pattern and match count
								const matchText =
									sayTool.matchCount !== undefined
										? sayTool.matchCount === 1
											? "1 match"
											: `${sayTool.matchCount} matches`
										: ""
								infoText = `search: "${sayTool.searchPattern}"${matchText ? ` • ${matchText}` : ""}`
							} else if (
								sayTool.readStart !== undefined &&
								sayTool.readEnd !== undefined &&
								sayTool.totalBytes !== undefined
							) {
								// Read mode: show byte range
								infoText = `${formatBytes(sayTool.readStart)} - ${formatBytes(sayTool.readEnd)} of ${formatBytes(sayTool.totalBytes)}`
							} else if (sayTool.totalBytes !== undefined) {
								infoText = formatBytes(sayTool.totalBytes)
							}

							return (
								<div style={headerStyle}>
									<BookOpen className="w-4 shrink-0" aria-label="Read command output icon" />
									<span style={{ fontWeight: "bold" }}>{t("chat:readCommandOutput.title")}</span>
									{infoText && (
										<span
											className="text-xs ml-1"
											style={{ color: "var(--vscode-descriptionForeground)" }}>
											({infoText})
										</span>
									)}
								</div>
							)
						}
						default:
							return null
					}
				case "image":
					// Parse the JSON to get imageUri and imagePath
					const imageInfo = safeJsonParse<{ imageUri: string; imagePath: string }>(message.text || "{}")
					if (!imageInfo) {
						return null
					}
					return (
						<div style={{ marginTop: "10px" }}>
							<ImageBlock imageUri={imageInfo.imageUri} imagePath={imageInfo.imagePath} />
						</div>
					)
				case "too_many_tools_warning": {
					const warningData = safeJsonParse<{
						toolCount: number
						serverCount: number
						threshold: number
					}>(message.text || "{}")
					if (!warningData) return null
					const toolsPart = t("chat:tooManyTools.toolsPart", { count: warningData.toolCount })
					const serversPart = t("chat:tooManyTools.serversPart", { count: warningData.serverCount })
					return (
						<WarningRow
							title={t("chat:tooManyTools.title")}
							message={t("chat:tooManyTools.messageTemplate", {
								tools: toolsPart,
								servers: serversPart,
								threshold: warningData.threshold,
							})}
							actionText={t("chat:tooManyTools.openMcpSettings")}
							onAction={() =>
								window.postMessage(
									{ type: "action", action: "settingsButtonClicked", values: { section: "mcp" } },
									"*",
								)
							}
						/>
					)
				}
				case "progress":
					return (
						<ImageProgressRow
							text={message.text}
							partial={message.partial}
							isStreaming={isStreaming && isLast}
						/>
					)
				default:
					return (
						<>
							{title && (
								<div style={headerStyle}>
									{icon}
									{title}
								</div>
							)}
							<div style={{ paddingTop: 10 }}>
								<Markdown markdown={message.text} partial={message.partial} />
							</div>
						</>
					)
			}
		case "ask":
			switch (message.ask) {
				case "mistake_limit_reached":
					return (
						<ErrorRow
							type="mistake_limit"
							message={message.text || ""}
							errorDetails={message.text}
							provider={executingProvider}
							modelId={executingModelId}
						/>
					)
				case "command":
					if ((message as any).batchCommands && Array.isArray((message as any).batchCommands)) {
						return <BatchCommandExecution batchCommands={(message as any).batchCommands} isLast={isLast} />
					}
					return <CommandExecution executionId={message.ts.toString()} text={message.text} />
				case "use_mcp_server":
					// Parse the message text to get the MCP server request
					const messageJson = safeJsonParse<any>(message.text, {})

					// Extract the response field if it exists
					const { response, ...mcpServerRequest } = messageJson

					// Create the useMcpServer object with the response field
					const useMcpServer: MirrorAskUseMcpServer = {
						...mcpServerRequest,
						response,
					}

					if (!useMcpServer) {
						return null
					}

					const server = mcpServers.find((server) => server.name === useMcpServer.serverName)

					return (
						<>
							<div style={headerStyle}>
								{icon}
								{title}
							</div>
							<div className="w-full bg-vscode-editor-background border border-vscode-border rounded-xs p-2 mt-2">
								{useMcpServer.type === "access_mcp_resource" && (
									<McpResourceRow
										item={{
											// Use the matched resource/template details, with fallbacks
											...(findMatchingResourceOrTemplate(
												useMcpServer.uri || "",
												server?.resources,
												server?.resourceTemplates,
											) || {
												name: "",
												mimeType: "",
												description: "",
											}),
											// Always use the actual URI from the request
											uri: useMcpServer.uri || "",
										}}
									/>
								)}
								{useMcpServer.type === "use_mcp_tool" && (
									<McpExecution
										executionId={message.ts.toString()}
										text={useMcpServer.arguments !== "{}" ? useMcpServer.arguments : undefined}
										serverName={useMcpServer.serverName}
										toolName={useMcpServer.toolName}
										isArguments={true}
										server={server}
										useMcpServer={useMcpServer}
										alwaysAllowMcp={alwaysAllowMcp}
									/>
								)}
							</div>
						</>
					)
				case "completion_result":
					if (message.text) {
						return (
							<div className="group">
								<div style={headerStyle}>
									{icon}
									{title}
									<div style={{ flexGrow: 1 }} />
									<OpenMarkdownPreviewButton markdown={message.text} />
								</div>
								<div style={{ color: "var(--vscode-charts-green)", paddingTop: 10 }}>
									<Markdown markdown={message.text} partial={message.partial} />
								</div>
							</div>
						)
					} else {
						return null // Don't render anything when we get a completion_result ask without text
					}
				case "followup":
					return (
						<>
							{title && (
								<div style={headerStyle}>
									{icon}
									{title}
								</div>
							)}
							<div className="ml-6 flex flex-col gap-3 rounded-xl border border-vscode-focusBorder/25 bg-vscode-editor-background/35 p-3 sm:p-3.5">
								<div className="border-b border-vscode-panel-border/70 pb-3 text-sm leading-relaxed">
									<Markdown
										markdown={message.partial === true ? message?.text : followUpData?.question}
									/>
								</div>
								<FollowUpSuggest
									suggestions={followUpData?.suggest}
									onSuggestionClick={onSuggestionClick}
									ts={message?.ts}
									onCancelAutoApproval={onFollowUpUnmount}
									isAnswered={isFollowUpAnswered}
									isFollowUpAutoApprovalPaused={isFollowUpAutoApprovalPaused}
								/>
							</div>
						</>
					)
				case "context_truncation": {
					const payload = safeJsonParse<{
						error?: string
						prevContextTokens?: number
						messageCount?: number
					}>(message.text)
					return (
						<div className="my-1.5 rounded-md border border-vscode-editorWarning-foreground/40 bg-vscode-editorWarning-background/10 px-3 py-2 text-xs">
							<div className="flex items-center gap-2 font-semibold text-vscode-editorWarning-foreground">
								<span className="codicon codicon-warning shrink-0" />
								<span>Context condensation failed — approval required to remove older messages</span>
							</div>
							{payload?.error && (
								<div className="mt-1 text-vscode-descriptionForeground break-words">
									{payload.error}
								</div>
							)}
							<div className="mt-1 text-[11px] text-vscode-descriptionForeground/80">
								Choose <strong>Retry Condense</strong> to summarize again without losing messages, or{" "}
								<strong>Remove Older Messages</strong> to truncate older turns (auto-approves after 60s
								in autonomous mode).
							</div>
						</div>
					)
				}
				case "auto_approval_max_req_reached": {
					return <AutoApprovedRequestLimitWarning message={message} />
				}
				default:
					return null
			}
	}
}
