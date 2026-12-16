import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CheckCircle2, ChevronRight, Circle, Pause } from "lucide-react"
import { cn } from "@/lib/utils"
import type { MirrorMessage, MirrorSayTool } from "@mirror-vs/types"
import { safeJsonParse } from "@shared/core"
import { parseCommandAndOutput } from "./CommandExecution"

interface TodoStepItem {
	id?: string
	content: string
	status?: "completed" | "in_progress" | "pending"
}

function getLatestTodos(items: MirrorMessage[]): TodoStepItem[] {
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]
		if (item.type === "ask" && item.ask === "tool" && item.text) {
			const parsed = safeJsonParse<{ tool?: string; todos?: TodoStepItem[] }>(item.text)
			if (parsed?.tool === "updateTodoList" && Array.isArray(parsed.todos)) {
				return parsed.todos
			}
		}
	}
	return []
}

function isUpdateTodoListMessage(item: MirrorMessage): boolean {
	if (item.type !== "ask" || item.ask !== "tool" || !item.text) return false
	const parsed = safeJsonParse<{ tool?: string }>(item.text)
	return parsed?.tool === "updateTodoList"
}

function StepsProgressRing({ completed, total }: { completed: number; total: number }) {
	if (total > 0 && completed >= total) {
		return <CheckCircle2 className="size-3 shrink-0 text-emerald-400" />
	}
	const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0
	const r = 4.5
	const circumference = 2 * Math.PI * r
	const dashOffset = circumference * (1 - ratio)
	return (
		<svg className="size-3 shrink-0 -rotate-90" viewBox="0 0 12 12" aria-hidden="true">
			<circle cx="6" cy="6" r={r} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
			<circle
				cx="6"
				cy="6"
				r={r}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinecap="round"
				strokeDasharray={circumference}
				strokeDashoffset={dashOffset}
			/>
		</svg>
	)
}

export interface WorkGroupRowProps {
	items: MirrorMessage[]
	durationMs: number
	isWorking?: boolean
	renderItem: (msg: MirrorMessage, index: number) => React.ReactNode
}

export function formatWorkDuration(ms: number): string {
	const totalSec = Math.max(1, Math.round(ms / 1000))
	if (totalSec < 60) return `${totalSec}s`
	const mins = Math.floor(totalSec / 60)
	const rem = totalSec % 60
	return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

export function getWorkGroupHeadline(items: MirrorMessage[]): string | undefined {
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]
		if (item.ask === "command") {
			const { command } = parseCommandAndOutput(item.text)
			const cmd = command.trim().split("\n")[0] || ""
			if (cmd) {
				const short = cmd.length > 36 ? `${cmd.slice(0, 33)}...` : cmd
				return `Running ${short}`
			}
			return "Running command"
		}
		if (item.ask === "tool") {
			const tool = safeJsonParse<MirrorSayTool>(item.text)
			if (tool?.tool) {
				const base = tool.path ? tool.path.split("/").pop() : undefined
				switch (tool.tool as string) {
					case "readFile":
						return base ? `Reading ${base}` : "Reading files"
					case "newFileCreated":
						return base ? `Creating ${base}` : "Creating files"
					case "editedExistingFile":
					case "appliedDiff":
					case "edit_file":
						return base ? `Editing ${base}` : "Editing files"
					case "searchFiles":
					case "codebaseSearch":
						return "Searching codebase"
					case "listFilesTopLevel":
					case "listFilesRecursive":
						return "Exploring files"
					case "webSearch":
						return "Searching web"
					case "fetchUrl":
						return "Reading URL"
					default:
						return tool.tool
				}
			}
		}
		if (item.say === "reasoning") return "Thinking"
		if (item.say === "terminal_callback") return "Terminal callback"
	}
	return undefined
}

// Persist WorkGroupRow expanded state across Virtuoso virtualization/remounts during streaming
const workGroupExpandedCache = new Map<number, boolean>()
const workGroupStepsExpandedCache = new Map<number, boolean>()

/** Distance (px) from the bottom still considered "at the bottom". */
const WORK_GROUP_BOTTOM_THRESHOLD = 24

export const WorkGroupRow = memo(({ items, durationMs, isWorking = false, renderItem }: WorkGroupRowProps) => {
	const groupKey = items[0]?.ts
	const [isExpanded, setIsExpanded] = useState(() =>
		groupKey ? (workGroupExpandedCache.get(groupKey) ?? false) : false,
	)
	const [isStepsExpanded, setIsStepsExpanded] = useState(() =>
		groupKey ? (workGroupStepsExpandedCache.get(groupKey) ?? false) : false,
	)
	const [liveMs, setLiveMs] = useState(durationMs)

	const scrollRef = useRef<HTMLDivElement | null>(null)
	// Whether the panel should keep following new output. Starts true so opening the
	// panel jumps to the newest step; flips to false as soon as the user scrolls up.
	const followBottomRef = useRef(true)

	const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
		const el = scrollRef.current
		if (!el) return
		if (typeof el.scrollTo === "function") {
			el.scrollTo({ top: el.scrollHeight, behavior })
		} else {
			// Fallback for environments without Element.scrollTo (older webviews, jsdom).
			el.scrollTop = el.scrollHeight
		}
	}, [])

	const handleScroll = useCallback(() => {
		const el = scrollRef.current
		if (!el) return
		const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
		followBottomRef.current = distanceFromBottom <= WORK_GROUP_BOTTOM_THRESHOLD
	}, [])

	// On open (and whenever the panel is re-expanded), jump to the bottom so the newest
	// step is visible. Reset the follow flag so a fresh open always starts at the bottom.
	useEffect(() => {
		if (!isExpanded) return
		followBottomRef.current = true
		// Wait a frame so the expanded content has been laid out before measuring.
		const rafId = requestAnimationFrame(() => scrollToBottom("auto"))
		return () => cancelAnimationFrame(rafId)
	}, [isExpanded, scrollToBottom])

	// While expanded, keep the newest step in view as items stream in — but only if the
	// user hasn't scrolled up to read history.
	useEffect(() => {
		if (!isExpanded) return
		if (!followBottomRef.current) return
		const rafId = requestAnimationFrame(() => scrollToBottom("auto"))
		return () => cancelAnimationFrame(rafId)
	}, [isExpanded, items.length, scrollToBottom])

	const handleToggleExpand = () => {
		setIsExpanded((prev) => {
			const next = !prev
			if (groupKey) {
				workGroupExpandedCache.set(groupKey, next)
			}
			return next
		})
	}

	const handleToggleSteps = () => {
		setIsStepsExpanded((prev) => {
			const next = !prev
			if (groupKey) {
				workGroupStepsExpandedCache.set(groupKey, next)
			}
			return next
		})
	}

	const latestTodos = useMemo(() => getLatestTodos(items), [items])
	const completedSteps = useMemo(
		() => latestTodos.filter((todo) => todo.status === "completed").length,
		[latestTodos],
	)

	useEffect(() => {
		setLiveMs(durationMs)
	}, [durationMs])

	useEffect(() => {
		if (!isWorking || items.length === 0) return
		const startTs = items[0]?.ts || Date.now()
		const tick = () => setLiveMs(Math.max(1000, Date.now() - startTs))
		tick()
		const id = setInterval(tick, 1000)
		return () => clearInterval(id)
	}, [isWorking, items])

	const lastItem = items[items.length - 1]
	const hasPendingApproval = Boolean(lastItem?.type === "ask" && lastItem.isAnswered !== true && !isWorking)

	const headline = useMemo(
		() => ((isWorking || hasPendingApproval) && !isExpanded ? getWorkGroupHeadline(items) : undefined),
		[isWorking, hasPendingApproval, isExpanded, items],
	)

	const label = isWorking
		? headline
			? `${headline}  ${formatWorkDuration(liveMs)}`
			: `Working for ${formatWorkDuration(liveMs)}`
		: hasPendingApproval && headline
			? `${headline}  ${formatWorkDuration(liveMs)}`
			: `Worked for ${formatWorkDuration(liveMs)}`

	const visibleItems = useMemo(
		() =>
			items.filter((item) => {
				if (isUpdateTodoListMessage(item)) return false
				if (item.say !== "api_req_started") return true
				const info = safeJsonParse<{
					cost?: number
					cancelReason?: string
					streamingFailedMessage?: string
					apiRequestFailedMessage?: string
				}>(item.text)
				// Hide in-progress api_req_started ("• Working...") inside WorkGroupRow;
				// only show it if it failed or was cancelled.
				return Boolean(
					info &&
						(info.cancelReason !== undefined ||
							info.streamingFailedMessage !== undefined ||
							info.apiRequestFailedMessage !== undefined ||
							(typeof info.cost === "number" && info.cost > 0)),
				)
			}),
		[items],
	)

	return (
		<div className="px-4 py-1.5 mb-1 select-none min-w-0 max-w-full">
			<div className="flex items-center gap-2 flex-wrap">
				<button
					type="button"
					onClick={handleToggleExpand}
					className={cn(
						"inline-flex items-center gap-1 py-0.5 text-[12px] bg-transparent border-none cursor-pointer transition-colors duration-150 group",
						isWorking
							? "text-vscode-foreground/90 font-medium"
							: "text-vscode-descriptionForeground/75 hover:text-vscode-foreground",
					)}>
					<span>{label}</span>
					{(visibleItems.length > 0 || isWorking) && (
						<ChevronRight
							className={cn(
								"size-3 shrink-0 transition-transform duration-200 ease-out text-vscode-descriptionForeground/60 group-hover:text-vscode-foreground",
								isExpanded && "rotate-90",
							)}
						/>
					)}
				</button>
				{latestTodos.length > 0 && (
					<button
						type="button"
						data-testid="work-group-steps-pill"
						onClick={handleToggleSteps}
						className={cn(
							"inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[12px] border transition-colors cursor-pointer",
							isStepsExpanded
								? "bg-white/[0.06] border-white/25 text-vscode-foreground"
								: "bg-transparent border-white/[0.10] hover:border-white/20 text-vscode-descriptionForeground hover:text-vscode-foreground",
						)}>
						<StepsProgressRing completed={completedSteps} total={latestTodos.length} />
						<span>
							{completedSteps}/{latestTodos.length} steps
						</span>
					</button>
				)}
			</div>
			{isStepsExpanded && latestTodos.length > 0 && (
				<div
					data-testid="work-group-steps-list"
					className="mt-1.5 px-3 py-2 rounded-lg border border-white/[0.10] bg-white/[0.02] flex flex-col gap-1.5 min-w-0 max-w-full collapse-expand-in">
					{latestTodos.map((todo, idx) => {
						const isCompleted = todo.status === "completed"
						const isInProgress = todo.status === "in_progress"
						return (
							<div
								key={todo.id || `${idx}-${todo.content}`}
								className={cn(
									"flex items-center gap-2 text-[12px] leading-snug",
									isInProgress
										? "text-vscode-foreground font-medium"
										: "text-vscode-descriptionForeground/80",
								)}>
								{isCompleted ? (
									<CheckCircle2 className="size-3.5 shrink-0 text-vscode-descriptionForeground/65" />
								) : isInProgress ? (
									<Pause className="size-3.5 shrink-0 text-vscode-foreground/85" />
								) : (
									<Circle className="size-3.5 shrink-0 text-vscode-descriptionForeground/45" />
								)}
								<span className="min-w-0 break-words">{todo.content}</span>
							</div>
						)
					})}
				</div>
			)}
			{isExpanded && (
				<div
					ref={scrollRef}
					onScroll={handleScroll}
					data-testid="work-group-scroll"
					className="work-group-scroll mt-1 pl-3 pr-1 border-l border-white/[0.08] flex flex-col gap-0.5 min-w-0 max-w-full max-h-72 overflow-y-auto overscroll-contain collapse-expand-in">
					{visibleItems.length > 0 ? (
						visibleItems.map((item, idx) => (
							<React.Fragment key={`${item.ts}-${idx}`}>{renderItem(item, idx)}</React.Fragment>
						))
					) : isWorking ? (
						<div className="py-0.5 text-[11.5px] text-vscode-descriptionForeground/70">
							Waiting for model response...
						</div>
					) : null}
				</div>
			)}
		</div>
	)
})

WorkGroupRow.displayName = "WorkGroupRow"
