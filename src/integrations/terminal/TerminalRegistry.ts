import * as vscode from "vscode"

import { arePathsEqual } from "../../utils/path"
import { ErrorHandler } from "../../utils/error-handler"

import { MirrorTerminal, MirrorTerminalProvider } from "./types"
import { TerminalProcess } from "./TerminalProcess"
import { Terminal } from "./Terminal"
import { ExecaTerminal } from "./ExecaTerminal"
import { ShellIntegrationManager } from "./ShellIntegrationManager"

// Although vscode.window.terminals provides a list of all open terminals,
// there's no way to know whether they're busy or not (exitStatus does not
// provide useful information for most commands). In order to prevent creating
// too many terminals, we need to keep track of terminals through the life of
// the extension, as well as session specific terminals for the life of a task
// (to get latest unretrieved output).
// Since we have promises keeping track of terminal processes, we get the added
// benefit of keep track of busy terminals even after a task is closed.

export class TerminalRegistry {
	private static terminals: MirrorTerminal[] = []
	private static nextTerminalId = 1
	private static disposables: vscode.Disposable[] = []
	private static isInitialized = false

	/**
	 * Disposes any lingering VS Code terminals created with name 'Mirror VS'.
	 */
	public static cleanupLingeringVsCodeTerminals(): void {
		try {
			if (typeof vscode !== "undefined" && vscode.window?.terminals) {
				for (const term of vscode.window.terminals) {
					if (term.name === "Mirror VS") {
						try {
							term.dispose()
						} catch {
							// Ignore if already disposed
						}
					}
				}
			}
		} catch {
			// Silently handle if vscode window API is unavailable in test environments
		}
	}

	public static initialize() {
		if (this.isInitialized) {
			throw new Error("TerminalRegistry.initialize() should only be called once")
		}

		this.isInitialized = true

		// Clean up any lingering "Mirror VS" VS Code terminals
		this.cleanupLingeringVsCodeTerminals()

		// TODO: This initialization code is VSCode specific, and therefore
		// should probably live elsewhere.

		// Register handler for terminal close events to clean up temporary
		// directories and signal completion if closed while actively running a command.
		const closeDisposable = vscode.window.onDidCloseTerminal((vsceTerminal) => {
			const terminal = this.getTerminalByVSCETerminal(vsceTerminal)

			if (terminal) {
				ShellIntegrationManager.zshCleanupTmpDir(terminal.id)

				if (terminal.busy || terminal.running) {
					terminal.busy = false
					terminal.running = false
					const exitDetails = vsceTerminal.exitStatus
						? TerminalProcess.interpretExitCode(vsceTerminal.exitStatus.code)
						: { exitCode: 0 }
					terminal.shellExecutionComplete(exitDetails)
					if (terminal.process) {
						;(terminal.process as any).isCompleted = true
						terminal.process.emit("completed", terminal.getUnretrievedOutput())
					}
				}
			}
		})

		this.disposables.push(closeDisposable)

		try {
			const startDisposable = vscode.window.onDidStartTerminalShellExecution?.(
				async (e: vscode.TerminalShellExecutionStartEvent) => {
					// Get a handle to the stream as early as possible:
					const stream = e.execution.read()
					const terminal = this.getTerminalByVSCETerminal(e.terminal)

					console.info("[onDidStartTerminalShellExecution]", {
						command: e.execution?.commandLine?.value,
						terminalId: terminal?.id,
					})

					if (terminal) {
						terminal.setActiveStream(stream)
						terminal.busy = true // Mark terminal as busy when shell execution starts
					} else {
						console.error(
							"[onDidStartTerminalShellExecution] Shell execution started, but not from a Mirror VS-registered terminal:",
							e,
						)
					}
				},
			)

			if (startDisposable) {
				this.disposables.push(startDisposable)
			}

			const endDisposable = vscode.window.onDidEndTerminalShellExecution?.(
				async (e: vscode.TerminalShellExecutionEndEvent) => {
					const terminal = this.getTerminalByVSCETerminal(e.terminal)
					const process = terminal?.process
					const exitDetails = TerminalProcess.interpretExitCode(e.exitCode)

					console.info("[onDidEndTerminalShellExecution]", {
						command: e.execution?.commandLine?.value,
						terminalId: terminal?.id,
						...exitDetails,
					})

					if (!terminal) {
						console.error(
							"[onDidEndTerminalShellExecution] Shell execution ended, but not from a Mirror VS-registered terminal:",
							e,
						)

						return
					}

					// — Terminal Error Auto-Fix Detection —
					// When a command fails (non-zero exit code) for a user-initiated command
					// (one that Mirror VS didn't start directly, i.e. terminal.running is false),
					// offer an AI-powered auto-fix suggestion.
					// Ignore normal termination signals like SIGINT (130 / Ctrl+C) and SIGTERM (143).
					const isUserCancelled =
						exitDetails.exitCode === 130 ||
						exitDetails.exitCode === 143 ||
						exitDetails.signal === 2 ||
						exitDetails.signal === 15 ||
						exitDetails.signalName === "SIGINT" ||
						exitDetails.signalName === "SIGTERM"

					if (
						exitDetails.exitCode !== undefined &&
						exitDetails.exitCode !== 0 &&
						!isUserCancelled &&
						!terminal.running
					) {
						const commandLine = e.execution?.commandLine?.value ?? ""
						const output = terminal.getUnretrievedOutput() || ""

						ErrorHandler.report(`Command exited with code ${exitDetails.exitCode}`, {
							source: "terminal",
							severity: "error",
							suggestions: [
								ErrorHandler.suggestion("🔧 Auto-fix with AI", async () => {
									try {
										const { MirrorProvider } = await import("../../core/webview/MirrorProvider")
										const provider = await MirrorProvider.getInstance()
										if (provider) {
											const autoFixPrompt = `The terminal command \`${commandLine}\` failed with exit code ${exitDetails.exitCode}. Here is the output:\n\n\`\`\`\n${output.slice(0, 2000)}\n\`\`\`\n\nPlease analyze the error and suggest a fix.`
											await provider.createTask(autoFixPrompt)
										}
									} catch {
										// Silently handle — the auto-fix is a convenience, not critical
									}
								}),
							],
							context: {
								command: commandLine,
								exitCode: exitDetails.exitCode,
								outputPreview: output.slice(0, 500),
							},
						})
					}

					if (!terminal.running) {
						console.warn(
							"[TerminalRegistry] Shell execution end event received, but process was not marked running for terminal:",
							{ terminalId: terminal?.id, command: process?.command, exitCode: e.exitCode },
						)

						terminal.busy = false
						if (process) {
							terminal.shellExecutionComplete(exitDetails)
							if (!(process as any).isCompleted) {
								;(process as any).isCompleted = true
								process.emit("completed", terminal.getUnretrievedOutput())
							}
						}
						return
					}

					if (!process) {
						console.error(
							"[TerminalRegistry] Shell execution end event received on running terminal, but process is undefined:",
							{ terminalId: terminal.id, exitCode: e.exitCode },
						)

						return
					}

					// Signal completion to any waiting processes.
					terminal.shellExecutionComplete(exitDetails)
					terminal.busy = false // Mark terminal as not busy when shell execution ends
				},
			)

			if (endDisposable) {
				this.disposables.push(endDisposable)
			}
		} catch (error) {
			console.error("[TerminalRegistry] Error setting up shell execution handlers:", error)
		}
	}

	public static createTerminal(cwd: string, provider: MirrorTerminalProvider): MirrorTerminal {
		let newTerminal

		if (provider === "vscode") {
			newTerminal = new Terminal(this.nextTerminalId++, undefined, cwd)
		} else {
			newTerminal = new ExecaTerminal(this.nextTerminalId++, cwd)
		}

		this.terminals.push(newTerminal)

		return newTerminal
	}

	/**
	 * Gets an existing terminal or creates a new one for the given working
	 * directory.
	 *
	 * @param cwd The working directory path
	 * @param taskId Optional task ID to associate with the terminal
	 * @returns A Terminal instance
	 */
	public static async getOrCreateTerminal(
		cwd: string,
		taskId?: string,
		provider: MirrorTerminalProvider = "execa",
	): Promise<MirrorTerminal> {
		const terminals = this.getAllTerminals()
		let terminal: MirrorTerminal | undefined

		// First priority: Find a terminal already assigned to this task with
		// matching directory.
		if (taskId) {
			terminal = terminals.find((t) => {
				if (t.busy || t.taskId !== taskId || t.provider !== provider) {
					return false
				}

				const terminalCwd = t.getCurrentWorkingDirectory()

				if (!terminalCwd) {
					return false
				}

				return arePathsEqual(vscode.Uri.file(cwd).fsPath, terminalCwd)
			})
		}

		// Second priority: Find any available unassigned terminal with matching directory.
		if (!terminal) {
			terminal = terminals.find((t) => {
				if (t.busy || t.provider !== provider || (t.taskId !== undefined && t.taskId !== taskId)) {
					return false
				}

				const terminalCwd = t.getCurrentWorkingDirectory()

				if (!terminalCwd) {
					return false
				}

				return arePathsEqual(vscode.Uri.file(cwd).fsPath, terminalCwd)
			})
		}

		// If no suitable terminal found, create a new one.
		if (!terminal) {
			terminal = this.createTerminal(cwd, provider)
		}

		terminal.taskId = taskId

		return terminal
	}

	/**
	 * Gets unretrieved output from a terminal process.
	 *
	 * @param id The terminal ID
	 * @returns The unretrieved output as a string, or empty string if terminal not found
	 */
	public static getUnretrievedOutput(id: number): string {
		return this.getTerminalById(id)?.getUnretrievedOutput() ?? ""
	}

	/**
	 * Checks if a terminal process is "hot" (recently active).
	 *
	 * @param id The terminal ID
	 * @returns True if the process is hot, false otherwise
	 */
	public static isProcessHot(id: number): boolean {
		return this.getTerminalById(id)?.process?.isHot ?? false
	}

	/**
	 * Gets terminals filtered by busy state and optionally by task id.
	 *
	 * @param busy Whether to get busy or non-busy terminals
	 * @param taskId Optional task ID to filter terminals by
	 * @returns Array of Terminal objects
	 */
	public static getTerminals(busy: boolean, taskId?: string): MirrorTerminal[] {
		return this.getAllTerminals().filter((t) => {
			const isTerminalActive = Boolean(
				t.busy || t.running || (t.process && !(t.process as any).aborted && !(t.process as any).isCompleted),
			)

			if (busy ? !isTerminalActive : isTerminalActive) {
				return false
			}

			// If taskId is provided, also filter by taskId.
			if (taskId !== undefined && t.taskId !== taskId) {
				return false
			}

			return true
		})
	}

	/**
	 * Gets background terminals (taskId undefined) that have unretrieved output
	 * or are still running.
	 *
	 * @param busy Whether to get busy or non-busy terminals
	 * @returns Array of Terminal objects
	 */
	public static getBackgroundTerminals(busy?: boolean): MirrorTerminal[] {
		return this.getAllTerminals().filter((t) => {
			// Only get background terminals (taskId undefined).
			if (t.taskId !== undefined) {
				return false
			}

			// If busy is undefined, return all background terminals.
			if (busy === undefined) {
				return t.getProcessesWithOutput().length > 0 || t.process?.hasUnretrievedOutput()
			}

			// Filter by busy state.
			return t.busy === busy
		})
	}

	public static cleanup() {
		// Clean up all temporary directories.
		ShellIntegrationManager.clear()
		this.disposables.forEach((disposable) => disposable.dispose())
		this.disposables = []
	}

	/**
	 * Releases all terminals associated with a task.
	 *
	 * @param taskId The task ID
	 */
	public static releaseTerminalsForTask(taskId: string): void {
		this.terminals.forEach((terminal) => {
			if (terminal.taskId === taskId) {
				terminal.taskId = undefined
				if (terminal instanceof Terminal) {
					try {
						terminal.terminal.dispose()
					} catch {
						// Ignore if already disposed
					}
				}
			}
		})
	}

	/**
	 * Aborts all running processes in terminals associated with a task.
	 */
	public static abortTerminalsForTask(taskId: string): void {
		this.terminals.forEach((terminal) => {
			if (terminal.taskId === taskId) {
				if (terminal.process) {
					terminal.process.abort()
				}
				if (terminal instanceof Terminal) {
					terminal.terminal.sendText("\x03")
					Promise.resolve(terminal.terminal.processId)
						.then((shellPid) => {
							if (shellPid) {
								import("./processTreeKiller").then(({ killProcessTree }) => {
									killProcessTree(shellPid, { includeRoot: false, signal: "SIGKILL" }).catch(() => {})
								})
							}
						})
						.catch(() => {})
					try {
						terminal.terminal.dispose()
					} catch {
						// Ignore if already disposed
					}
				}
				terminal.busy = false
			}
		})
	}

	/**
	 * Kills a specific terminal by ID — aborts its running process and
	 * removes it from the registry.
	 */
	public static killTerminal(id: number): boolean {
		const terminal = this.terminals.find((t) => t.id === id)
		if (!terminal) {
			return false
		}
		if (terminal.process) {
			terminal.process.abort()
		}
		if (terminal instanceof Terminal) {
			Promise.resolve(terminal.terminal.processId)
				.then((shellPid) => {
					if (shellPid) {
						import("./processTreeKiller").then(({ killProcessTree }) => {
							killProcessTree(shellPid, { includeRoot: true, signal: "SIGKILL" }).catch(() => {})
						})
					}
				})
				.catch(() => {})
			try {
				terminal.terminal.dispose()
			} catch {
				// Ignore if already disposed
			}
		}
		terminal.busy = false
		terminal.taskId = undefined
		this.removeTerminal(id)
		return true
	}

	private static getAllTerminals(): MirrorTerminal[] {
		this.terminals = this.terminals.filter((t) => !t.isClosed())
		return this.terminals
	}

	private static getTerminalById(id: number): MirrorTerminal | undefined {
		const terminal = this.terminals.find((t) => t.id === id)

		if (terminal?.isClosed()) {
			this.removeTerminal(id)
			return undefined
		}

		return terminal
	}

	/**
	 * Gets a terminal by its VSCode terminal instance
	 * @param terminal The VSCode terminal instance
	 * @returns The Terminal object, or undefined if not found
	 */
	private static getTerminalByVSCETerminal(vsceTerminal: vscode.Terminal): MirrorTerminal | undefined {
		const found = this.terminals.find((t) => t instanceof Terminal && t.terminal === vsceTerminal)

		if (found?.isClosed()) {
			this.removeTerminal(found.id)
			return undefined
		}

		return found
	}

	private static removeTerminal(id: number) {
		ShellIntegrationManager.zshCleanupTmpDir(id)
		this.terminals = this.terminals.filter((t) => t.id !== id)
	}

	/**
	 * Focuses / reveals the VS Code integrated terminal for a given terminal ID or the latest busy terminal.
	 */
	public static showTerminal(id?: number): boolean {
		const target =
			id !== undefined
				? this.getTerminalById(id)
				: this.terminals.find((t) => t.busy) || this.terminals[this.terminals.length - 1]

		if (target instanceof Terminal && target.terminal) {
			target.terminal.show()
			return true
		}

		return false
	}

	/**
	 * Sends input text directly to a running terminal (VS Code terminal or Execa background process).
	 */
	public static sendInputToTerminal(id: number | undefined, input: string): boolean {
		const target =
			(id !== undefined ? this.getTerminalById(id) : undefined) ??
			this.terminals.find((t) => t.busy) ??
			this.terminals[this.terminals.length - 1]

		if (!target) {
			return false
		}

		return target.write(input)
	}
}
