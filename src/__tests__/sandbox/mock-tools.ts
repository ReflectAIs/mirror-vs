/**
 * Sandboxed Mock Tools Executor
 *
 * Creates a temp project directory and executes tool calls against it
 * with real filesystem operations. Captures all invocations for analysis.
 */
import fs from "fs"
import path from "path"
import os from "os"
import { generateFileSkeleton } from "../../integrations/misc/ast-skeleton"
import { formatEditedLinesExcerpt } from "../../core/tools/helpers/editResultExcerpt"
import { buildBoundedLargeFilePreview } from "../../core/tools/helpers/boundedRead"

export interface ToolInvocation {
	name: string
	args: Record<string, unknown>
	result: string
	durationMs: number
	timestamp: number
}

export interface SandboxProject {
	rootDir: string
	files: Record<string, string>
}

/**
 * Creates a sandboxed project directory with the given file structure.
 */
export function createSandboxProject(files: Record<string, string>): SandboxProject {
	const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-sandbox-"))

	// Copy the fixture: tool calls mutate `project.files`, and the scenario's
	// original object must stay pristine for verifyFn comparisons and reruns.
	const workingFiles: Record<string, string> = { ...files }

	for (const [filePath, content] of Object.entries(workingFiles)) {
		const fullPath = path.join(rootDir, filePath)
		fs.mkdirSync(path.dirname(fullPath), { recursive: true })
		fs.writeFileSync(fullPath, content, "utf-8")
	}

	return { rootDir, files: workingFiles }
}

/**
 * Cleans up a sandbox project directory.
 */
export function cleanupSandbox(project: SandboxProject): void {
	try {
		fs.rmSync(project.rootDir, { recursive: true, force: true })
	} catch {
		// Best effort cleanup
	}
}

/**
 * Executes a tool call against the sandbox project directory.
 */
export function executeTool(
	toolName: string,
	args: Record<string, unknown>,
	project: SandboxProject,
): { result: string; invocation: ToolInvocation } {
	const start = performance.now()
	let result: string

	// Sanitize toolName of any XML tag fragments or whitespace artifacts from LLM generation
	const cleanToolName =
		toolName
			.trim()
			.replace(/<[^>]*>/g, "")
			.split(/[^a-zA-Z0-9_]/)[0] || toolName

	try {
		switch (cleanToolName) {
			case "read_file":
				result = handleReadFile(args, project)
				break
			case "write_to_file":
				result = handleWriteToFile(args, project)
				break
			case "apply_diff":
				result = handleApplyDiff(args, project)
				break
			case "search_replace":
			case "edit_file":
				result = handleSearchReplace(args, project)
				break
			case "list_files":
				result = handleListFiles(args, project)
				break
			case "search_files":
				result = handleSearchFiles(args, project)
				break
			case "execute_command":
				result = handleExecuteCommand(args, project)
				break
			case "attempt_completion":
				result = `[TASK_COMPLETED] ${String(args.result || "Task completed.")}`
				break
			case "ask_followup_question":
				result = `User response: "Yes, proceed."`
				break
			case "codebase_search":
				result = handleSearchFiles({ regex: args.query }, project)
				break
			case "web_search":
				result = `Search results for "${args.query}": No results (sandbox).`
				break
			case "get_workspace_file_tree":
				result = Object.keys(project.files).sort().join("\n")
				break
			case "get_workspace_pulse":
				result = `Files: ${Object.keys(project.files).length}\nBranch: main\nDiagnostics: 0 errors, 0 warnings`
				break
			case "get_git_status":
				result = "On branch main\nnothing to commit, working tree clean"
				break
			case "update_todo_list":
				result = "Todo list updated."
				break
			case "record_finding":
				result = "Finding recorded."
				break
			case "switch_mode":
				result = "Mode switched."
				break
			case "sleep":
				result = "Slept."
				break
			default:
				result = `Tool "${cleanToolName}" executed (sandbox stub).`
		}
	} catch (e: any) {
		result = `Error: ${e.message}`
	}

	const durationMs = performance.now() - start
	const invocation: ToolInvocation = { name: cleanToolName, args, result, durationMs, timestamp: Date.now() }

	return { result, invocation }
}

// ────────────────────────────────────────────────────────────
//  Tool Handlers
// ────────────────────────────────────────────────────────────

/**
 * Mirrors the product's `DEFAULT_LINE_LIMIT`: a single read_file call returns at
 * most this many lines, so large files genuinely require several reads.
 */
const SANDBOX_READ_LINE_LIMIT = 2000

function handleReadFile(args: Record<string, unknown>, project: SandboxProject): string {
	const filePath = String(args.path || "")
	const fullPath = path.join(project.rootDir, filePath)

	if (!fs.existsSync(fullPath)) {
		return `Error: File not found: ${filePath}\nAvailable files:\n${Object.keys(project.files).join("\n")}`
	}

	const content = fs.readFileSync(fullPath, "utf-8")

	if (args.mode === "skeleton") {
		return generateFileSkeleton(content, filePath).skeleton
	}

	const lines = content.split("\n")

	// Parity with ReadFileTool.processTextFile(): an unbounded read of a large file returns
	// a bounded preview plus declaration anchors instead of dumping thousands of lines.
	if (
		args.start_line === undefined &&
		args.end_line === undefined &&
		args.offset === undefined &&
		args.limit === undefined
	) {
		const preview = buildBoundedLargeFilePreview(content, { path: filePath })
		if (preview) return preview.content
	}
	// Accept both the sandbox's start_line/end_line and the product's offset/limit.
	const startLine = Number(args.start_line ?? args.offset) || 1
	const explicitLimit = Number(args.limit) || SANDBOX_READ_LINE_LIMIT
	const requestedEnd = Number(args.end_line) || lines.length
	const endLine = Math.min(requestedEnd, startLine - 1 + explicitLimit, lines.length)

	const sliced = lines.slice(startLine - 1, endLine)
	const numbered = sliced.map((line, i) => `${startLine + i} | ${line}`).join("\n")

	let output = numbered
	if (endLine < lines.length) {
		const nextOffset = endLine + 1
		const suggestedEnd = Math.min(nextOffset + SANDBOX_READ_LINE_LIMIT - 1, lines.length)
		output =
			`IMPORTANT: File content truncated.\nShowing lines ${startLine}-${endLine} of ${lines.length}.\n` +
			`To read more: call read_file with path: "${filePath}", start_line: ${nextOffset}, end_line: ${suggestedEnd}.\n` +
			`For a large file you have not read yet, prefer mode: "skeleton" first (function outline with line numbers) and then read only the ranges you need.\n\n` +
			output
	}
	return output
}

function handleWriteToFile(args: Record<string, unknown>, project: SandboxProject): string {
	const filePath = String(args.path || "")
	const content = String(args.content || "")
	const fullPath = path.join(project.rootDir, filePath)
	const previous = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, "utf-8") : undefined

	fs.mkdirSync(path.dirname(fullPath), { recursive: true })
	fs.writeFileSync(fullPath, content, "utf-8")
	project.files[filePath] = content

	const excerpt = formatEditedLinesExcerpt(previous, content, { path: filePath })
	return (
		`File written successfully to ${filePath} (${content.split("\n").length} lines).` +
		(excerpt ? `\n${excerpt}` : "")
	)
}

function handleApplyDiff(args: Record<string, unknown>, project: SandboxProject): string {
	const filePath = String(args.path || "")
	const diff = String(args.diff || "")
	const fullPath = path.join(project.rootDir, filePath)

	if (!fs.existsSync(fullPath)) return `Error: File not found: ${filePath}`

	let content = fs.readFileSync(fullPath, "utf-8")
	const normalizedContent = content.replace(/\r\n/g, "\n")
	const normalizedDiff = diff.replace(/\r\n/g, "\n")

	// Allow flexible whitespace on marker lines
	const searchReplaceRegex = /<<<<<<< SEARCH[^\S\n]*\n([\s\S]*?)\n=======[^\S\n]*\n([\s\S]*?)\n>>>>>>> REPLACE/g
	let match
	let applied = 0
	let updatedContent = normalizedContent

	while ((match = searchReplaceRegex.exec(normalizedDiff)) !== null) {
		const search = match[1]
		const replace = match[2]
		if (updatedContent.includes(search)) {
			// Use a replacer function: String.replace interprets `$$`, `$&`, `$'` in a string
			// replacement, which corrupted template literals like `$${values.length}` in fixtures.
			updatedContent = updatedContent.replace(search, () => replace)
			applied++
		} else {
			// Fallback: trimmed-line matching (handles indentation / leading whitespace variations)
			const searchLines = search.split("\n")
			const contentLines = updatedContent.split("\n")
			const trimmedSearch = searchLines.map((l) => l.trim()).filter((l) => l.length > 0)

			let matchedIndex = -1
			for (let i = 0; i <= contentLines.length - searchLines.length; i++) {
				const candidate = contentLines.slice(i, i + searchLines.length)
				const trimmedCandidate = candidate.map((l) => l.trim()).filter((l) => l.length > 0)
				if (
					trimmedCandidate.length === trimmedSearch.length &&
					trimmedCandidate.every((l, idx) => l === trimmedSearch[idx])
				) {
					matchedIndex = i
					break
				}
			}

			if (matchedIndex !== -1) {
				contentLines.splice(matchedIndex, searchLines.length, replace)
				updatedContent = contentLines.join("\n")
				applied++
			}
		}
	}

	if (applied > 0) {
		fs.writeFileSync(fullPath, updatedContent, "utf-8")
		project.files[filePath] = updatedContent
		// Parity with DiffViewProvider.pushToolWriteResult(): the product tells the model it
		// does not need to re-read the file after an edit, and shows the edited region with
		// its new line numbers so the model can confirm the change without a read.
		const excerpt = formatEditedLinesExcerpt(content, updatedContent, { path: filePath })
		return (
			`Applied ${applied} diff hunk(s) to ${filePath}. You do not need to re-read the file, as you have seen all changes. Proceed with the task using these changes as the new baseline.` +
			(excerpt ? `\n${excerpt}` : "")
		)
	}
	return `Error: Could not apply diff to ${filePath}. Search content not found. Do NOT guess the SEARCH block again — call read_file on ${filePath} to inspect exact lines before retrying apply_diff.`
}

function handleSearchReplace(args: Record<string, unknown>, project: SandboxProject): string {
	const filePath = String(args.path || "")
	const fullPath = path.join(project.rootDir, filePath)

	if (!fs.existsSync(fullPath)) return `Error: File not found: ${filePath}`

	let content = fs.readFileSync(fullPath, "utf-8")
	const original = content
	const operations = (args.operations as any[]) || []

	// Support single search/replace in args directly
	if (operations.length === 0 && args.search !== undefined) {
		operations.push({ search: args.search, replace: args.replace || "" })
	}

	let applied = 0
	for (const op of operations) {
		const search = String(op.search || "")
		const replace = String(op.replace || "")
		if (content.includes(search)) {
			// Replacer function avoids `$`-sequence interpretation in template-literal fixtures.
			content = content.replace(search, () => replace)
			applied++
		}
	}

	if (applied > 0) {
		fs.writeFileSync(fullPath, content, "utf-8")
		project.files[filePath] = content
		const excerpt = formatEditedLinesExcerpt(original, content, { path: filePath })
		return (
			`Applied ${applied} search/replace operation(s) to ${filePath}. You do not need to re-read the file, as you have seen all changes. Proceed with the task using these changes as the new baseline.` +
			(excerpt ? `\n${excerpt}` : "")
		)
	}
	return `Error: No matching content found in ${filePath}.`
}

function handleListFiles(args: Record<string, unknown>, project: SandboxProject): string {
	const dirPath = String(args.path || ".")
	const recursive = args.recursive !== false
	const targetDir = path.join(project.rootDir, dirPath)

	if (!fs.existsSync(targetDir)) return `Error: Directory not found: ${dirPath}`

	const files: string[] = []
	function walk(dir: string, prefix: string) {
		const entries = fs.readdirSync(dir, { withFileTypes: true })
		for (const entry of entries) {
			const relPath = path.join(prefix, entry.name).replace(/\\/g, "/")
			if (entry.isDirectory()) {
				files.push(relPath + "/")
				if (recursive) walk(path.join(dir, entry.name), relPath)
			} else {
				files.push(relPath)
			}
		}
	}

	walk(targetDir, dirPath === "." ? "" : dirPath)
	return files.join("\n") || "(empty directory)"
}

function handleSearchFiles(args: Record<string, unknown>, project: SandboxProject): string {
	const regex = String(args.regex || args.pattern || args.query || "")
	// Respect the requested directory (the product's search_files scopes to `path`).
	// Without this, searching src/modules also returned src/utils, which made the model
	// doubt its own refactor and spend an extra verification turn.
	const scope = String(args.path || "")
		.replace(/^\.\//, "")
		.replace(/\/+$/, "")
	const results: string[] = []

	// Re-read files from disk to catch any edits
	for (const [filePath] of Object.entries(project.files)) {
		if (scope && scope !== "." && !(filePath === scope || filePath.startsWith(scope + "/"))) continue
		const fullPath = path.join(project.rootDir, filePath)
		if (!fs.existsSync(fullPath)) continue
		const content = fs.readFileSync(fullPath, "utf-8")
		const lines = content.split("\n")

		for (let i = 0; i < lines.length; i++) {
			try {
				if (new RegExp(regex, "i").test(lines[i])) {
					results.push(`${filePath}:${i + 1}: ${lines[i].trim()}`)
				}
			} catch {
				if (lines[i].toLowerCase().includes(regex.toLowerCase())) {
					results.push(`${filePath}:${i + 1}: ${lines[i].trim()}`)
				}
			}
		}
	}

	if (results.length === 0) return `No matches found for "${regex}".`
	return results.slice(0, 50).join("\n")
}

function resolveSandboxFile(project: SandboxProject, rawPath: string): string | null {
	const cleaned = rawPath.replace(/^['"]|['"]$/g, "").replace(/^\.\//, "")
	if (!cleaned) return null
	const fullPath = path.join(project.rootDir, cleaned)
	if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) return fullPath
	return null
}

function handleExecuteCommand(args: Record<string, unknown>, project: SandboxProject): string {
	const command = String(args.command || "").trim()

	if (command.includes("npm install") || command.includes("pnpm install")) return "added 0 packages in 0.1s"
	if (command.includes("npm test") || command.includes("pnpm test")) return "All tests passed."
	if (command.includes("npm run build") || command.includes("tsc")) return "Build completed successfully."

	// Emulate running a project script directly (`node test/invoice.test.js`, `node -e "…"`).
	// The sandbox project's test files are plain assert scripts; returning the generic
	// "Simulated output" stub made the model re-run the same check with a different command.
	const nodeRunMatch = command.match(/\bnode\s+([^\s;|&]+)/)
	if (nodeRunMatch) {
		const target = nodeRunMatch[1].replace(/^['"]|['"]$/g, "")
		if (target !== "-e" && target !== "--version" && resolveSandboxFile(project, target)) {
			return "All tests passed."
		}
	}

	// Emulate sed -n 'A,Bp' <file>
	const sedMatch = command.match(/\bsed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+([^\s;|&]+)/)
	if (sedMatch) {
		const start = Math.max(1, parseInt(sedMatch[1], 10))
		const end = Math.max(start, parseInt(sedMatch[2], 10))
		const fullPath = resolveSandboxFile(project, sedMatch[3])
		if (!fullPath) return `Error: File not found: ${sedMatch[3]}`
		const lines = fs.readFileSync(fullPath, "utf-8").split("\n")
		return lines.slice(start - 1, end).join("\n")
	}

	// Emulate head -n N <file>
	const headMatch = command.match(/\bhead\s+(?:-n\s*(\d+)|-(\d+))\s+([^\s;|&]+)/)
	if (headMatch) {
		const n = Math.max(1, parseInt(headMatch[1] || headMatch[2], 10))
		const fullPath = resolveSandboxFile(project, headMatch[3])
		if (!fullPath) return `Error: File not found: ${headMatch[3]}`
		return fs.readFileSync(fullPath, "utf-8").split("\n").slice(0, n).join("\n")
	}

	// Emulate tail -n N <file>
	const tailMatch = command.match(/\btail\s+(?:-n\s*(\d+)|-(\d+))\s+([^\s;|&]+)/)
	if (tailMatch) {
		const n = Math.max(1, parseInt(tailMatch[1] || tailMatch[2], 10))
		const fullPath = resolveSandboxFile(project, tailMatch[3])
		if (!fullPath) return `Error: File not found: ${tailMatch[3]}`
		const lines = fs.readFileSync(fullPath, "utf-8").split("\n")
		return lines.slice(-n).join("\n")
	}

	// Emulate nl -ba <file>
	const nlMatch = command.match(/\bnl\s+(?:-[a-zA-Z]+\s+)*([^\s;|&]+)/)
	if (nlMatch) {
		const fullPath = resolveSandboxFile(project, nlMatch[1])
		if (!fullPath) return `Error: File not found: ${nlMatch[1]}`
		return fs
			.readFileSync(fullPath, "utf-8")
			.split("\n")
			.map((l, i) => `${i + 1}\t${l}`)
			.join("\n")
	}

	// Emulate grep [-rniEC flags] <pattern> <file-or-directory>
	const grepMatch = command.match(
		/\bgrep\s+((?:-[A-Za-z]+(?:\s+\d+)?\s+)*)(?:['"]([^'"]+)['"]|([^\s]+))\s+([^\s;|&]+)/,
	)
	if (grepMatch) {
		const flags = grepMatch[1] || ""
		const pattern = grepMatch[2] ?? grepMatch[3] ?? ""
		const target = grepMatch[4]
		const fullPath = resolveSandboxFile(project, target)

		// Recursive search: `grep -rn pattern dir/` walks the sandbox project.
		if (!fullPath) {
			const relTarget = target
				.replace(/^['"]|['"]$/g, "")
				.replace(/^\.\//, "")
				.replace(/\/+$/, "")
			const dirPath = path.join(project.rootDir, relTarget || ".")
			const isDir = fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()
			const recursive = flags.includes("r") || flags.includes("R")
			if (!isDir || !recursive) return `Error: File not found: ${target}`

			const re = (() => {
				try {
					return new RegExp(pattern, flags.includes("i") ? "i" : "")
				} catch {
					return null
				}
			})()
			const hits: string[] = []
			const walk = (dir: string, prefix: string) => {
				for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
					if (entry.name.startsWith(".git")) continue
					const rel = prefix ? `${prefix}/${entry.name}` : entry.name
					const abs = path.join(dir, entry.name)
					if (entry.isDirectory()) {
						walk(abs, rel)
						continue
					}
					const lines = fs.readFileSync(abs, "utf-8").split("\n")
					for (let i = 0; i < lines.length; i++) {
						const hit = re ? re.test(lines[i]) : lines[i].includes(pattern)
						if (!hit) continue
						hits.push(flags.includes("n") ? `${rel}:${i + 1}: ${lines[i]}` : `${rel}: ${lines[i]}`)
						if (hits.length >= 80) return
					}
				}
			}
			walk(dirPath, relTarget === "." ? "" : relTarget)
			return hits.length > 0 ? hits.join("\n") : ""
		}

		const lines = fs.readFileSync(fullPath, "utf-8").split("\n")
		const showLineNum = flags.includes("n")
		const caseInsensitive = flags.includes("i")
		const ctxMatch = flags.match(/-C\s*(\d+)/)
		const ctx = ctxMatch ? parseInt(ctxMatch[1], 10) : 0
		const re = (() => {
			try {
				return new RegExp(pattern, caseInsensitive ? "i" : "")
			} catch {
				return null
			}
		})()
		const matchedIndices = new Set<number>()
		for (let i = 0; i < lines.length; i++) {
			const hit = re
				? re.test(lines[i])
				: caseInsensitive
					? lines[i].toLowerCase().includes(pattern.toLowerCase())
					: lines[i].includes(pattern)
			if (hit) {
				for (let j = Math.max(0, i - ctx); j <= Math.min(lines.length - 1, i + ctx); j++) {
					matchedIndices.add(j)
				}
			}
		}
		const ordered = [...matchedIndices].sort((a, b) => a - b)
		if (ordered.length === 0) return ""
		return ordered
			.slice(0, 80)
			.map((i) => (showLineNum ? `${i + 1}:${lines[i]}` : lines[i]))
			.join("\n")
	}

	// Emulate wc -l <file>
	const wcMatch = command.match(/\bwc\s+-l\s+([^\s;|&]+)/)
	if (wcMatch) {
		const fullPath = resolveSandboxFile(project, wcMatch[1])
		if (!fullPath) return `Error: File not found: ${wcMatch[1]}`
		return `${fs.readFileSync(fullPath, "utf-8").split("\n").length} ${wcMatch[1]}`
	}

	// Emulate `cat <file>` even inside compound commands (`cat a.js; echo ---; git show ... | head -20`).
	const catMatch = command.match(/\bcat\s+([^\s;|&]+)/)
	if (catMatch) {
		const filePath = catMatch[1]
		const fullPath = resolveSandboxFile(project, filePath)
		if (fullPath) return fs.readFileSync(fullPath, "utf-8")
		return `Error: File not found: ${filePath}`
	}

	// Git commands in the sandbox have no repository history. Say so explicitly instead of a
	// generic "Simulated output" stub, which made the model retry git probes for several turns.
	if (/\bgit\s+/.test(command)) {
		return (
			`git: the sandbox project is not a git repository (no history, no HEAD, no stash). ` +
			`There is nothing to diff or restore — use read_file on the current file instead.`
		)
	}

	return `Command executed: ${command}\n(Simulated output in sandbox mode)`
}
