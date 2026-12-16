import { useCallback, useEffect, useState } from "react"
import { ArrowRight, ClipboardCopy, Timer, XCircle } from "lucide-react"

import { Button, StandardTooltip } from "@/components/ui"

import { useAppTranslation } from "@src/i18n/TranslationContext"
import { useExtensionState } from "@src/context/ExtensionStateContext"
import { SuggestionItem } from "@mirror-vs/types"
import { cn } from "@/lib/utils"

const DEFAULT_FOLLOWUP_TIMEOUT_MS = 60000
const COUNTDOWN_INTERVAL_MS = 1000

interface FollowUpSuggestProps {
	suggestions?: SuggestionItem[]
	onSuggestionClick?: (suggestion: SuggestionItem, event?: React.MouseEvent) => void
	ts: number
	onCancelAutoApproval?: () => void
	isAnswered?: boolean
	isFollowUpAutoApprovalPaused?: boolean
}

export const FollowUpSuggest = ({
	suggestions = [],
	onSuggestionClick,
	ts = 1,
	onCancelAutoApproval,
	isAnswered = false,
	isFollowUpAutoApprovalPaused = false,
}: FollowUpSuggestProps) => {
	const { autoApprovalEnabled, alwaysAllowFollowupQuestions, followupAutoApproveTimeoutMs, mode } =
		useExtensionState()
	const [countdown, setCountdown] = useState<number | null>(null)
	const [suggestionSelected, setSuggestionSelected] = useState(false)
	const { t } = useAppTranslation()

	// Start countdown timer when auto-approval is enabled for follow-up questions
	useEffect(() => {
		// Only start countdown if auto-approval is enabled for follow-up questions and no suggestion has been selected
		// Also stop countdown if the question has been answered or auto-approval is paused (user is typing)
		if (
			mode !== "conversation" &&
			autoApprovalEnabled &&
			alwaysAllowFollowupQuestions &&
			suggestions.length > 0 &&
			!suggestionSelected &&
			!isAnswered &&
			!isFollowUpAutoApprovalPaused
		) {
			// Start with the configured timeout in seconds
			const timeoutMs =
				typeof followupAutoApproveTimeoutMs === "number" && !isNaN(followupAutoApproveTimeoutMs)
					? followupAutoApproveTimeoutMs
					: DEFAULT_FOLLOWUP_TIMEOUT_MS

			// Convert milliseconds to seconds for the countdown
			setCountdown(Math.floor(timeoutMs / 1000))

			// Update countdown every second
			const intervalId = setInterval(() => {
				setCountdown((prevCountdown) => {
					if (prevCountdown === null || prevCountdown <= 1) {
						clearInterval(intervalId)
						return null
					}
					return prevCountdown - 1
				})
			}, COUNTDOWN_INTERVAL_MS)

			// Clean up interval on unmount and notify parent component
			return () => {
				clearInterval(intervalId)
				// Notify parent component that this component is unmounting
				// so it can clear any related timeouts
				onCancelAutoApproval?.()
			}
		} else {
			setCountdown(null)
		}
	}, [
		mode,
		autoApprovalEnabled,
		alwaysAllowFollowupQuestions,
		suggestions,
		followupAutoApproveTimeoutMs,
		suggestionSelected,
		onCancelAutoApproval,
		isAnswered,
		isFollowUpAutoApprovalPaused,
	])
	const handleSuggestionClick = useCallback(
		(suggestion: SuggestionItem, event: React.MouseEvent) => {
			// Mark a suggestion as selected if it's not a shift-click (which just copies to input)
			if (!event.shiftKey) {
				setSuggestionSelected(true)
				// Also notify parent component to cancel auto-approval timeout
				// This prevents race conditions between visual countdown and actual timeout
				onCancelAutoApproval?.()
			}

			// Pass the suggestion object to the parent component
			// The parent component will handle mode switching if needed
			onSuggestionClick?.(suggestion, event)
		},
		[onSuggestionClick, onCancelAutoApproval],
	)

	// Don't render if there are no suggestions or no click handler.
	if (!suggestions?.length || !onSuggestionClick) {
		return null
	}

	return (
		<div className="mb-2 flex flex-col gap-2" role="group" aria-label="Suggested replies">
			<div className="flex items-center justify-between px-0.5 text-[10px] font-semibold uppercase tracking-wider text-vscode-descriptionForeground">
				<span>Quick replies</span>
				<span>
					{suggestions.length} {suggestions.length === 1 ? "option" : "options"}
				</span>
			</div>
			{suggestions.map((suggestion, index) => {
				const isFirstSuggestion = index === 0

				return (
					<div key={`${suggestion.answer}-${ts}`} className="w-full relative group">
						<Button
							variant="outline"
							className={cn(
								"group/reply min-h-11 text-left whitespace-normal break-words w-full h-auto px-2.5 py-2 justify-start rounded-xl",
								"border-vscode-panel-border/80 bg-vscode-input-background/45 hover:bg-vscode-list-hoverBackground hover:border-vscode-focusBorder/60",
								"focus-visible:ring-1 focus-visible:ring-vscode-focusBorder transition-colors",
								isFirstSuggestion &&
									countdown !== null &&
									!suggestionSelected &&
									!isAnswered &&
									"border-vscode-focusBorder/60",
							)}
							onClick={(event) => handleSuggestionClick(suggestion, event)}
							aria-label={suggestion.answer}>
							<span className="mr-2 flex size-6 shrink-0 items-center justify-center rounded-md bg-vscode-editor-background text-[10px] font-semibold text-vscode-descriptionForeground group-hover/reply:text-vscode-foreground">
								{index + 1}
							</span>
							<span className="min-w-0 flex-1 py-0.5 leading-relaxed">{suggestion.answer}</span>
							{suggestion.mode && (
								<span className="ml-2 shrink-0 rounded-full bg-vscode-badge-background/70 px-2 py-0.5 text-[10px] text-vscode-badge-foreground">
									{suggestion.mode}
								</span>
							)}
							<ArrowRight className="ml-1 size-3.5 shrink-0 text-vscode-descriptionForeground/60 transition-transform group-hover/reply:translate-x-0.5 group-hover/reply:text-vscode-foreground" />
						</Button>
						{isFirstSuggestion && countdown !== null && !suggestionSelected && !isAnswered && (
							<div className="-mt-1 flex items-center gap-2 rounded-b-xl border border-t-0 border-vscode-focusBorder/40 bg-vscode-input-background/30 px-3 pb-2 pt-2 text-[11px] text-vscode-descriptionForeground">
								<StandardTooltip content={t("chat:followUpSuggest.cancelTimer")}>
									<button
										className="flex items-center justify-center rounded p-0.5 hover:bg-vscode-toolbar-hoverBackground transition-colors cursor-pointer border-none text-vscode-descriptionForeground hover:text-vscode-foreground shrink-0"
										onClick={(e) => {
											e.stopPropagation()
											setSuggestionSelected(true)
											onCancelAutoApproval?.()
										}}
										aria-label={t("chat:followUpSuggest.cancelTimer")}>
										<XCircle className="size-3.5" />
									</button>
								</StandardTooltip>
								<span className="inline-flex items-center gap-1.5">
									<Timer className="size-3 animate-pulse" />
									{t("chat:followUpSuggest.timerPrefix", { seconds: countdown })}
								</span>
							</div>
						)}
						<StandardTooltip content={t("chat:followUpSuggest.copyToInput")}>
							<button
								type="button"
								className="absolute right-1.5 top-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md border border-vscode-panel-border bg-vscode-editor-background text-vscode-descriptionForeground opacity-70 transition-colors hover:text-vscode-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-vscode-focusBorder sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
								aria-label={t("chat:followUpSuggest.copyToInput")}
								onClick={(e) => {
									e.stopPropagation()
									// Cancel the auto-approve timer when edit button is clicked
									setSuggestionSelected(true)
									onCancelAutoApproval?.()
									// Simulate shift-click by directly calling the handler with shiftKey=true.
									onSuggestionClick?.(suggestion, { ...e, shiftKey: true })
								}}>
								<ClipboardCopy className="w-4" />
							</button>
						</StandardTooltip>
					</div>
				)
			})}
		</div>
	)
}
