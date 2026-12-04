import React, { memo, useEffect, useMemo, useState } from "react"
import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import type { MirrorMessage, MirrorSayTool } from "@mirror-vs/types"
import { safeJsonParse } from "@shared/core"
import { parseCommandAndOutput } from "./CommandExecution"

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
					case "editedExistingFile":
					case "appliedDiff":
					case "newFileCreated":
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

export const WorkGroupRow = memo(({ items, durationMs, isWorking = false, renderItem }: WorkGroupRowProps) => {
	const [isExpanded, setIsExpanded] = useState(false)
	const [liveMs, setLiveMs] = useState(durationMs)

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

	return (
		<div className="px-4 py-1.5 mb-1 select-none min-w-0 max-w-full">
			<button
				type="button"
				onClick={() => setIsExpanded((prev) => !prev)}
				className={cn(
					"inline-flex items-center gap-1 py-0.5 text-[12px] bg-transparent border-none cursor-pointer transition-colors duration-150 group",
					isWorking
						? "text-vscode-foreground/90 font-medium animate-pulse"
						: "text-vscode-descriptionForeground/75 hover:text-vscode-foreground",
				)}>
				<span>{label}</span>
				<ChevronRight
					className={cn(
						"size-3 shrink-0 transition-transform duration-200 ease-out text-vscode-descriptionForeground/60 group-hover:text-vscode-foreground",
						isExpanded && "rotate-90",
					)}
				/>
			</button>
			{isExpanded && (
				<div className="mt-1 pl-3 border-l border-white/[0.08] flex flex-col gap-0.5 min-w-0 max-w-full collapse-expand-in">
					{items
						.filter((item) => {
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
						})
						.map((item, idx) => (
							<React.Fragment key={`${item.ts}-${idx}`}>{renderItem(item, idx)}</React.Fragment>
						))}
				</div>
			)}
		</div>
	)
})

WorkGroupRow.displayName = "WorkGroupRow"
