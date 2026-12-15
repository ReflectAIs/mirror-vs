import React, { memo, useMemo } from "react"
import { ChevronUp } from "lucide-react"
import type { MirrorMessage } from "@mirror-vs/types"

interface StickyUserMessageHudProps {
	displayedMessages: MirrorMessage[]
	visibleRange: { startIndex: number; endIndex: number }
	onJumpToMessage: (index: number) => void
	hasFloatingChatHud?: boolean
}

function cleanMessagePreview(text?: string): string {
	if (!text) return "User prompt"
	const cleaned = text.replace(/\[Terminal (Notice|Callback):.*?\]/gs, "").trim()
	const firstLine = cleaned.split("\n")[0]?.trim() || "User prompt"
	return firstLine.length > 55 ? firstLine.slice(0, 55) + "…" : firstLine
}

export const StickyUserMessageHud = memo(
	({ displayedMessages, visibleRange, onJumpToMessage }: StickyUserMessageHudProps) => {
		// Collect all user feedback messages with their list indices
		const userTurns = useMemo(() => {
			const list: { index: number; message: MirrorMessage }[] = []
			displayedMessages.forEach((msg, idx) => {
				if (msg.say === "user_feedback") {
					list.push({ index: idx, message: msg })
				}
			})
			return list
		}, [displayedMessages])

		// Top sticky turn: User message that has scrolled above the top of the viewport
		const topStickyTurn = useMemo(() => {
			if (userTurns.length === 0) return null
			let candidate: { index: number; message: MirrorMessage } | null = null
			for (const turn of userTurns) {
				if (turn.index < visibleRange.startIndex) {
					candidate = turn
				} else {
					break
				}
			}
			return candidate
		}, [userTurns, visibleRange.startIndex])

		if (!topStickyTurn) {
			return null
		}

		const topPreview = cleanMessagePreview(topStickyTurn.message.text)

		return (
			<button
				type="button"
				data-testid="sticky-user-top"
				onClick={() => onJumpToMessage(topStickyTurn.index)}
				title={topStickyTurn.message.text}
				className="absolute top-0 left-0 right-0 z-20 px-3 py-1.5 bg-vscode-editor-background/95 backdrop-blur-sm border-b border-vscode-panel-border/60 flex items-center justify-between gap-2 text-xs text-vscode-foreground/85 hover:text-vscode-foreground transition-colors cursor-pointer text-left">
				<span className="truncate">{topPreview}</span>
				<ChevronUp className="size-3.5 shrink-0 text-vscode-descriptionForeground" />
			</button>
		)
	},
)
