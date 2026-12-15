import React from "react"
import { Terminal, Server, OctagonX, LoaderCircle, CircleDot, Command } from "lucide-react"

import { cn } from "@/lib/utils"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { useMirrorPortal } from "@/components/ui/hooks/useMirrorPortal"
import { vscode } from "@/utils/vscode"
import { Popover, PopoverContent, PopoverTrigger, StandardTooltip, Button } from "@/components/ui"

interface TerminalStatusBadgeProps {
	className?: string
}

export const TerminalStatusBadge: React.FC<TerminalStatusBadgeProps> = ({ className }) => {
	const [open, setOpen] = React.useState(false)
	const portalContainer = useMirrorPortal("mirror-portal")
	const { activeTerminalCount, activeTerminals = [], isWaitingForCallback } = useExtensionState()

	const count = activeTerminalCount ?? 0

	return (
		<Popover open={open} onOpenChange={setOpen} data-testid="terminal-status-root">
			<StandardTooltip
				content={
					isWaitingForCallback
						? `Waiting for terminal callback (${count} active terminal${count !== 1 ? "s" : ""})`
						: count > 0
							? `${count} active terminal${count !== 1 ? "s" : ""} running`
							: "No active terminals"
				}>
				<PopoverTrigger
					data-testid="terminal-status-trigger"
					aria-label={isWaitingForCallback ? "Waiting for terminal callback" : `${count} active terminals`}
					className={cn(
						"inline-flex h-7 items-center gap-1.5 relative whitespace-nowrap px-2 text-[11px] font-medium",
						"bg-vscode-input-background/60 border border-vscode-panel-border/60 text-vscode-foreground",
						"rounded-lg shadow-sm",
						"transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-vscode-focusBorder",
						"hover:bg-vscode-toolbar-hoverBackground hover:border-vscode-focusBorder/50 cursor-pointer",
						className,
					)}>
					{isWaitingForCallback ? (
						<LoaderCircle className="size-3.5 shrink-0 text-amber-400 animate-spin" />
					) : count > 0 ? (
						<CircleDot className="size-3.5 shrink-0 text-emerald-400" />
					) : (
						<Terminal className="size-3.5 shrink-0 text-vscode-descriptionForeground" />
					)}
					<span className="truncate">
						{isWaitingForCallback ? "Waiting" : count > 0 ? `${count} running` : "Terminal"}
					</span>
				</PopoverTrigger>
			</StandardTooltip>
			<PopoverContent
				align="start"
				sideOffset={4}
				container={portalContainer}
				className="p-0 overflow-hidden w-[min(380px,calc(100vw-2rem))] border-vscode-panel-border bg-vscode-editor-background shadow-xl"
				onOpenAutoFocus={(e) => e.preventDefault()}>
				<div className="flex flex-col w-full max-h-[70vh]">
					{/* Header */}
					<div className="flex items-center gap-3 p-4 border-b border-vscode-dropdown-border/80 shrink-0 bg-vscode-sideBar-background/60">
						<div
							className={cn(
								"flex size-9 shrink-0 items-center justify-center rounded-xl border",
								isWaitingForCallback
									? "border-amber-400/25 bg-amber-400/10 text-amber-300"
									: count > 0
										? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
										: "border-vscode-panel-border bg-vscode-input-background text-vscode-descriptionForeground",
							)}>
							{isWaitingForCallback ? (
								<LoaderCircle className="size-4 animate-spin" />
							) : (
								<Command className="size-4" />
							)}
						</div>
						<div className="min-w-0 flex-1">
							<div className="flex items-center gap-2">
								<h4 className="m-0 text-sm font-semibold text-vscode-foreground">Terminal activity</h4>
								<span
									className={cn(
										"rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide",
										isWaitingForCallback
											? "bg-amber-400/10 text-amber-300"
											: count > 0
												? "bg-emerald-400/10 text-emerald-300"
												: "bg-vscode-input-background text-vscode-descriptionForeground",
									)}>
									{isWaitingForCallback ? "WAITING" : count > 0 ? `${count} ACTIVE` : "IDLE"}
								</span>
							</div>
							<p className="m-0 mt-1 text-xs leading-relaxed text-vscode-descriptionForeground">
								{isWaitingForCallback
									? "Waiting for a running command to finish and return its output."
									: count > 0
										? `${count} command${count !== 1 ? "s are" : " is"} running in the background.`
										: "Running commands and SSH sessions will appear here."}
							</p>
						</div>
					</div>

					{/* Terminal list */}
					<div className="flex-1 overflow-y-auto">
						{activeTerminals.length > 0 ? (
							<div className="flex flex-col">
								{activeTerminals.map((term) => (
									<TerminalRow key={term.id} terminal={term} onClose={() => setOpen(false)} />
								))}
							</div>
						) : (
							<div className="flex flex-col items-center px-6 py-8 text-center">
								<div
									className={cn(
										"mb-3 flex size-10 items-center justify-center rounded-full",
										isWaitingForCallback
											? "bg-amber-400/10 text-amber-300"
											: "bg-vscode-input-background text-vscode-descriptionForeground",
									)}>
									{isWaitingForCallback ? (
										<LoaderCircle className="size-4 animate-spin" />
									) : (
										<Terminal className="size-4" />
									)}
								</div>
								<div className="text-sm font-medium text-vscode-foreground">
									{isWaitingForCallback ? "Callback is pending" : "Nothing running"}
								</div>
								<p className="mb-0 mt-1 max-w-[260px] text-xs leading-relaxed text-vscode-descriptionForeground">
									{isWaitingForCallback
										? "The command may have exited or its terminal state is syncing. The chat will update when the callback arrives."
										: "Background commands and SSH sessions show up here while they are active."}
								</p>
							</div>
						)}
					</div>
				</div>
			</PopoverContent>
		</Popover>
	)
}

/**
 * A single terminal row in the popover list.
 */
const TerminalRow = React.memo(
	({
		terminal,
		onClose,
	}: {
		terminal: {
			id: number
			command: string
			cwd: string
			taskId?: string
			type?: "terminal" | "ssh"
			host?: string
			port?: number
		}
		onClose?: () => void
	}) => {
		const displayCommand = terminal.command || (terminal.type === "ssh" ? "SSH Session" : "Ready")
		const displayCwd = terminal.cwd || "—"

		const handleKill = (e: React.MouseEvent) => {
			e.stopPropagation()
			vscode.postMessage({
				type: "killTerminal",
				terminalId: terminal.id,
				terminalType: terminal.type || "terminal",
			})
		}

		const handleRowClick = () => {
			if (terminal.command) {
				const allRows = document.querySelectorAll("[data-ts]")
				for (let i = allRows.length - 1; i >= 0; i--) {
					const el = allRows[i] as HTMLElement
					if (el.textContent?.includes(terminal.command)) {
						el.scrollIntoView({ behavior: "smooth", block: "center" })
						el.classList.add("ring-2", "ring-mirror-brand-via/60", "transition-all")
						setTimeout(() => {
							el.classList.remove("ring-2", "ring-mirror-brand-via/60", "transition-all")
						}, 2000)
						break
					}
				}
			}
			onClose?.()
		}

		return (
			<div
				onClick={handleRowClick}
				className="flex flex-col gap-2 border-b border-vscode-dropdown-border/70 px-3 py-3 last:border-b-0 hover:bg-vscode-list-hoverBackground cursor-pointer transition-colors group">
				<div className="flex items-center gap-2 min-w-0">
					{terminal.type === "ssh" ? (
						<Server className="size-3 text-amber-500 shrink-0" />
					) : (
						<Terminal className="size-3 text-green-500 shrink-0" />
					)}
					<span className="text-[10px] font-semibold text-vscode-descriptionForeground uppercase tracking-wider shrink-0">
						{terminal.type === "ssh" ? `SSH` : `#${terminal.id}`}
					</span>
					{terminal.taskId && (
						<span className="text-[10px] text-vscode-descriptionForeground truncate shrink-0 max-w-[120px]">
							task: {terminal.taskId}
						</span>
					)}
					<div className="flex-1" />
					<Button
						variant="ghost"
						size="icon"
						className="size-6 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
						onClick={handleKill}
						title="Terminate process">
						<OctagonX className="size-3.5 text-red-400 hover:text-red-300" />
					</Button>
				</div>
				<div className="rounded-md border border-vscode-panel-border/70 bg-vscode-terminal-background/70 px-2 py-1.5 min-w-0">
					<span
						className="block text-[11px] font-mono leading-relaxed text-vscode-foreground truncate"
						title={displayCommand}>
						{displayCommand}
					</span>
				</div>
				{displayCwd !== "—" && (
					<span
						className="block pl-0.5 text-[10px] text-vscode-descriptionForeground truncate"
						title={displayCwd}>
						{displayCwd}
					</span>
				)}
			</div>
		)
	},
)

TerminalRow.displayName = "TerminalRow"
