import React, { memo, useMemo } from "react"
import ReactMarkdown from "react-markdown"
import styled from "styled-components"
import { visit } from "unist-util-visit"
import rehypeKatex from "rehype-katex"
import remarkMath from "remark-math"
import remarkGfm from "remark-gfm"

import { vscode } from "@src/utils/vscode"

import CodeBlock from "./CodeBlock"
import MermaidBlock from "./MermaidBlock"

interface MarkdownBlockProps {
	markdown?: string
}

interface FileBadgeMeta {
	label: string
	color: string
}

const FILE_BADGE_MAP: Record<string, FileBadgeMeta> = {
	ts: { label: "TS", color: "#3b82f6" },
	tsx: { label: "TS", color: "#38bdf8" },
	mts: { label: "TS", color: "#3b82f6" },
	cts: { label: "TS", color: "#3b82f6" },
	js: { label: "JS", color: "#eab308" },
	jsx: { label: "JS", color: "#facc15" },
	mjs: { label: "JS", color: "#eab308" },
	cjs: { label: "JS", color: "#eab308" },
	json: { label: "{}", color: "#f59e0b" },
	css: { label: "CSS", color: "#a855f7" },
	scss: { label: "CSS", color: "#c084fc" },
	html: { label: "HTML", color: "#f97316" },
	md: { label: "MD", color: "#94a3b8" },
	py: { label: "PY", color: "#60a5fa" },
	rs: { label: "RS", color: "#fb923c" },
	go: { label: "GO", color: "#22d3ee" },
	sh: { label: "SH", color: "#4ade80" },
	yml: { label: "YML", color: "#f472b6" },
	yaml: { label: "YML", color: "#f472b6" },
}

function getFileBadge(href?: string): FileBadgeMeta | null {
	if (!href) return null
	const isLocalPath = href.startsWith("file://") || href.startsWith("/") || !href.includes("://")
	if (!isLocalPath) return null
	const cleaned = href
		.replace(/^file:\/\//, "")
		.replace(/#.*$/, "")
		.replace(/:\d+(?:-\d+)?$/, "")
	const lastDot = cleaned.lastIndexOf(".")
	if (lastDot === -1) return null
	const ext = cleaned.slice(lastDot + 1).toLowerCase()
	return FILE_BADGE_MAP[ext] ?? null
}

const StyledMarkdown = styled.div`
	* {
		font-weight: 400;
	}

	strong {
		font-weight: 600;
		color: var(--vscode-foreground);
	}

	em {
		font-style: italic;
	}

	code:not(pre > code) {
		font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 0.86em;
		color: var(--vscode-textPreformat-foreground, var(--vscode-editor-foreground)) !important;
		background-color: color-mix(
			in srgb,
			var(--vscode-textPreformat-background, var(--vscode-editor-foreground)) 75%,
			transparent
		) !important;
		border: 1px solid color-mix(in srgb, var(--vscode-editor-foreground) 9%, transparent);
		border-radius: 5px;
		padding: 0.1em 0.38em;
		white-space: pre-wrap;
		word-break: break-word;
		overflow-wrap: anywhere;
		vertical-align: baseline;
	}

	/* Target only Dark High Contrast theme using the data attribute VS Code adds to the body */
	body[data-vscode-theme-kind="vscode-high-contrast"] & code:not(pre > code) {
		color: var(
			--vscode-editorInlayHint-foreground,
			var(--vscode-symbolIcon-stringForeground, var(--vscode-charts-orange, #e9a700))
		);
		border-color: currentColor;
	}

	/* KaTeX styling */
	.katex {
		font-size: 1.08em;
		color: var(--vscode-editor-foreground);
		font-family: KaTeX_Main, "Times New Roman", serif;
		line-height: 1.25;
		white-space: normal;
		text-indent: 0;
	}

	.katex-display {
		display: block;
		margin: 1em 0;
		text-align: center;
		padding: 0.6em;
		overflow-x: auto;
		overflow-y: hidden;
		background-color: var(--vscode-textCodeBlock-background);
		border-radius: 6px;
		border: 1px solid color-mix(in srgb, var(--vscode-panel-border) 55%, transparent);
	}

	.katex-error {
		color: var(--vscode-errorForeground);
	}

	font-family:
		var(--vscode-font-family),
		system-ui,
		-apple-system,
		BlinkMacSystemFont,
		"Segoe UI",
		Roboto,
		Oxygen,
		Ubuntu,
		Cantarell,
		"Open Sans",
		"Helvetica Neue",
		sans-serif;

	font-size: var(--vscode-font-size, 13px);
	color: color-mix(in srgb, var(--vscode-foreground) 94%, transparent);
	line-height: 1.6;

	p,
	li,
	ol,
	ul {
		line-height: 1.6;
	}

	li {
		margin: 0.32em 0;
	}

	li::marker {
		color: var(--vscode-descriptionForeground);
	}

	li > p {
		margin: 0.2em 0;
	}

	li > ul,
	li > ol {
		margin: 0.25em 0 0.15em;
	}

	ol,
	ul {
		padding-left: 1.65em;
		margin: 0.45em 0;
	}

	ol {
		list-style-type: decimal;
	}

	ul {
		list-style-type: disc;
	}

	ol ol {
		list-style-type: lower-alpha;
	}

	ol ol ol {
		list-style-type: lower-roman;
	}

	> :first-child,
	p:first-child,
	h1:first-child,
	h2:first-child,
	h3:first-child,
	ul:first-child,
	ol:first-child {
		margin-top: 0;
	}

	> :last-child,
	p:last-child,
	ul:last-child,
	ol:last-child {
		margin-bottom: 0;
	}

	p {
		white-space: pre-wrap;
		margin: 0.6em 0;
	}

	blockquote {
		margin: 0.75em 0;
		padding: 0.4em 0.85em;
		border-left: 3px solid color-mix(in srgb, var(--vscode-focusBorder) 70%, var(--vscode-panel-border));
		background-color: color-mix(in srgb, var(--vscode-editor-foreground) 4%, transparent);
		border-radius: 0 6px 6px 0;
		color: var(--vscode-descriptionForeground);
	}

	blockquote > p {
		margin: 0.25em 0;
	}

	hr {
		border: none;
		border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent);
		margin: 1.15em 0;
	}

	/* Prevent layout shifts during streaming */
	pre {
		min-height: 3em;
		transition: height 0.2s ease-out;
	}

	/* Code block container styling */
	div:has(> pre) {
		position: relative;
		contain: layout style;
		padding: 0.5em 1em;
	}

	a {
		color: var(--vscode-textLink-foreground);
		text-decoration: none;
		text-decoration-color: color-mix(in srgb, var(--vscode-textLink-foreground) 55%, transparent);
		border-radius: 4px;
		transition:
			background-color 120ms ease,
			color 120ms ease;
		&:hover {
			color: var(--vscode-textLink-activeForeground);
			text-decoration: underline;
		}
	}

	a.file-link-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.28em;
		padding: 0.04em 0.3em 0.04em 0.22em;
		margin: 0 0.06em;
		color: var(--vscode-foreground);
		font-weight: 500;
		background-color: color-mix(in srgb, var(--vscode-editor-foreground) 6%, transparent);
		border-radius: 5px;
		text-decoration: none;
		vertical-align: baseline;
		&:hover {
			color: var(--vscode-textLink-activeForeground);
			background-color: color-mix(in srgb, var(--vscode-editor-foreground) 12%, transparent);
			text-decoration: none;
		}
	}

	.file-link-badge {
		font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 0.68em;
		font-weight: 700;
		line-height: 1;
		letter-spacing: 0.02em;
		user-select: none;
	}

	h1 {
		font-size: 1.32em;
		font-weight: 600;
		letter-spacing: -0.015em;
		line-height: 1.35;
		margin: 1.25em 0 0.5em;
		padding-bottom: 0.25em;
		border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 50%, transparent);
	}

	h2 {
		font-size: 1.14em;
		font-weight: 600;
		letter-spacing: -0.01em;
		line-height: 1.38;
		margin: 1.15em 0 0.42em;
	}

	h3 {
		font-size: 1.02em;
		font-weight: 600;
		line-height: 1.4;
		margin: 0.95em 0 0.32em;
	}

	/* Table styles for remark-gfm */
	table {
		border-collapse: collapse;
		margin: 0;
		width: auto;
		min-width: 50%;
		max-width: 100%;
		font-size: 0.93em;
	}

	/* Table wrapper for horizontal scrolling */
	.table-wrapper {
		overflow-x: auto;
		margin: 0.85em 0;
		border: 1px solid color-mix(in srgb, var(--vscode-panel-border) 65%, transparent);
		border-radius: 6px;
	}

	th,
	td {
		border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 45%, transparent);
		border-right: 1px solid color-mix(in srgb, var(--vscode-panel-border) 35%, transparent);
		padding: 7px 12px;
		text-align: left;
		word-wrap: break-word;
		overflow-wrap: break-word;
	}

	th:last-child,
	td:last-child {
		border-right: none;
	}

	tr:last-child td {
		border-bottom: none;
	}

	th {
		background-color: color-mix(in srgb, var(--vscode-editor-foreground) 5%, transparent);
		font-weight: 600;
		color: var(--vscode-foreground);
	}

	tr:nth-child(even) td {
		background-color: color-mix(in srgb, var(--vscode-editor-foreground) 2.5%, transparent);
	}

	tr:hover td {
		background-color: var(--vscode-list-hoverBackground);
	}
`

const MarkdownBlock = memo(({ markdown }: MarkdownBlockProps) => {
	const components = useMemo(
		() => ({
			table: ({ children, ...props }: any) => {
				return (
					<div className="table-wrapper">
						<table {...props}>{children}</table>
					</div>
				)
			},
			a: ({ href, children, ...props }: any) => {
				const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
					// Only process file:// protocol or local file paths
					const isLocalPath = href?.startsWith("file://") || href?.startsWith("/") || !href?.includes("://")

					if (!isLocalPath) {
						return
					}

					e.preventDefault()

					// Handle absolute vs project-relative paths
					let filePath = href.replace("file://", "")

					// Extract line number if present
					const match = filePath.match(/(.*):(\d+)(-\d+)?$/)
					let values = undefined
					if (match) {
						filePath = match[1]
						values = { line: parseInt(match[2]) }
					}

					// Add ./ prefix if needed
					if (!filePath.startsWith("/") && !filePath.startsWith("./")) {
						filePath = "./" + filePath
					}

					vscode.postMessage({
						type: "openFile",
						text: filePath,
						values,
					})
				}

				const fileBadge = getFileBadge(href)
				return (
					<a
						{...props}
						href={href}
						onClick={handleClick}
						className={fileBadge ? "file-link-chip" : props.className}>
						{fileBadge && (
							<span className="file-link-badge" style={{ color: fileBadge.color }} aria-hidden="true">
								{fileBadge.label}
							</span>
						)}
						{children}
					</a>
				)
			},
			pre: ({ children, ..._props }: any) => {
				// The structure from react-markdown v9 is: pre > code > text
				const codeEl = children as React.ReactElement

				if (!codeEl || !codeEl.props) {
					return <pre>{children}</pre>
				}

				const { className = "", children: codeChildren } = codeEl.props

				// Get the actual code text
				let codeString = ""
				if (typeof codeChildren === "string") {
					codeString = codeChildren
				} else if (Array.isArray(codeChildren)) {
					codeString = codeChildren.filter((child) => typeof child === "string").join("")
				}

				// Handle mermaid diagrams
				if (className.includes("language-mermaid")) {
					return (
						<div style={{ margin: "1em 0" }}>
							<MermaidBlock code={codeString} />
						</div>
					)
				}

				// Extract language from className
				const match = /language-(\w+)/.exec(className)
				const language = match ? match[1] : "text"

				// Wrap CodeBlock in a div to ensure proper separation
				return (
					<div style={{ margin: "1em 0" }}>
						<CodeBlock source={codeString} language={language} />
					</div>
				)
			},
			code: ({ children, className, ...props }: any) => {
				// This handles inline code
				return (
					<code className={className} {...props}>
						{children}
					</code>
				)
			},
		}),
		[],
	)

	return (
		<StyledMarkdown>
			<ReactMarkdown
				remarkPlugins={[
					remarkGfm,
					remarkMath,
					() => {
						return (tree: any) => {
							visit(tree, "code", (node: any) => {
								if (!node.lang) {
									node.lang = "text"
								} else if (node.lang.includes(".")) {
									node.lang = node.lang.split(".").slice(-1)[0]
								}
							})
						}
					},
				]}
				rehypePlugins={[rehypeKatex as any]}
				components={components}>
				{markdown || ""}
			</ReactMarkdown>
		</StyledMarkdown>
	)
})

export default MarkdownBlock
