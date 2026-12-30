import { memo, useState } from "react"
import { VSCodeButton } from "@vscode/webview-ui-toolkit/react"

import { useCopyToClipboard } from "@src/utils/clipboard"
import { StandardTooltip } from "@src/components/ui"
import { cn } from "@src/lib/utils"

import MarkdownBlock from "../common/MarkdownBlock"

export const Markdown = memo(({ markdown, partial }: { markdown?: string; partial?: boolean }) => {
	const [isHovering, setIsHovering] = useState(false)

	// Shorter feedback duration for copy button flash.
	const { copyWithFeedback, showCopyFeedback } = useCopyToClipboard(1200)

	if (!markdown || markdown.length === 0) {
		return null
	}

	return (
		<div
			onMouseEnter={() => setIsHovering(true)}
			onMouseLeave={() => setIsHovering(false)}
			style={{ position: "relative" }}
			className={cn("min-w-0 max-w-full overflow-hidden", partial && "stream-fade-in")}>
			<div style={{ overflowWrap: "anywhere" }} className="min-w-0 max-w-full">
				<MarkdownBlock markdown={markdown} />
			</div>
			{markdown && !partial && isHovering && (
				<div
					style={{
						position: "absolute",
						bottom: "2px",
						right: "4px",
						opacity: 0,
						animation: "fadeIn 0.16s ease-out forwards",
						borderRadius: "6px",
					}}>
					<style>{`@keyframes fadeIn { from { opacity: 0; } to { opacity: 1.0; } }`}</style>
					<StandardTooltip content={showCopyFeedback ? "Copied!" : "Copy as markdown"}>
						<VSCodeButton
							className="copy-button"
							appearance="icon"
							style={{
								height: "24px",
								width: "24px",
								borderRadius: "6px",
								border: "1px solid color-mix(in srgb, var(--vscode-panel-border) 70%, transparent)",
								background: "var(--vscode-editor-background)",
								transition: "background 0.15s ease, border-color 0.15s ease",
							}}
							onClick={async () => {
								await copyWithFeedback(markdown)
							}}>
							<span className={showCopyFeedback ? "codicon codicon-check" : "codicon codicon-copy"} />
						</VSCodeButton>
					</StandardTooltip>
				</div>
			)}
		</div>
	)
})
