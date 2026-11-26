import path from "path"
import { fileExistsAtPath } from "../../utils/fs"
import fs from "fs/promises"
import fsSync from "fs"
import ignore, { Ignore } from "ignore"
import * as vscode from "vscode"

export const LOCK_TEXT_SYMBOL = "\u{1F512}"

/**
 * Controls LLM access to files by enforcing ignore patterns.
 * Designed to be instantiated once in Mirror.ts and passed to file manipulation services.
 * Uses the 'ignore' library to support standard .gitignore syntax in .mirrorignore files.
 */
export class MirrorIgnoreController {
	private cwd: string
	private ignoreInstance: Ignore
	private disposables: vscode.Disposable[] = []
	mirrorIgnoreContent: string | undefined

	constructor(cwd: string) {
		this.cwd = cwd
		this.ignoreInstance = ignore()
		this.mirrorIgnoreContent = undefined
		// Set up file watcher for .mirrorignore
		this.setupFileWatcher()
	}

	/**
	 * Initialize the controller by loading custom patterns
	 * Must be called after construction and before using the controller
	 */
	async initialize(): Promise<void> {
		await this.loadMirrorIgnore()
	}

	/**
	 * Set up the file watcher for .mirrorignore changes
	 */
	private setupFileWatcher(): void {
		const mirrorignorePattern = new vscode.RelativePattern(this.cwd, ".mirrorignore")
		const fileWatcher = vscode.workspace.createFileSystemWatcher(mirrorignorePattern)

		// Watch for changes and updates
		this.disposables.push(
			fileWatcher.onDidChange(() => {
				this.loadMirrorIgnore()
			}),
			fileWatcher.onDidCreate(() => {
				this.loadMirrorIgnore()
			}),
			fileWatcher.onDidDelete(() => {
				this.loadMirrorIgnore()
			}),
		)

		// Add fileWatcher itself to disposables
		this.disposables.push(fileWatcher)
	}

	/**
	 * Load custom patterns from .mirrorignore (or .rooignore fallback) if it exists
	 */
	private async loadMirrorIgnore(): Promise<void> {
		try {
			// Reset ignore instance to prevent duplicate patterns
			this.ignoreInstance = ignore()
			const ignorePath = path.join(this.cwd, ".mirrorignore")
			if (await fileExistsAtPath(ignorePath)) {
				const content = await fs.readFile(ignorePath, "utf8")
				this.mirrorIgnoreContent = content
				this.ignoreInstance.add(content)
				this.ignoreInstance.add(".mirrorignore")
			} else {
				this.mirrorIgnoreContent = undefined
			}
		} catch (error) {
			// Should never happen: reading file failed even though it exists
			console.error("Unexpected error loading .mirrorignore:", error)
		}
	}

	/**
	 * Check if a file should be accessible to the LLM
	 * Automatically resolves symlinks
	 * @param filePath - Path to check (relative to cwd)
	 * @returns true if file is accessible, false if ignored
	 */
	validateAccess(filePath: string): boolean {
		// Always allow access if .mirrorignore does not exist
		if (!this.mirrorIgnoreContent) {
			return true
		}
		try {
			const absolutePath = path.resolve(this.cwd, filePath)

			// Follow symlinks to get the real path
			let realPath: string
			try {
				realPath = fsSync.realpathSync(absolutePath)
			} catch {
				// If realpath fails (file doesn't exist, broken symlink, etc.),
				// use the original path
				realPath = absolutePath
			}

			// Convert real path to relative for .mirrorignore checking
			const relativePath = path.relative(this.cwd, realPath).toPosix()

			// Check if the real path is ignored
			return !this.ignoreInstance.ignores(relativePath)
		} catch (error) {
			// Allow access to files outside cwd or on errors (backward compatibility)
			return true
		}
	}

	/**
	 * Check if a terminal command should be allowed to execute based on file access patterns.
	 * Accurately parses options and distinguishes non-file parameters (patterns, scripts, line counts)
	 * so legitimate queries and searches are not falsely blocked.
	 * @param command - Terminal command to validate
	 * @returns path of file that is being accessed if it is being accessed, undefined if command is allowed
	 */
	validateCommand(command: string): string | undefined {
		// Always allow if no .mirrorignore exists
		if (!this.mirrorIgnoreContent) {
			return undefined
		}

		// Support piped or chained shell commands (;, &&, ||, |)
		const subCommands = command.split(/&&|\|\||;|\|/)

		// Commands that read file contents
		const fileReadingCommands = new Set([
			// Unix commands
			"cat",
			"less",
			"more",
			"head",
			"tail",
			"grep",
			"egrep",
			"fgrep",
			"awk",
			"sed",
			// PowerShell commands and aliases
			"get-content",
			"gc",
			"type",
			"select-string",
			"sls",
		])

		for (const subCmd of subCommands) {
			const parts = subCmd.trim().split(/\s+/).filter(Boolean)
			if (parts.length === 0) continue

			const baseCommand = parts[0].toLowerCase()
			if (!fileReadingCommands.has(baseCommand)) {
				continue
			}

			// Identify if the command requires skipping a non-file parameter (pattern or script)
			const isPatternCommand = ["grep", "egrep", "fgrep", "select-string", "sls"].includes(baseCommand)
			const isScriptCommand = ["sed", "awk"].includes(baseCommand)

			// Determine if -e or -f was passed, which explicitly supplies the pattern/script
			let hasExplicitPatternFlag = false
			let skipNextOptionValue = false
			let skippedFirstPositional = false

			// Options that take an argument value that is NOT a file path
			const isHeadOrTail = baseCommand === "head" || baseCommand === "tail"
			const headTailOptionsWithValue = new Set(["-n", "-c", "--lines", "--bytes"])
			const grepOptionsWithValue = new Set(["-m", "-A", "-B", "-C", "--max-count", "--context"])

			for (let i = 1; i < parts.length; i++) {
				const rawArg = parts[i]
				const cleanArg = rawArg.replace(/^['"]|['"]$/g, "")

				if (skipNextOptionValue) {
					skipNextOptionValue = false
					continue
				}

				// Skip flags/options (both Unix and PowerShell style)
				if (rawArg.startsWith("-") || rawArg.startsWith("/")) {
					const lowerArg = rawArg.toLowerCase()
					if (rawArg === "-e" || rawArg === "-f" || lowerArg === "-pattern") {
						hasExplicitPatternFlag = true
						skipNextOptionValue = true
						continue
					}
					if (lowerArg === "-path") {
						hasExplicitPatternFlag = true // Path is explicitly flagged, so positional argument isn't pattern
						continue
					}
					// If the flag expects a separate value, mark to skip the next token
					if (isHeadOrTail && headTailOptionsWithValue.has(rawArg)) {
						skipNextOptionValue = true
					} else if (isPatternCommand && grepOptionsWithValue.has(rawArg)) {
						skipNextOptionValue = true
					}
					continue
				}

				// Ignore PowerShell parameter names (e.g. -Path:...)
				if (rawArg.includes(":")) {
					continue
				}

				// Skip the first non-option argument for grep/sed/awk if it's the pattern or script
				if ((isPatternCommand && !hasExplicitPatternFlag) || isScriptCommand) {
					if (!skippedFirstPositional) {
						skippedFirstPositional = true
						continue
					}
				}

				// Skip numeric values (e.g. arguments to head/tail)
				if (/^\+?\d+$/.test(cleanArg)) {
					continue
				}

				// Only test cleanArg if it corresponds to an existing file/directory or looks like a file path
				const absolutePath = path.resolve(this.cwd, cleanArg)
				let fileExists = false
				try {
					fileExists = fsSync.existsSync(absolutePath)
				} catch {}

				// Check access if file exists on disk, or if it explicitly looks like a path (contains slashes or relative prefixes or has file extension)
				const looksLikePath =
					cleanArg.includes("/") ||
					cleanArg.includes("\\") ||
					cleanArg.startsWith(".") ||
					cleanArg.includes(".")
				if (fileExists || looksLikePath) {
					if (!this.validateAccess(cleanArg)) {
						return cleanArg
					}
				}
			}
		}

		return undefined
	}

	/**
	 * Filter an array of paths, removing those that should be ignored
	 * @param paths - Array of paths to filter (relative to cwd)
	 * @returns Array of allowed paths
	 */
	filterPaths(paths: string[]): string[] {
		try {
			return paths
				.map((p) => ({
					path: p,
					allowed: this.validateAccess(p),
				}))
				.filter((x) => x.allowed)
				.map((x) => x.path)
		} catch (error) {
			console.error("Error filtering paths:", error)
			return [] // Fail closed for security
		}
	}

	/**
	 * Clean up resources when the controller is no longer needed
	 */
	dispose(): void {
		this.disposables.forEach((d) => d.dispose())
		this.disposables = []
	}

	/**
	 * Get formatted instructions about the .mirrorignore file for the LLM
	 * @returns Formatted instructions or undefined if .mirrorignore doesn't exist
	 */
	getInstructions(): string | undefined {
		if (!this.mirrorIgnoreContent) {
			return undefined
		}

		return `# .mirrorignore\n\n(The following is provided by a root-level .mirrorignore file where the user has specified files and directories that should not be accessed. When using list_files, you'll notice a ${LOCK_TEXT_SYMBOL} next to files that are blocked. Attempting to access the file's contents e.g. through read_file will result in an error.)\n\n${this.mirrorIgnoreContent}\n.mirrorignore`
	}
}
