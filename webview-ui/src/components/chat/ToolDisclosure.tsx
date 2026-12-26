import React, { memo, useState } from "react"
import { ChevronRight } from "lucide-react"
import { cn } from "@src/lib/utils"

interface ToolDisclosureProps {
	title: React.ReactNode
	children: React.ReactNode
	defaultExpanded?: boolean
	isExpanded?: boolean
	canExpand?: boolean
	isActive?: boolean
	onToggle?: () => void
	onRowClick?: () => void
	status?: React.ReactNode
	className?: string
	contentClassName?: string
}

export const ToolDisclosure = memo(
	({
		title,
		children,
		defaultExpanded = false,
		isExpanded: controlledExpanded,
		canExpand = true,
		isActive = false,
		onToggle,
		onRowClick,
		status,
		className,
		contentClassName,
	}: ToolDisclosureProps) => {
		const [internalExpanded, setInternalExpanded] = useState(defaultExpanded)
		const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded

		const handleToggle = (e?: React.MouseEvent) => {
			e?.stopPropagation()
			if (onToggle) {
				onToggle()
			} else {
				setInternalExpanded((prev) => !prev)
			}
		}

		const handleRowClick = (e: React.MouseEvent) => {
			if (onRowClick) {
				onRowClick()
			} else if (canExpand) {
				handleToggle(e)
			}
		}

		return (
			<div className={cn("my-0.5 select-none min-w-0 max-w-full", className)}>
				<div
					onClick={handleRowClick}
					className={cn(
						"inline-flex items-center gap-1.5 py-0.5 px-1 -mx-1 rounded hover:bg-white/[0.04] text-[12px] cursor-pointer transition-colors group min-w-0 max-w-full overflow-hidden",
						isActive
							? "text-vscode-foreground/90 font-medium animate-pulse"
							: "text-vscode-descriptionForeground/80 hover:text-vscode-foreground",
					)}>
					<span
						className="font-normal flex items-center gap-1.5 min-w-0 truncate"
						title={typeof title === "string" ? title : undefined}>
						{title}
					</span>
					{canExpand && (
						<button
							type="button"
							onClick={handleToggle}
							className="p-0.5 rounded text-vscode-descriptionForeground/60 group-hover:text-vscode-foreground transition-colors shrink-0 flex items-center justify-center cursor-pointer"
							title={isExpanded ? "Collapse" : "Expand preview"}>
							<ChevronRight
								className={cn(
									"size-3 transition-transform duration-150 shrink-0",
									isExpanded && "rotate-90",
								)}
							/>
						</button>
					)}
					{status && <div className="ml-1 text-[11px] shrink-0 font-normal">{status}</div>}
				</div>
				{canExpand && isExpanded && (
					<div
						className={cn(
							"pl-3 mt-1 border-l border-white/[0.08] pt-0.5 pb-1 flex flex-col gap-0.5 min-w-0 max-w-full overflow-hidden",
							contentClassName,
						)}>
						{children}
					</div>
				)}
			</div>
		)
	},
)

ToolDisclosure.displayName = "ToolDisclosure"
