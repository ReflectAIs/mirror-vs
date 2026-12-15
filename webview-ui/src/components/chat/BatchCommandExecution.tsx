import React, { memo, useCallback, useMemo, useState } from "react"
import {
	ChevronDown,
	OctagonX,
	Check,
	Copy,
	Loader2,
	Maximize2,
	Minimize2,
	Terminal as TerminalIcon,
} from "lucide-react"
import { useEvent } from "react-use"

import { type ExtensionMessage, type CommandExecutionStatus, commandExecutionStatusSchema } from "@mirror-vs/types"
import { safeJsonParse } from "@shared/core"
import { cn } from "@src/lib/utils"
import { vscode } from "@src/utils/vscode"
import { ExtensionStateContext } from "@src/context/ExtensionStateContext"

import { ToolDisclosure } from "./ToolDisclosure"
import { TerminalOutput } from "./TerminalOutput"
import {
	detectInteractivePrompt,
	getCachedCommandState,
	getOutputStats,
	parseCommandAndOutput,
	updateCachedCommandState,
} from "./CommandExecution"

export interface BatchCommandData {
	executionId: string
	command: string
	output: string
	text?: string
	isAnswered?: boolean
	ts: number
	key?: string
}

interface BatchCommandItemRowProps {
	item: BatchCommandData
	isLast?: boolean
}

const BatchCommandItemRow = memo(({ item, isLast }: BatchCommandItemRowProps) => {
	const { command: initialCommand, output: initialOutput } = useMemo(
		() => parseCommandAndOutput(item.text),
		[item.text],
	)

	const command = initialCommand || item.command
	const executionId = item.executionId

	const cached = getCachedCommandState(executionId)

	const [isExpanded, setIsExpanded] = useState(() => cached?.isExpanded ?? false)
	const [streamingOutput, setStreamingOutput] = useState(() => cached?.output ?? "")
	const [status, setStatus] = useState<CommandExecutionStatus | null>(() => cached?.status ?? null)
	const [interactiveInput, setInteractiveInput] = useState("")
	const [copiedCommand, setCopiedCommand] = useState(false)
	const [copiedOutput, setCopiedOutput] = useState(false)
	const [isTallOutput, setIsTallOutput] = useState(false)

	const output = streamingOutput || initialOutput || item.output || ""
	const outputStats = useMemo(() => getOutputStats(output), [output])

	const handleSendInput = useCallback(
		(customVal?: string) => {
			const textToSend = customVal !== undefined ? customVal : interactiveInput
			if (!textToSend && customVal === undefined) return
			vscode.postMessage({
				type: "sendTerminalInput",
				terminalInput: textToSend,
			})
			setInteractiveInput("")
		},
		[interactiveInput],
	)

	const onMessage = useCallback(
		(event: MessageEvent) => {
			const message: ExtensionMessage = event.data
			if (message.type === "commandExecutionStatus") {
				const result = commandExecutionStatusSchema.safeParse(safeJsonParse(message.text, {}))
				if (result.success) {
					const data = result.data
					if (data.executionId !== executionId) {
						return
					}
					switch (data.status) {
						case "started":
							updateCachedCommandState(executionId, { status: data })
							setStatus(data)
							break
						case "output":
							updateCachedCommandState(executionId, { output: data.output })
							setStreamingOutput(data.output)
							break
						case "fallback":
							break
						default:
							updateCachedCommandState(executionId, { status: data })
							setStatus(data)
							break
					}
				}
			}
		},
		[executionId],
	)

	useEvent("message", onMessage)

	const extensionState = React.useContext(ExtensionStateContext)
	const isWaitingForCallback = extensionState?.isWaitingForCallback ?? false
	const waitingForCallbackCommand = extensionState?.waitingForCallbackCommand
	const activeTerminals = extensionState?.activeTerminals ?? []

	const isRunning = status?.status === "started"
	const isSuccess = (status?.status === "exited" && status.exitCode === 0) || (!status && item.isAnswered)
	const isFailed = status?.status === "exited" && status.exitCode !== 0
	const hasInteractivePrompt = isRunning && detectInteractivePrompt(output)

	const isWaiting = useMemo(() => {
		if (status?.status === "exited") return false
		const hasBackgroundText =
			output.includes("Command is running in background") ||
			output.includes("waiting for callback") ||
			output.includes("has moved to the background")

		if (isWaitingForCallback) {
			if (!waitingForCallbackCommand) return true
			const waitCmd = waitingForCallbackCommand.trim()
			const currentCmd = command.trim()
			if (waitCmd === currentCmd || currentCmd.includes(waitCmd) || waitCmd.includes(currentCmd)) {
				return true
			}
		}

		if (hasBackgroundText) return true

		if (
			activeTerminals.some((t) => {
				const termCmd = t.command?.trim()
				return termCmd && (termCmd === command.trim() || command.trim().includes(termCmd))
			})
		) {
			return true
		}

		return false
	}, [status?.status, output, isWaitingForCallback, waitingForCallbackCommand, command, activeTerminals])

	const hasOutput = output.trim().length > 0

	return (
		<div className="flex flex-col min-w-0 max-w-full">
			<div
				onClick={() => {
					const next = !isExpanded
					updateCachedCommandState(executionId, { isExpanded: next })
					setIsExpanded(next)
				}}
				className="flex items-center justify-between gap-2 py-1 px-1.5 rounded hover:bg-vscode-list-hoverBackground/30 select-none group transition-colors text-xs min-w-0 max-w-full cursor-pointer">
				<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
					<span
						className={cn(
							"text-[11px] shrink-0 font-normal",
							isFailed ? "text-red-400/90" : "text-vscode-descriptionForeground/70",
						)}>
						{isWaiting ? "Waiting" : isRunning ? "Running" : isFailed ? "Failed" : "Ran"}
					</span>
					<code
						className="font-mono text-[11.5px] text-vscode-foreground font-medium no-code-bg bg-transparent px-0 py-0 flex-1 min-w-0 truncate"
						title={command}>
						{command}
					</code>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{!isRunning && !isWaiting && outputStats.lines > 0 && (
						<span className="text-[10px] text-vscode-descriptionForeground/60 shrink-0 hidden sm:inline">
							{outputStats.lines} {outputStats.lines === 1 ? "line" : "lines"}
						</span>
					)}
					{outputStats.isTruncated && (
						<span
							className="text-[9.5px] px-1 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 shrink-0"
							title="Full log saved on disk">
							Trimmed
						</span>
					)}
					{(isRunning || isWaiting) && (
						<span className="size-1.5 rounded-full bg-vscode-focusBorder animate-pulse shrink-0" />
					)}
					{isSuccess && <span className="text-emerald-400 text-[10px] font-medium shrink-0">✓</span>}
					{isFailed && (
						<span className="text-red-400 text-[10px] font-medium shrink-0">✗ ({status?.exitCode})</span>
					)}
					{(isRunning || isWaiting) && (
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation()
								vscode.postMessage({ type: "terminalOperation", terminalOperation: "abort" })
							}}
							className="text-red-400 hover:text-red-300 p-0.5 rounded hover:bg-vscode-toolbar-hoverBackground cursor-pointer"
							title="Abort command">
							<OctagonX className="size-3" />
						</button>
					)}
					<ChevronDown
						className={cn(
							"size-3 text-vscode-descriptionForeground/70 transition-transform duration-150 shrink-0",
							isExpanded ? "rotate-0" : "-rotate-90",
						)}
					/>
				</div>
			</div>

			{isExpanded && (
				<div className="ml-5 my-1 pl-2 border-l border-vscode-panel-border/30 min-w-0 max-w-full">
					<div
						className={cn(
							"rounded bg-vscode-terminal-background border border-vscode-panel-border/30 p-2 font-mono text-[11px] overflow-auto min-w-0 max-w-full",
							isTallOutput ? "max-h-[460px]" : "max-h-[220px]",
						)}>
						<div className="text-[10px] text-vscode-descriptionForeground/60 pb-1 mb-1 border-b border-white/5 font-mono flex items-start justify-between gap-1 select-none">
							<div className="flex items-start gap-1 min-w-0 flex-1 max-h-[56px] overflow-y-auto pr-1">
								<span className="text-vscode-descriptionForeground/40 shrink-0 select-none">~ $</span>
								<span className="text-vscode-foreground/90 font-medium whitespace-pre-wrap break-all select-text font-mono leading-relaxed text-[10.5px]">
									{command}
								</span>
							</div>
							<div className="flex items-center gap-1 shrink-0">
								{hasOutput && (
									<button
										type="button"
										onClick={(e) => {
											e.stopPropagation()
											setIsTallOutput((prev) => !prev)
										}}
										className="text-vscode-descriptionForeground/60 hover:text-vscode-foreground p-0.5 rounded hover:bg-white/10 shrink-0 transition-colors cursor-pointer"
										title={isTallOutput ? "Compact output height" : "Expand output height"}>
										{isTallOutput ? (
											<Minimize2 className="size-2.5" />
										) : (
											<Maximize2 className="size-2.5" />
										)}
									</button>
								)}
								<button
									type="button"
									onClick={(e) => {
										e.stopPropagation()
										navigator.clipboard.writeText(command)
										setCopiedCommand(true)
										setTimeout(() => setCopiedCommand(false), 2000)
									}}
									className="text-vscode-descriptionForeground/60 hover:text-vscode-foreground p-0.5 rounded hover:bg-white/10 shrink-0 transition-colors cursor-pointer"
									title="Copy command">
									{copiedCommand ? (
										<Check className="size-2.5 text-emerald-400" />
									) : (
										<Copy className="size-2.5" />
									)}
								</button>
							</div>
						</div>
						<div
							className={cn(
								"relative overflow-y-auto",
								isTallOutput ? "max-h-[400px]" : "max-h-[160px]",
							)}>
							{hasOutput && (
								<button
									type="button"
									onClick={(e) => {
										e.stopPropagation()
										navigator.clipboard.writeText(output)
										setCopiedOutput(true)
										setTimeout(() => setCopiedOutput(false), 2000)
									}}
									className="sticky top-0 float-right z-10 ml-2 mb-1 px-1.5 py-0.5 rounded bg-zinc-900/90 hover:bg-zinc-800 border border-white/10 text-[9.5px] text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer flex items-center gap-1"
									title="Copy output">
									{copiedOutput ? (
										<>
											<Check className="size-2.5 text-emerald-400" />
											<span className="text-emerald-400">Copied</span>
										</>
									) : (
										<span>Copy output</span>
									)}
								</button>
							)}
							{hasOutput ? (
								<TerminalOutput content={output} />
							) : (
								<div className="text-vscode-descriptionForeground italic text-[11px] py-0.5">
									{isWaiting
										? "Executing in background..."
										: isRunning
											? "Running command..."
											: isSuccess
												? "Command completed with no output (exit code 0)"
												: isFailed
													? `Command exited with code ${status?.exitCode}`
													: "(No output produced)"}
								</div>
							)}
						</div>
					</div>
				</div>
			)}

			{hasInteractivePrompt && (
				<div className="ml-5 my-1 pl-2 border-l border-vscode-panel-border/30 flex items-center gap-1.5 min-w-0">
					<span className="size-1.5 rounded-full bg-vscode-focusBorder animate-pulse shrink-0" />
					<button
						type="button"
						onClick={() => handleSendInput("y")}
						className="h-5 px-1.5 rounded text-[10px] font-mono bg-vscode-button-secondaryBackground hover:bg-vscode-button-secondaryHoverBackground text-vscode-button-secondaryForeground cursor-pointer">
						y
					</button>
					<button
						type="button"
						onClick={() => handleSendInput("n")}
						className="h-5 px-1.5 rounded text-[10px] font-mono bg-vscode-button-secondaryBackground hover:bg-vscode-button-secondaryHoverBackground text-vscode-button-secondaryForeground cursor-pointer">
						n
					</button>
					<input
						type="text"
						value={interactiveInput}
						onChange={(e) => setInteractiveInput(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") handleSendInput()
						}}
						placeholder="Terminal response..."
						className="h-5 px-1.5 text-[10px] rounded bg-vscode-input-background text-vscode-input-foreground border border-vscode-input-border outline-none flex-1 min-w-0"
					/>
					<button
						type="button"
						onClick={() => handleSendInput()}
						className="h-5 px-2 text-[10px] rounded bg-vscode-button-background text-vscode-button-foreground cursor-pointer">
						Send
					</button>
				</div>
			)}
		</div>
	)
})

BatchCommandItemRow.displayName = "BatchCommandItemRow"

interface BatchCommandExecutionProps {
	batchCommands: BatchCommandData[]
	isLast?: boolean
}

export const BatchCommandExecution = memo(({ batchCommands, isLast }: BatchCommandExecutionProps) => {
	const extensionState = React.useContext(ExtensionStateContext)
	const isWaitingForCallback = extensionState?.isWaitingForCallback ?? false
	const waitingForCallbackCommand = extensionState?.waitingForCallbackCommand
	const activeTerminals = extensionState?.activeTerminals ?? []

	const count = batchCommands.length
	const allAnswered = batchCommands.every((c) => c.isAnswered)
	const hasActiveTerminalCommand = Boolean(
		isLast &&
			((isWaitingForCallback &&
				(!waitingForCallbackCommand ||
					batchCommands.some((c) => c.command.includes(waitingForCallbackCommand)))) ||
				activeTerminals.some((t) => t.command && batchCommands.some((c) => c.command.includes(t.command)))),
	)
	const isRunning = (isLast && !allAnswered) || hasActiveTerminalCommand

	return (
		<ToolDisclosure
			title={
				isRunning
					? `Running ${count} terminal commands`
					: `Ran ${count} terminal ${count === 1 ? "command" : "commands"}`
			}
			defaultExpanded={isRunning}
			status={
				isRunning ? (
					<span className="size-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
				) : allAnswered ? (
					<span className="text-emerald-400">✓ Done</span>
				) : null
			}>
			<div className="flex flex-col gap-0.5 min-w-0 max-w-full">
				{batchCommands.map((item, idx) => (
					<BatchCommandItemRow
						key={item.key || `${item.executionId}-${idx}`}
						item={item}
						isLast={isLast && idx === count - 1}
					/>
				))}
			</div>
		</ToolDisclosure>
	)
})

BatchCommandExecution.displayName = "BatchCommandExecution"
