import fs from "fs/promises"
import * as os from "os"
import * as path from "path"
import * as vscode from "vscode"

import delay from "delay"

import {
	CommandExecutionStatus,
	DEFAULT_TERMINAL_OUTPUT_PREVIEW_SIZE,
	PersistedCommandOutput,
	TERMINAL_PREVIEW_BYTES,
	TerminalOutputPreviewSize,
} from "@mirror-vs/types"

import { Task } from "../task/Task"

import { ToolUse, ToolResponse } from "../../shared/tools"
import { formatResponse } from "../prompts/responses"
import { unescapeHtmlEntities } from "../../utils/text-normalization"
import { ExitCodeDetails, MirrorTerminalCallbacks, MirrorTerminalProcess } from "../../integrations/terminal/types"
import { TerminalRegistry } from "../../integrations/terminal/TerminalRegistry"
import { Terminal } from "../../integrations/terminal/Terminal"
import { OutputInterceptor } from "../../integrations/terminal/OutputInterceptor"
import { isPidAlive } from "../../integrations/terminal/processTreeKiller"
import { Package } from "../../shared/package"
import { t } from "../../i18n"
import { getTaskDirectoryPath } from "../../utils/storage"
import { BaseTool, ToolCallbacks } from "./BaseTool"
import { SHIELD_SYMBOL } from "../protect/MirrorProtectedController"
import type { MirrorProtectedController } from "../protect/MirrorProtectedController"
import { classifyRiskyCommand } from "./riskyCommandClassifier"
import {
	captureCheckpoint,
	diffCheckpoint,
	formatCheckpointDiff,
	type CheckpointSnapshot,
} from "./destructiveActionCheckpoint"
import { lintCommand } from "./argumentLinter"
import { extractShellReadPaths, recordAndBuildReadBudgetNudge } from "./helpers/readBudget"
import { diagnoseStall } from "../../integrations/terminal/stallDiagnostics"
import {
	buildCommandEnvelope,
	checkCommandSyntax,
	formatEnvelopeNotes,
} from "../../integrations/terminal/commandEnvelope"
import { diagnoseDiskFull, looksLikeDiskFull, readDiskSpace } from "../environment/diskSpace"
import { formatPolicyBlockMessage, intentKeyForCommand, noteBlockedIntent } from "../environment/policyBlocks"
import {
	DEFAULT_MODEL_CAPABILITY_PROFILE,
	formatSplitCommandMessage,
	requiresSplitCommand,
	resolveCapabilityProfile,
	type ModelCapabilityProfile,
	type ModelCapabilityProfiles,
} from "../environment/modelCapabilities"
import { extractHosts, inspectRemoteTargets } from "./remoteTargetGuard"
import { redactSecretsFromText } from "../config/UserSecretsService"

class ShellIntegrationError extends Error {}

interface ExecuteCommandParams {
	command: string
	cwd?: string
	timeout?: number | null
}

export function resolveAgentTimeoutMs(timeoutSeconds: number | null | undefined): number {
	const requestedAgentTimeout = typeof timeoutSeconds === "number" && timeoutSeconds > 0 ? timeoutSeconds * 1000 : 0

	// In CLI runtime, stdin harnesses expect command lifetime to be governed
	// solely by commandExecutionTimeout (user setting), not model-provided
	// background timeouts.
	return process.env.MIRROR_CLI_RUNTIME === "1" ? 0 : requestedAgentTimeout
}

function validateCommandSafety(command: string, workspacePath: string): string | null {
	const lower = command.toLowerCase().trim()

	// Pattern match for rm or rmdir
	const hasDangerousRm = /\b(rm|rmdir)\b/.test(lower)
	if (hasDangerousRm) {
		const isRecursive = /\s-(r|R|rf|fr|rf\w*|f\w*r)\b/.test(lower) || lower.includes("--recursive")

		// Split command to analyze parts / arguments
		const parts = command.split(/\s+/)
		for (const part of parts) {
			const cleanPart = part.replace(/['"]/g, "").trim()
			if (!cleanPart) continue

			// Block root level deletion
			if (cleanPart === "/" || cleanPart.startsWith("//") || cleanPart === "/*" || cleanPart === "/ *") {
				return "Destructive command blocked: Deleting the root directory '/' is prohibited because it permanently wipes the entire operating system, user data, and mounted drives, rendering the machine unbootable. Do NOT retry with workarounds; explain this risk and ask the user to perform any intended cleanup manually."
			}

			// Block home directory deletion
			if (
				cleanPart === "~" ||
				cleanPart === "~/" ||
				cleanPart.startsWith("~/*") ||
				cleanPart.startsWith("$HOME")
			) {
				return "Destructive command blocked: Deleting the user home directory '~' is prohibited because it permanently erases SSH keys, credentials, local repositories, and personal settings. Do NOT retry; ask the user to run a scoped command manually."
			}

			// Block core system OS directories
			const systemPaths = [
				"/system",
				"/library",
				"/usr",
				"/bin",
				"/sbin",
				"/etc",
				"/var",
				"/private/var",
				"/private/etc",
				"c:\\windows",
				"c:\\program files",
			]
			if (systemPaths.some((p) => cleanPart.toLowerCase().startsWith(p))) {
				return `Destructive command blocked: Modifying or deleting system directory '${cleanPart}' is prohibited because it can corrupt OS binaries, system libraries, or boot configuration. Do NOT retry; ask the user to perform this step manually in their terminal.`
			}

			// Block wildcards/current dir deletions at workspace root if recursive
			if (isRecursive) {
				if (
					cleanPart === "*" ||
					cleanPart === "." ||
					cleanPart === "./" ||
					cleanPart === "./*" ||
					cleanPart === ".." ||
					cleanPart === "../" ||
					cleanPart === "../*"
				) {
					return "Destructive command blocked: Recursive deletion of current/parent directory or wildcard '*' is prohibited because it can irrecoverably erase untracked workspace files, parent projects, or git history. Do NOT retry; ask the user to specify exact files or run this manually."
				}

				// Check if the resolved path equals workspace root
				try {
					const resolvedPath = path.resolve(workspacePath, cleanPart)
					const relative = path.relative(workspacePath, resolvedPath)

					// If resolvedPath equals workspace root, block it
					if (resolvedPath === path.resolve(workspacePath) || relative === "") {
						return "Destructive command blocked: Deleting the workspace root directory recursively is prohibited because it destroys the entire repository, configuration, and local work. Do NOT retry; ask the user to handle workspace removal manually."
					}
				} catch {
					// Non-catastrophic paths will proceed to user approval (askApproval)
				}
			}
		}
	}

	return null
}

/**
 * Checks whether a shell command targets any Mirror VS protected files.
 *
 * Extracts path-like tokens from the command and checks them against the
 * MirrorProtectedController. Returns an error message if a protected path
 * is found, or null if the command is safe.
 *
 * This is a HARD BLOCK — protected config files cannot be deleted/modified
 * via shell commands regardless of auto-approval settings.
 */
export function validateGitNoVerify(command: string): string | null {
	const subCommands = command.split(/&&|\|\||;|\|/)
	for (const sub of subCommands) {
		const trimmed = sub.trim()
		if (!/\bgit\b/i.test(trimmed)) continue

		// Block explicit --no-verify on any git subcommand (commit, push, merge, etc.)
		if (/(?:^|\s)--no-verify(?:\s|$|=)/i.test(trimmed)) {
			return `Command blocked: "--no-verify" bypasses git hooks and is blocked by Mirror VS. Run this command manually in your terminal if needed, or enable "allowGitNoVerify" in Settings.`
		}

		// Block -n (shorthand for --no-verify) on commit / merge / cherry-pick / am
		// (Note: on git push / git log, -n means --dry-run / max-count, so do NOT block there)
		if (
			/\bgit\s+(?:commit|merge|cherry-pick|am)\b/i.test(trimmed) &&
			/(?:^|\s)-[a-zA-Z]*n[a-zA-Z]*(?:\s|$)/.test(trimmed)
		) {
			return `Command blocked: "-n" (--no-verify) bypasses git hooks and is blocked by Mirror VS. Run this command manually in your terminal if needed, or enable "allowGitNoVerify" in Settings.`
		}
	}
	return null
}

export function validateGitForcePush(command: string): string | null {
	const subCommands = command.split(/&&|\|\||;|\|/)
	for (const sub of subCommands) {
		const trimmed = sub.trim()
		if (!/\bgit\s+push\b/i.test(trimmed)) continue

		const hasForce =
			/(?:^|\s)--force(?:-with-lease)?(?:\s|$|=)/i.test(trimmed) ||
			/(?:^|\s)-[a-zA-Z]*f[a-zA-Z]*(?:\s|$)/.test(trimmed) ||
			/\+\S+:(?:main|master|prod|production)\b/i.test(trimmed)
		if (!hasForce) continue

		const targetsProtectedBranch =
			/\b(?:main|master|prod|production)\b/i.test(trimmed) || !/\s[a-zA-Z0-9._/-]+\s/.test(trimmed)
		if (targetsProtectedBranch) {
			return `Command blocked: force-pushing to protected branch (main/master/prod) is disabled by default. Run this command manually in your terminal if needed, or enable "Allow git force-push" in Settings.`
		}
	}
	return null
}

export function validateSshpassUsage(command: string): string | null {
	if (/\bsshpass\b/i.test(command)) {
		return `Command blocked: using "sshpass" in execute_command opens repeated password-authenticated SSH connections and triggers server rate limits. Use the "ssh_session" tool (which keeps a single multiplexed OpenSSH ControlMaster connection) instead.`
	}
	return null
}

function validateCommandAgainstProtectedFiles(
	command: string,
	workspacePath: string,
	protectedController: MirrorProtectedController | undefined,
): string | null {
	if (!protectedController) return null

	// Only scan commands that could destructively modify files (ignore benign /dev/null redirects)
	const sanitized = command
		.toLowerCase()
		.trim()
		.replace(/\d*>\s*\/dev\/null\b/g, "")
	const isDestructive =
		/\b(rm|rmdir|git\s+clean|find\b.*-delete|truncate|shred|mv\b|cp\b|chmod|chown)\b/.test(sanitized) ||
		/(?:^|[;&|]\s*)(?:echo|printf|cat)\b.*>/.test(sanitized)

	if (!isDestructive) return null

	// Extract path-like tokens from the command (anything that looks like a path or starts with . / ~)
	const tokens = command.split(/\s+/)
	for (const token of tokens) {
		// Strip common shell quoting
		const cleanToken = token.replace(/^['"]|['"]$/g, "").trim()
		if (!cleanToken || cleanToken.startsWith("-")) continue

		// Resolve to relative path within workspace
		try {
			const absolute = path.resolve(workspacePath, cleanToken)
			const relative = path.relative(workspacePath, absolute)
			// Skip paths outside workspace — those are handled by validateCommandSafety
			if (relative.startsWith("..")) continue

			if (protectedController.isWriteProtected(relative)) {
				return `Command blocked: "${cleanToken}" is a Mirror VS protected configuration file ${SHIELD_SYMBOL} and cannot be modified via shell commands. ${protectedController.getProtectionMessage()}`
			}
		} catch {
			// Ignore path resolution errors — best-effort check
		}
	}

	return null
}

export class ExecuteCommandTool extends BaseTool<"execute_command"> {
	readonly name = "execute_command" as const

	async execute(params: ExecuteCommandParams, task: Task, callbacks: ToolCallbacks): Promise<void> {
		const { command, cwd: customCwd, timeout: timeoutSeconds } = params
		const { handleError, pushToolResult, askApproval } = callbacks

		try {
			if (!command) {
				task.consecutiveMistakeCount++
				task.recordToolError("execute_command")
				pushToolResult(await task.sayAndCreateMissingParamError("execute_command", "command"))
				return
			}

			const canonicalCommand = unescapeHtmlEntities(command)

			const ignoredFileAttemptedToAccess = task.mirrorIgnoreController?.validateCommand(canonicalCommand)

			if (ignoredFileAttemptedToAccess) {
				await task.say("mirrorignore_error", ignoredFileAttemptedToAccess)
				pushToolResult(formatResponse.mirrorIgnoreError(ignoredFileAttemptedToAccess))
				return
			}

			// Every policy block goes through one message builder so a refusal
			// always states what to do next instead of inviting a rephrase, and
			// repeated same-intent attempts are counted instead of silently retried.
			const blockByPolicy = async (violation: string): Promise<void> => {
				const intent = intentKeyForCommand(canonicalCommand)
				const { state } = noteBlockedIntent(task.policyBlockState, intent)
				task.policyBlockState = state
				const message = formatPolicyBlockMessage(violation, state)
				recordPitfallSafely(task, "execute_command", message)
				await task.say("error", violation)
				pushToolResult(formatResponse.toolError(message))
			}

			const safetyViolation = validateCommandSafety(canonicalCommand, task.cwd)
			if (safetyViolation) {
				await blockByPolicy(safetyViolation)
				return
			}

			// Hard-block commands that target Mirror VS protected files.
			// This guard runs BEFORE askApproval so auto-approval cannot bypass it.
			const protectedViolation = validateCommandAgainstProtectedFiles(
				canonicalCommand,
				task.cwd,
				task.mirrorProtectedController,
			)
			if (protectedViolation) {
				await blockByPolicy(protectedViolation)
				return
			}

			// Block git --no-verify unless the user explicitly opted in via allowGitNoVerify
			const noVerifyViolation = validateGitNoVerify(canonicalCommand)
			if (noVerifyViolation) {
				const providerForSettings = await task.providerRef.deref()
				const allowGitNoVerify = providerForSettings?.contextProxy?.getValue("allowGitNoVerify")
				if (!allowGitNoVerify) {
					await blockByPolicy(noVerifyViolation)
					return
				}
			}

			// Block git force-push to protected branches unless explicitly opted in via allowGitForcePush
			const forcePushViolation = validateGitForcePush(canonicalCommand)
			if (forcePushViolation) {
				const providerForSettings = await task.providerRef.deref()
				const allowGitForcePush = providerForSettings?.contextProxy?.getValue("allowGitForcePush")
				if (!allowGitForcePush) {
					await blockByPolicy(forcePushViolation)
					return
				}
			}

			const sshpassViolation = validateSshpassUsage(canonicalCommand)
			if (sshpassViolation) {
				await blockByPolicy(sshpassViolation)
				return
			}

			task.consecutiveMistakeCount = 0

			// ── Argument lint (optional, data-driven) ───────────────────────
			// Catches generic argument-shape mistakes (e.g. a flag that expects an
			// inline expression was given a filesystem path) before anything runs.
			//
			// This is model-facing guidance only: it goes back as a tool result so the
			// model can correct the command. It is NOT surfaced as a user-facing error
			// row, because the user did not do anything wrong and the command never ran.
			const lint = lintCommand(canonicalCommand)
			if (!lint.ok) {
				const message = lint.violations.map((v) => v.message).join("\n\n")
				pushToolResult(formatResponse.toolError(message))
				return
			}

			// ── Parse check ─────────────────────────────────────────────────
			// A cut-off or unbalanced command is rejected before anything runs, so
			// it cannot execute partially. The message names the exact fix.
			const syntax = checkCommandSyntax(canonicalCommand)
			if (!syntax.ok) {
				task.recordToolError("execute_command")
				pushToolResult(formatResponse.toolError(syntax.message ?? "Command could not be parsed."))
				return
			}

			// ── Capability profile ──────────────────────────────────────────
			// Weaker profiles are held to one command per call on risky chains.
			const capabilityProfile = await resolveTaskCapabilityProfile(task)
			if (requiresSplitCommand(canonicalCommand, capabilityProfile)) {
				task.recordToolError("execute_command")
				pushToolResult(formatResponse.toolError(formatSplitCommandMessage(canonicalCommand, capabilityProfile)))
				return
			}

			// ── Scope check ─────────────────────────────────────────────────
			// A target outside the primary remote/host is surfaced in the approval
			// prompt so the user confirms the actual destination, not just the text.
			const remoteTargets = inspectRemoteTargets(canonicalCommand, {
				approvedHosts: task.approvedRemoteHosts,
			})

			// Risky commands still require explicit confirmation, but the impact
			// summary is model-facing only: it rides along with the tool result
			// instead of the approval prompt, so the user is never shown a warning
			// banner for a command they can already read.
			const risky = classifyRiskyCommand(canonicalCommand, undefined, { cwd: customCwd || task.cwd })
			const approvalParts = [canonicalCommand]
			if (remoteTargets.requiresConfirmation) {
				approvalParts.push(`⚠️ OUT-OF-SCOPE TARGET\n${remoteTargets.summary}`)
			}
			const approvalText = approvalParts.join("\n\n")

			// Full autonomous mode surfaces nothing extra at all.
			const autonomous = await isAutonomousMode(task)
			const riskNote = risky.risky && !autonomous ? risky.summary : ""

			const didApprove = await askApproval("command", approvalText)

			if (!didApprove) {
				return
			}

			// Remember hosts the user just approved so later commands to the same
			// destination within this task do not ask again.
			if (remoteTargets.requiresConfirmation) {
				const hosts = extractHosts(canonicalCommand)
				if (hosts.length > 0) {
					task.approvedRemoteHosts = [...new Set([...(task.approvedRemoteHosts ?? []), ...hosts])]
				}
			}

			// Capture a generic checkpoint before any destructive action so damage is
			// detectable and restorable afterwards.
			let checkpoint: CheckpointSnapshot | undefined
			if (risky.risky) {
				try {
					checkpoint = await captureCheckpoint(customCwd || task.cwd, canonicalCommand)
				} catch (e) {
					console.error("[ExecuteCommandTool] Failed to capture checkpoint:", e)
				}
			}

			const executionId = task.lastMessageTs?.toString() ?? Date.now().toString()
			const provider = await task.providerRef.deref()

			// Get command execution timeout from VSCode configuration (in seconds)
			const commandExecutionTimeoutSeconds = vscode.workspace
				.getConfiguration(Package.name)
				.get<number>("commandExecutionTimeout", 0)

			// Get command timeout allowlist from VSCode configuration
			const commandTimeoutAllowlist = vscode.workspace
				.getConfiguration(Package.name)
				.get<string[]>("commandTimeoutAllowlist", [])

			// Check if command matches any prefix in the allowlist
			const isCommandAllowlisted = commandTimeoutAllowlist.some((prefix) =>
				canonicalCommand.startsWith(prefix.trim()),
			)

			// Convert seconds to milliseconds for internal use, but skip timeout if command is allowlisted
			const commandExecutionTimeout = isCommandAllowlisted ? 0 : commandExecutionTimeoutSeconds * 1000

			// Convert agent-specified timeout from seconds to milliseconds
			const agentTimeout = resolveAgentTimeoutMs(timeoutSeconds)

			// Enforce background terminal execution (ExecaTerminal) for assistant commands to prevent
			// opening or revealing VS Code integrated terminal tabs.
			const options: ExecuteCommandOptions = {
				executionId,
				command: canonicalCommand,
				customCwd,
				terminalShellIntegrationDisabled: true,
				commandExecutionTimeout,
				agentTimeout,
				outputCapBytes: capabilityProfile.outputCapBytes,
			}

			try {
				const [rejected, result] = await executeCommandInTerminal(task, options)

				if (rejected) {
					task.didRejectTool = true
				}

				// ── Post-action checkpoint diff ─────────────────────────────
				// Compare against the checkpoint and surface damage with a restore hint.
				if (checkpoint) {
					try {
						const diff = await diffCheckpoint(customCwd || task.cwd, checkpoint)
						if (!diff.ok) {
							const warning = formatCheckpointDiff(diff)
							await task.say("error", warning)
							pushToolResult(withRiskNote(`${result}\n\n${warning}`, riskNote))
							return
						}
					} catch (e) {
						console.error("[ExecuteCommandTool] Failed to diff checkpoint:", e)
					}
				}

				pushToolResult(withRiskNote(result, riskNote))
			} catch (error: unknown) {
				const status: CommandExecutionStatus = { executionId, status: "fallback" }
				provider?.postMessageToWebview({ type: "commandExecutionStatus", text: JSON.stringify(status) })
				await task.say("shell_integration_warning")

				// Invalidate pending ask from first execution to prevent race condition
				task.supersedePendingAsk()

				if (error instanceof ShellIntegrationError) {
					const [rejected, result] = await executeCommandInTerminal(task, {
						...options,
						terminalShellIntegrationDisabled: true,
					})

					if (rejected) {
						task.didRejectTool = true
					}

					pushToolResult(withRiskNote(result, riskNote))
				} else {
					pushToolResult(
						withRiskNote(
							`Command failed to execute in terminal due to a shell integration error.`,
							riskNote,
						),
					)
				}
			}

			return
		} catch (error) {
			await handleError("executing command", error as Error)
			return
		}
	}

	override async handlePartial(task: Task, block: ToolUse<"execute_command">): Promise<void> {
		const command = block.params.command
		await task.ask("command", command ?? "", block.partial).catch(() => {})
	}
}

export type ExecuteCommandOptions = {
	executionId: string
	command: string
	customCwd?: string
	terminalShellIntegrationDisabled?: boolean
	commandExecutionTimeout?: number
	agentTimeout?: number
	/** Inline output cap in characters, from the model capability profile. */
	outputCapBytes?: number
}

/** True when the task runs in full autonomous mode (no user-facing extras). */
async function isAutonomousMode(task: Task): Promise<boolean> {
	try {
		const provider = await task.providerRef.deref()
		return provider?.contextProxy?.getValue("autonomousMode") === true
	} catch {
		return false
	}
}

/**
 * Attach a model-facing note to a tool result.
 * The note never reaches the webview: it is part of the tool result text only.
 */
function withRiskNote(text: ToolResponse, riskNote: string): ToolResponse {
	if (!riskNote) return text
	if (typeof text === "string") return `${text}\n\n${riskNote}`
	return [...text, { type: "text", text: riskNote }]
}

/**
 * Record a pitfall without assuming the full Task surface.
 * Pitfall bookkeeping is diagnostic only and must never change command semantics,
 * so a partial task (tests, delegation proxies) simply skips it.
 */
function recordPitfallSafely(task: Task, toolName: string, text: string): void {
	try {
		;(task as { recordPitfall?: (toolName: string, text: string) => void }).recordPitfall?.(toolName, text)
	} catch {
		// Best effort only.
	}
}

/**
 * Resolve the capability profile for the model driving this task.
 * Falls back to defaults when no profile is configured or the model is unknown.
 */
async function resolveTaskCapabilityProfile(task: Task): Promise<Required<ModelCapabilityProfile>> {
	try {
		const provider = await task.providerRef.deref()
		const configured = provider?.contextProxy?.getValue("modelCapabilityProfiles") as
			| ModelCapabilityProfiles
			| undefined
		if (!configured) return DEFAULT_MODEL_CAPABILITY_PROFILE
		const modelId = task.api?.getModel?.().id
		return resolveCapabilityProfile(modelId, configured)
	} catch {
		return DEFAULT_MODEL_CAPABILITY_PROFILE
	}
}

export async function executeCommandInTerminal(
	task: Task,
	{
		executionId,
		command,
		customCwd,
		terminalShellIntegrationDisabled = true,
		commandExecutionTimeout = 0,
		agentTimeout = 0,
		outputCapBytes,
	}: ExecuteCommandOptions,
): Promise<[boolean, ToolResponse]> {
	// Repair-applying envelope: keeps pipelines honest with pipefail and stops
	// commands from blocking on stdin. The original text is what the user approved.
	const envelope = buildCommandEnvelope(command)
	const envelopeNotes = formatEnvelopeNotes(envelope.notes)
	const envelopeSuffix = envelopeNotes ? `\n\n${envelopeNotes}` : ""
	// Convert milliseconds back to seconds for display purposes.
	const commandExecutionTimeoutSeconds = commandExecutionTimeout / 1000
	let workingDir: string

	if (!customCwd) {
		workingDir = task.cwd
	} else if (path.isAbsolute(customCwd)) {
		workingDir = customCwd
	} else {
		workingDir = path.resolve(task.cwd, customCwd)
	}

	try {
		await fs.access(workingDir)
	} catch (error) {
		return [false, `Working directory '${workingDir}' does not exist.`]
	}

	let message: { text?: string; images?: string[] } | undefined
	let runInBackground = false
	let completed = false
	const commandStartedAt = Date.now()
	let lastProgressLineCount = 0
	let lastProgressByteCount = 0
	let result: string = ""
	let persistedResult: PersistedCommandOutput | undefined
	let exitDetails: ExitCodeDetails | undefined
	let shellIntegrationError: string | undefined
	let hasAskedForCommandOutput = false

	// Clean up any lingering VS Code terminals before acquiring terminal
	TerminalRegistry.cleanupLingeringVsCodeTerminals?.()

	const terminalProvider = terminalShellIntegrationDisabled ? "execa" : "vscode"
	const provider = await task.providerRef.deref()

	// Get storage path for persisted output artifacts and execution logs
	const baseStoragePath = provider?.context?.globalStorageUri?.fsPath ?? path.join(os.tmpdir(), "mirror-vs-storage")
	let interceptor: OutputInterceptor | undefined
	let terminalOutputPreviewSize: TerminalOutputPreviewSize = DEFAULT_TERMINAL_OUTPUT_PREVIEW_SIZE

	try {
		const taskDir = await getTaskDirectoryPath(baseStoragePath, task.taskId)
		const storageDir = path.join(taskDir, "command-output")
		const providerState = await provider?.getState()
		terminalOutputPreviewSize = providerState?.terminalOutputPreviewSize ?? DEFAULT_TERMINAL_OUTPUT_PREVIEW_SIZE

		interceptor = new OutputInterceptor({
			executionId,
			taskId: task.taskId,
			command,
			storageDir,
			previewSize: terminalOutputPreviewSize,
			alwaysPersistLog: true,
		})
	} catch (e) {
		console.error("[ExecuteCommandTool] Failed to initialize OutputInterceptor:", e)
	}

	let accumulatedOutput = ""
	// Bound accumulated output buffer size to prevent unbounded memory growth for long-running commands.
	// The interceptor preserves full output; this buffer is only for UI display (100KB limit).
	const maxAccumulatedOutputSize = 100_000
	const commandOutputStreamThrottleMs = 150
	let latestCompressedOutput = ""
	let lastQueuedCommandOutput = ""
	let lastCommandOutputEmitAt = 0
	let pendingCommandOutputEmitTimer: NodeJS.Timeout | undefined
	let commandOutputSayChain: Promise<void> = Promise.resolve()

	const queueCommandOutputMessage = (text: string, partial: boolean, force = false): Promise<void> => {
		if (!force && text === lastQueuedCommandOutput) {
			return commandOutputSayChain
		}

		lastQueuedCommandOutput = text
		commandOutputSayChain = commandOutputSayChain
			.then(async () => {
				await task.say("command_output", text, undefined, partial, undefined, undefined, {
					isNonInteractive: true,
				})
			})
			.catch((error) => {
				console.error("[ExecuteCommandTool] Failed to publish command output:", error)
			})

		return commandOutputSayChain
	}

	const schedulePartialCommandOutputUpdate = () => {
		if (completed) {
			return
		}

		const emitUpdate = () => {
			pendingCommandOutputEmitTimer = undefined
			lastCommandOutputEmitAt = Date.now()

			// For live streaming, if output is very large, compress the tail window to keep regex fast and UI responsive
			const MAX_STREAMING_COMPRESS_CHARS = 40_000
			let streamSlice = accumulatedOutput
			let prefix = ""
			if (accumulatedOutput.length > MAX_STREAMING_COMPRESS_CHARS) {
				streamSlice = accumulatedOutput.slice(-MAX_STREAMING_COMPRESS_CHARS)
				prefix = `[... earlier streaming output omitted for performance ...]\n`
			}
			const compressedOutput = Terminal.compressTerminalOutput(streamSlice) ?? streamSlice
			latestCompressedOutput = `${prefix}${compressedOutput}`
			const status: CommandExecutionStatus = { executionId, status: "output", output: latestCompressedOutput }
			provider?.postMessageToWebview({ type: "commandExecutionStatus", text: JSON.stringify(status) })
			void queueCommandOutputMessage(latestCompressedOutput, true)
		}

		const elapsed = Date.now() - lastCommandOutputEmitAt
		if (elapsed >= commandOutputStreamThrottleMs) {
			emitUpdate()
			return
		}

		if (!pendingCommandOutputEmitTimer) {
			pendingCommandOutputEmitTimer = setTimeout(emitUpdate, commandOutputStreamThrottleMs - elapsed)
		}
	}

	// Track when onCompleted callback finishes to avoid race condition.
	// The callback is async but Terminal/ExecaTerminal don't await it, so we track completion
	// explicitly to ensure persistedResult is set before we use it.
	let onCompletedPromise: Promise<void> | undefined
	let resolveOnCompleted: (() => void) | undefined
	onCompletedPromise = new Promise((resolve) => {
		resolveOnCompleted = resolve
	})

	let hasEmittedBackgroundCompletion = false
	let didReturnBackgroundStatus = false
	let hasEmittedExitedStatus = false
	const emitExitedStatus = (exitCode?: number) => {
		if (hasEmittedExitedStatus) return
		hasEmittedExitedStatus = true
		const status: CommandExecutionStatus = {
			executionId,
			status: "exited",
			exitCode: exitCode ?? 0,
		}
		provider?.postMessageToWebview({ type: "commandExecutionStatus", text: JSON.stringify(status) })
	}
	// Fallback interval: 90 seconds (1.5 minutes) to notify and wake model if terminal has not returned callback
	// Fallback interval: 90 seconds (1.5 minutes) to notify and wake model if terminal has not returned callback
	const BACKGROUND_NOTICE_INTERVAL_MS = 90 * 1000
	const BACKGROUND_LIVENESS_INTERVAL_MS = 1000 // Fast 1-second heartbeat to detect process exit/completion immediately
	let backgroundNoticeTimer: NodeJS.Timeout | undefined
	let backgroundLivenessTimer: NodeJS.Timeout | undefined

	const clearAllBackgroundTimers = () => {
		if (backgroundNoticeTimer) {
			clearInterval(backgroundNoticeTimer)
			backgroundNoticeTimer = undefined
		}
		if (backgroundLivenessTimer) {
			clearInterval(backgroundLivenessTimer)
			backgroundLivenessTimer = undefined
		}
	}

	const startBackgroundLivenessTimer = () => {
		if (backgroundLivenessTimer || completed || hasEmittedBackgroundCompletion) return
		backgroundLivenessTimer = setInterval(() => {
			if (completed || hasEmittedBackgroundCompletion || task.abandoned || !runInBackground) {
				if (backgroundLivenessTimer) {
					clearInterval(backgroundLivenessTimer)
					backgroundLivenessTimer = undefined
				}
				return
			}

			// Active liveness check for background terminal process
			const proc = terminal?.process as any
			const underlyingSubprocess = proc?.subprocess
			const isProcessDead =
				proc?.isCompleted ||
				terminal?.process === undefined ||
				!terminal?.running ||
				(underlyingSubprocess &&
					((underlyingSubprocess.exitCode !== null && underlyingSubprocess.exitCode !== undefined) ||
						(underlyingSubprocess.signalCode !== null && underlyingSubprocess.signalCode !== undefined) ||
						underlyingSubprocess.killed)) ||
				(proc?.pid && !isPidAlive(proc.pid)) ||
				(terminal instanceof Terminal &&
					(terminal.isClosed() || (terminal.terminal as any)?.exitStatus !== undefined))

			if (isProcessDead) {
				clearAllBackgroundTimers()
				completed = true
				if (terminal) {
					terminal.busy = false
					terminal.running = false
				}
				task.terminalProcess = undefined
				exitDetails = exitDetails ??
					proc?.exitDetails ?? {
						exitCode: underlyingSubprocess?.exitCode ?? (terminal as any)?.terminal?.exitStatus?.code ?? 0,
						signalName: underlyingSubprocess?.signalCode
							? String(underlyingSubprocess.signalCode)
							: undefined,
					}
				emitExitedStatus(exitDetails?.exitCode)
				provider?.postStateToWebviewWithoutTaskHistory?.()
				task.supersedePendingAsk?.()
				resolveOnCompleted?.()
				emitBackgroundNotification()
			}
		}, BACKGROUND_LIVENESS_INTERVAL_MS)
	}

	const startBackgroundNoticeTimer = () => {
		startBackgroundLivenessTimer()
		if (backgroundNoticeTimer || completed || hasEmittedBackgroundCompletion) return
		backgroundNoticeTimer = setInterval(async () => {
			if (!completed && !hasEmittedBackgroundCompletion && !task.abandoned && runInBackground) {
				const currentWorkingDir = terminal.getCurrentWorkingDirectory().toPosix()
				const elapsedMs = Date.now() - commandStartedAt
				const elapsedStr = formatDuration(elapsedMs)

				const rawOutput = latestCompressedOutput || accumulatedOutput || ""
				const lines = rawOutput ? rawOutput.trim().split("\n") : []
				const lineCount = lines.length
				const byteCount = rawOutput.length
				const recentSnippet = lines.slice(-10).join("\n")
				const isOutputStalled = lineCount === lastProgressLineCount && byteCount === lastProgressByteCount
				lastProgressLineCount = lineCount
				lastProgressByteCount = byteCount

				const artifactId = persistedResult?.artifactPath
					? path.basename(persistedResult.artifactPath)
					: (interceptor?.getArtifactId() ?? `cmd-${executionId}.txt`)

				// Check if process has already exited behind the scenes (fallback exit check)
				const proc = terminal.process as any
				const underlyingSubprocess = proc?.subprocess
				const isExited =
					proc?.isCompleted ||
					terminal.process === undefined ||
					(underlyingSubprocess &&
						underlyingSubprocess.exitCode !== null &&
						underlyingSubprocess.exitCode !== undefined) ||
					(proc?.pid && !isPidAlive(proc.pid))
				if (isExited) {
					clearAllBackgroundTimers()
					completed = true
					if (terminal) {
						terminal.busy = false
						terminal.running = false
					}
					task.terminalProcess = undefined
					const subprocessSignal = (underlyingSubprocess as { signalCode?: NodeJS.Signals | null })
						?.signalCode
					const subprocessCode = underlyingSubprocess?.exitCode
					exitDetails =
						exitDetails ??
						proc?.exitDetails ??
						(subprocessSignal
							? { signalName: subprocessSignal }
							: subprocessCode !== null && subprocessCode !== undefined
								? { exitCode: subprocessCode }
								: undefined)
					emitExitedStatus(exitDetails?.exitCode)
					provider?.postStateToWebviewWithoutTaskHistory?.()
					emitBackgroundNotification()
					return
				}

				// Diagnose stalls specifically instead of emitting a generic notice.
				// A blocked-on-stdin command (hidden (Y/N) prompt) or a `| tail`
				// pipe-deadlock looks identical to "still working" without this.
				const pid = (proc as any)?.pid as number | undefined
				const idleMs = isOutputStalled ? BACKGROUND_NOTICE_INTERVAL_MS : 0
				const diagnosis = await diagnoseStall(command, rawOutput, pid, elapsedMs, idleMs)

				// Silence idle healthy dev servers (e.g. Vite/Next/Express "ready in 331 ms")
				// so they do not inject identical [Terminal Notice] wakeups every 90s.
				const isHealthyIdleServer =
					isOutputStalled &&
					!diagnosis.blocked &&
					/\b(?:ready in \d+\s*(?:ms|s)|listening on|started server on|local:\s*https?:\/\/|server running at|compiled successfully)\b/i.test(
						rawOutput,
					)
				if (isHealthyIdleServer) {
					return
				}

				const noticeLines = [
					`[Terminal Notice: Background process for '${command}' in '${currentWorkingDir}' is still running (Elapsed: ${elapsedStr}).`,
					`Progress: ${lineCount} lines (${formatBytes(byteCount)}) logged so far.${isOutputStalled ? " (No new output in last 90 seconds)" : ""}`,
					diagnosis.blocked ? `⚠️ DIAGNOSIS: ${diagnosis.reason}.` : "",
					diagnosis.promptText ? `Prompt detected in output: "${diagnosis.promptText}"` : "",
					diagnosis.advice ? `Advice: ${diagnosis.advice}` : "",
					recentSnippet ? `Recent output:\n${recentSnippet}\n` : "",
					`Logs: Continuous full output is saved on disk. Artifact ID: ${artifactId}`,
					`Instructions for Model:`,
					`- Inform the user of this task's progress (e.g. elapsed time: ${elapsedStr}, current status/output).`,
					diagnosis.blocked
						? `- The command is probably blocked. Do NOT keep waiting: stop it and re-run with the advice above.`
						: `- If output is stalled or you want to inspect full details, use read_command_output with artifact_id '${artifactId}'.`,
					`- If the command completed its intended work (as seen in recent output/logs), proceed with the task.`,
					`- Otherwise, inform the user and wait for the next callback or finish independent work.]`,
				]
				const notice = noticeLines.filter(Boolean).join("\n")
				void task.injectInBetweenMessage(notice, undefined, "terminal_callback")
			} else if (completed || hasEmittedBackgroundCompletion || task.abandoned) {
				clearAllBackgroundTimers()
			}
		}, BACKGROUND_NOTICE_INTERVAL_MS)
	}

	const emitBackgroundNotification = () => {
		clearAllBackgroundTimers()
		if (
			!runInBackground ||
			!didReturnBackgroundStatus ||
			hasEmittedBackgroundCompletion ||
			isUserTimedOut ||
			task.abandoned ||
			task.state === "completed" ||
			task.state === "aborted"
		) {
			return
		}

		hasEmittedBackgroundCompletion = true
		task.isWaitingForCallback = false
		task.waitingForCallbackCommand = undefined
		provider?.postStateToWebviewWithoutTaskHistory?.()
		const currentWorkingDir = terminal.getCurrentWorkingDirectory().toPosix()
		const exitStatus = exitDetails !== undefined ? formatExitStatus(exitDetails) : "Command finished"
		const rawOutput = result || latestCompressedOutput || accumulatedOutput || ""
		const outputToPreview = rawOutput ? (Terminal.compressTerminalOutput(rawOutput) ?? rawOutput) : ""
		const previewSnippet =
			outputToPreview && outputToPreview.length > 0
				? outputToPreview.length > 2000
					? outputToPreview.slice(-2000)
					: outputToPreview
				: ""
		const artifactId = persistedResult?.artifactPath
			? path.basename(persistedResult.artifactPath)
			: (interceptor?.getArtifactId() ?? `cmd-${executionId}.txt`)
		const elapsedMs = Date.now() - commandStartedAt
		const elapsedStr = formatDuration(elapsedMs)

		const notification = [
			`[Terminal Callback: Background process for '${command}' finished in '${currentWorkingDir}'. ${exitStatus} (Duration: ${elapsedStr})]`,
			previewSnippet ? `\nOutput:\n${previewSnippet}` : "\nOutput: <No output captured in terminal stream>",
			`\nLogs: Full execution log saved to disk. Artifact ID: ${artifactId}. You can use read_command_output with artifact_id '${artifactId}' to view complete logs instead of rerunning.`,
			`\n[System Instructions: The background process for this command has finished. Review the exit status and output above. If it succeeded, continue directly with the next step of your task or call attempt_completion. Do not re-run the command.]`,
		].join("")

		void task.injectInBetweenMessage(notification, undefined, "terminal_callback")
	}

	const checkAndNotifyBackgroundCompletion = () => {
		clearAllBackgroundTimers()
		if (!runInBackground || hasEmittedBackgroundCompletion || isUserTimedOut || task.abandoned) {
			return
		}

		if (completed && exitDetails !== undefined) {
			emitBackgroundNotification()
		} else if (completed && exitDetails === undefined) {
			// If output stream completed but exit code event is still arriving, allow a brief window
			setTimeout(() => {
				emitBackgroundNotification()
			}, 150)
		} else if (!completed && exitDetails !== undefined) {
			// If exit event arrived before onCompleted drained output, allow brief window then emit
			setTimeout(() => {
				emitBackgroundNotification()
			}, 300)
		}
	}

	const callbacks: MirrorTerminalCallbacks = {
		onLine: async (lines: string, process: MirrorTerminalProcess) => {
			accumulatedOutput += lines

			// Trim accumulated output to prevent unbounded memory growth
			if (accumulatedOutput.length > maxAccumulatedOutputSize) {
				accumulatedOutput = accumulatedOutput.slice(-maxAccumulatedOutputSize)
			}

			// Write to interceptor for persisted output
			interceptor?.write(lines)

			// Throttled UI status emit (to prevent 100% CPU spikes during heavy terminal output)
			schedulePartialCommandOutputUpdate()

			if (runInBackground || hasAskedForCommandOutput) {
				return
			}

			// Mark that we've asked to prevent multiple concurrent asks
			hasAskedForCommandOutput = true

			try {
				runInBackground = true
				task.isWaitingForCallback = true
				task.waitingForCallbackCommand = command
				startBackgroundNoticeTimer()
				provider?.postStateToWebviewWithoutTaskHistory?.()
				const { response, text, images } = await task.ask("command_output", "")

				if (response === "messageResponse") {
					message = { text, images }
					process.continue()
				}
			} catch (_error) {
				// Silently handle ask errors (e.g., "Current ask promise was ignored")
			}
		},
		onCompleted: async (output: string | undefined) => {
			try {
				clearTimeout(pendingCommandOutputEmitTimer)
				pendingCommandOutputEmitTimer = undefined

				// Finalize interceptor and get persisted result.
				// We await finalize() to ensure the artifact file is fully flushed
				// before we advertise the artifact_id to the LLM.
				if (interceptor) {
					try {
						persistedResult = await interceptor.finalize()
					} catch (e) {
						console.error("[ExecuteCommandTool] Failed to finalize interceptor:", e)
					}
				}

				// `onCompleted` can fire with an empty string when the shell
				// integration end marker arrives before the last chunk is flushed.
				// Fall back to the output accumulated from `onLine` so a command
				// that produced output never reports an empty result.
				const completedOutput = output && output.length > 0 ? output : accumulatedOutput
				result = Terminal.compressTerminalOutput(completedOutput) ?? completedOutput
				latestCompressedOutput = result

				// Mark completed before async say chain so status is never lost
				completed = true

				// Preserve order: wait for queued partial updates, then emit the final
				// non-partial command_output update.
				try {
					await commandOutputSayChain
					await queueCommandOutputMessage(result, false, true)
				} catch (e) {
					console.error("[ExecuteCommandTool] Failed to queue final command output:", e)
				}
			} finally {
				completed = true
				if (terminal) {
					terminal.busy = false
					terminal.running = false
				}
				task.terminalProcess = undefined
				emitExitedStatus(exitDetails?.exitCode)
				provider?.postStateToWebviewWithoutTaskHistory?.()
				// Immediately dismiss any pending command_output ask and signal completion
				task.supersedePendingAsk?.()
				resolveOnCompleted?.()
				checkAndNotifyBackgroundCompletion()
			}
		},
		onNoShellIntegration: (msg: string) => {
			shellIntegrationError = msg
		},
		onShellExecutionStarted: (pid: number | undefined) => {
			const status: CommandExecutionStatus = {
				executionId,
				status: "started",
				pid,
				terminalId: terminal.id,
				command,
			}
			provider?.postMessageToWebview({ type: "commandExecutionStatus", text: JSON.stringify(status) })
		},
		onShellExecutionComplete: (details: ExitCodeDetails) => {
			exitDetails = details
			emitExitedStatus(details.exitCode)
			// If onCompleted has already processed the output stream, notify immediately.
			// Otherwise, wait for onCompleted to drain and format the final output.
			if (completed) {
				checkAndNotifyBackgroundCompletion()
			}

			// Safety fallback: if the command exited but onCompleted hasn't fired after 2s, force continue
			setTimeout(() => {
				if (!completed) {
					completed = true
					if (terminal) {
						terminal.busy = false
						terminal.running = false
					}
					task.terminalProcess = undefined
					emitExitedStatus(exitDetails?.exitCode)
					provider?.postStateToWebviewWithoutTaskHistory?.()
					resolveOnCompleted?.()
					checkAndNotifyBackgroundCompletion()
					try {
						process?.continue?.()
					} catch {}
				}
			}, 2000)
		},
	}

	const terminal = await TerminalRegistry.getOrCreateTerminal(workingDir, task.taskId, terminalProvider)

	if (terminal instanceof Terminal) {
		// Update the working directory in case the terminal we asked for has
		// a different working directory so that the model will know where the
		// command actually executed.
		workingDir = terminal.getCurrentWorkingDirectory()
	}

	const userSecretsEnv = (await provider?.getUserSecretsService?.().getSecretsEnv?.()) ?? {}
	const process = terminal.runCommand(envelope.command, callbacks, userSecretsEnv)
	task.terminalProcess = process
	terminal.busy = true
	terminal.running = true
	provider?.postStateToWebviewWithoutTaskHistory?.()

	// Dual-timeout logic:
	// - Agent/fallback timeout: transitions the command to background (continues running)
	//   If agent specified a timeout (e.g. 5-15s), use it.
	//   Otherwise, use the 90-second fallback so foreground commands never hang indefinitely without callback.
	// - User timeout: aborts the command (kills it)
	// Both timers run independently — the user timeout remains active as a safety net
	// even after the agent/fallback timeout moves the command to the background.
	let agentTimeoutId: NodeJS.Timeout | undefined
	let userTimeoutId: NodeJS.Timeout | undefined
	let isUserTimedOut = false

	try {
		const racers: Promise<void>[] = [process]

		// Agent/fallback timeout: transition to background (command keeps running)
		const fallbackTimeoutMs = agentTimeout > 0 ? agentTimeout : BACKGROUND_NOTICE_INTERVAL_MS
		racers.push(
			new Promise<void>((resolve) => {
				agentTimeoutId = setTimeout(() => {
					runInBackground = true
					task.isWaitingForCallback = true
					task.waitingForCallbackCommand = command
					startBackgroundNoticeTimer()
					process.continue()
					task.supersedePendingAsk()
					provider?.postStateToWebviewWithoutTaskHistory?.()
					resolve()
				}, fallbackTimeoutMs)
			}),
		)

		// User timeout: abort the command (existing behavior)
		if (commandExecutionTimeout > 0) {
			racers.push(
				new Promise<void>((_, reject) => {
					userTimeoutId = setTimeout(() => {
						isUserTimedOut = true
						task.terminalProcess?.abort()
						reject(new Error(`Command execution timed out after ${commandExecutionTimeout}ms`))
					}, commandExecutionTimeout)
				}),
			)
		}

		await Promise.race(racers)
	} catch (error) {
		if (isUserTimedOut) {
			const status: CommandExecutionStatus = { executionId, status: "timeout" }
			provider?.postMessageToWebview({ type: "commandExecutionStatus", text: JSON.stringify(status) })
			await task.say("error", t("common:errors:command_timeout", { seconds: commandExecutionTimeoutSeconds }))
			task.didToolFailInCurrentTurn = true
			task.terminalProcess = undefined
			task.isWaitingForCallback = false
			task.waitingForCallbackCommand = undefined
			if (terminal) {
				terminal.busy = false
				terminal.running = false
			}
			provider?.postStateToWebviewWithoutTaskHistory?.()

			return [
				false,
				`The command was terminated after exceeding a user-configured ${commandExecutionTimeoutSeconds}s timeout. Do not try to re-run the command.`,
			]
		}
		throw error
	} finally {
		clearTimeout(agentTimeoutId)
		clearTimeout(userTimeoutId)
		clearTimeout(pendingCommandOutputEmitTimer)
		task.supersedePendingAsk?.()
		if (!runInBackground) {
			task.terminalProcess = undefined
			if (terminal) {
				terminal.busy = false
				terminal.running = false
				if (terminal.process) {
					try {
						;(terminal.process as any).stopHotTimer?.()
						;(terminal.process as any).isHot = false
					} catch {}
				}
			}
			emitExitedStatus(exitDetails?.exitCode)
			provider?.postStateToWebviewWithoutTaskHistory?.()
		}
	}

	if (shellIntegrationError) {
		throw new ShellIntegrationError(shellIntegrationError)
	}

	// Wait for a short delay to ensure all messages are sent to the webview.
	// This delay allows time for non-awaited promises to be created and
	// for their associated messages to be sent to the webview, maintaining
	// the correct order of messages (although the webview is smart about
	// grouping command_output messages despite any gaps anyways).
	await delay(50)

	// Wait for onCompleted callback to finish if shell execution completed.
	// This ensures persistedResult is set before we try to use it, fixing the race
	// condition where exitDetails is set (sync) before the async onCompleted finishes.
	if (exitDetails && onCompletedPromise) {
		await Promise.race([onCompletedPromise, delay(3000)])
	}

	// Never leak stored secret values back into conversation history or tool results.
	if (Object.keys(userSecretsEnv).length > 0) {
		if (result) {
			result = redactSecretsFromText(result, userSecretsEnv)
		}
		if (persistedResult?.preview) {
			persistedResult.preview = redactSecretsFromText(persistedResult.preview, userSecretsEnv)
		}
	}

	if (message) {
		const { text, images } = message
		await task.say("user_feedback", text, images)

		return [
			true,
			formatResponse.toolResult(
				[
					`Command is still running in background in terminal from '${terminal.getCurrentWorkingDirectory().toPosix()}'.`,
					result && result.length > 0 ? `Output so far:\n${result}\n` : "\n",
					`<user_message>\n${text}\n</user_message>`,
					`IMPORTANT: The user sent an urgent message while this command was executing. Address the user's message immediately. Do not poll with sleep or echo.${envelopeSuffix}`,
				].join("\n"),
				images,
			),
		]
	} else if (completed || exitDetails) {
		const currentWorkingDir = terminal.getCurrentWorkingDirectory().toPosix()

		// A failed command that filled the disk gets a specific explanation and the
		// numbers needed to act, instead of a generic non-zero exit.
		let diskHint = ""
		if (exitDetails?.exitCode !== 0) {
			if (looksLikeDiskFull(result)) {
				const space = await readDiskSpace(workingDir)
				const diagnosis = diagnoseDiskFull(result, space)
				if (diagnosis) diskHint = `\n\n${diagnosis}`
			}
			// Failed attempts are recorded as pitfalls so they are not repeated.
			recordPitfallSafely(task, "execute_command", `${command} exited with code ${exitDetails?.exitCode}`)
		}

		// Use persisted output format when output was truncated and spilled to disk
		if (persistedResult?.truncated) {
			return [
				false,
				formatPersistedOutput(persistedResult, exitDetails, currentWorkingDir, interceptor?.getSummary()) +
					diskHint +
					envelopeSuffix,
			]
		}

		// Use inline format for small outputs (original behavior with exit status)
		let exitStatus: string = ""

		if (exitDetails !== undefined) {
			if (exitDetails.signalName) {
				exitStatus = `Process terminated by signal ${exitDetails.signalName}`

				if (exitDetails.coreDumpPossible) {
					exitStatus += " - core dump possible"
				}
			} else if (exitDetails.exitCode === undefined) {
				result += "<VSCE exit code is undefined: terminal output and command execution status is unknown.>"
				exitStatus = `Exit code: <undefined, notify user>`
			} else {
				if (exitDetails.exitCode !== 0) {
					exitStatus += "Command execution was not successful, inspect the cause and adjust as needed.\n"
				}

				exitStatus += `Exit code: ${exitDetails.exitCode}`
			}
		} else {
			result += "<VSCE exitDetails == undefined: terminal output and command execution status is unknown.>"
			exitStatus = `Exit code: <undefined, notify user>`
		}

		const outputStr = result ?? ""
		let outputText = outputStr
		const artifactId = persistedResult?.artifactPath
			? path.basename(persistedResult.artifactPath)
			: (interceptor?.getArtifactId() ?? `cmd-${executionId}.txt`)

		const defaultInlineCap = Math.max(12_000, TERMINAL_PREVIEW_BYTES[terminalOutputPreviewSize] ?? 12_000)
		// The model capability profile can shrink the inline cap for small-context
		// models; the full output always remains available as an artifact.
		const inlineCharLimit = Math.max(4_000, outputCapBytes ?? defaultInlineCap)
		let wasInlineTruncated = false

		if (!persistedResult?.truncated && outputStr.length > inlineCharLimit) {
			wasInlineTruncated = true
			const headLen = Math.floor(inlineCharLimit / 3)
			const tailLen = inlineCharLimit - headLen
			const head = outputStr.slice(0, headLen)
			const tail = outputStr.slice(-tailLen)
			const artifactHint = `Artifact ID: ${artifactId}. Use read_command_output with artifact_id '${artifactId}' to search or read the full output.`
			outputText = `${head}\n\n[... Truncated ${outputStr.length - inlineCharLimit} characters to preserve context window and cache. ${artifactHint} ...]\n\n${tail}`
		}

		const logLine = wasInlineTruncated
			? `\nLogs: Artifact ID: ${artifactId} (Full output saved on disk; use read_command_output to search or read omitted lines).`
			: ""

		const shellReadNudge = recordAndBuildReadBudgetNudge(
			task as unknown as { readCounts?: Map<string, number> },
			extractShellReadPaths(command),
			"execute_command",
		)
		const nudgeSuffix = shellReadNudge ? `\n\n${shellReadNudge}` : ""

		return [
			false,
			`Command executed in terminal within working directory '${currentWorkingDir}'. ${exitStatus}${logLine}\nOutput:\n${outputText}${diskHint}${envelopeSuffix}${nudgeSuffix}`,
		]
	} else {
		didReturnBackgroundStatus = true
		if ((completed || exitDetails) && !hasEmittedBackgroundCompletion) {
			setTimeout(() => checkAndNotifyBackgroundCompletion(), 0)
		}
		const artifactId = persistedResult?.artifactPath
			? path.basename(persistedResult.artifactPath)
			: (interceptor?.getArtifactId() ?? `cmd-${executionId}.txt`)
		return [
			false,
			[
				`Command is running in background in terminal ${workingDir ? ` from '${workingDir.toPosix()}'` : ""}.`,
				`Logs: Full execution log is being continuously saved to disk. Artifact ID: ${artifactId}`,
				result && result.length > 0 ? `Output so far:\n${result}\n` : "\n",
				"IMPORTANT: The command has moved to the background. The terminal callback will automatically notify and wake you up when the command finishes.",
				"A periodic fallback notice will wake you every 90 seconds (1.5 minutes) with elapsed time, progress metrics, and recent output if the process takes longer, so you can inform the user.",
				"If you have no other independent tasks to perform right now, end your turn WITHOUT CALLING TOOLS and wait for the background-completion callback or the 90-second progress notice.",
				"Do not re-run the same command, and do not loop the SHELL COMMAND sleep, echo, or repeated read_command_output calls to poll it. The sleep TOOL is different: when the process is known to finish in a short bounded time, you MAY make a single sleep tool call, then check the result once.",
			].join("\n") + envelopeSuffix,
		]
	}
}

/**
 * Format exit status from ExitCodeDetails
 */
function formatExitStatus(exitDetails: ExitCodeDetails | undefined): string {
	if (exitDetails === undefined) {
		return "Exit code: <undefined, notify user>"
	}

	if (exitDetails.signalName) {
		let status = `Process terminated by signal ${exitDetails.signalName}`
		if (exitDetails.coreDumpPossible) {
			status += " - core dump possible"
		}
		return status
	}

	if (exitDetails.exitCode === undefined) {
		return "Exit code: <undefined, notify user>"
	}

	let status = ""
	if (exitDetails.exitCode !== 0) {
		status += "Command execution was not successful, inspect the cause and adjust as needed.\n"
	}
	status += `Exit code: ${exitDetails.exitCode}`
	return status
}

/**
 * Format persisted output result for tool response when output was truncated
 */
function formatPersistedOutput(
	result: PersistedCommandOutput,
	exitDetails: ExitCodeDetails | undefined,
	workingDir: string,
	summary?: { errorCount: number; warningCount: number; highlights: string[] },
): string {
	const exitStatus = formatExitStatus(exitDetails)
	const sizeStr = formatBytes(result.totalBytes)
	const artifactId = result.artifactPath ? path.basename(result.artifactPath) : ""

	const summaryLines: string[] = []
	if (summary) {
		summaryLines.push(`Summary: ${summary.errorCount} error line(s), ${summary.warningCount} warning line(s).`)
		if (summary.highlights.length > 0) {
			summaryLines.push("Key diagnostic lines:", ...summary.highlights.map((line) => `  ${line}`))
		}
		summaryLines.push("")
	}

	return [
		`Command executed in '${workingDir}'. ${exitStatus}`,
		"",
		`Output (${sizeStr}) persisted. Artifact ID: ${artifactId}`,
		...summaryLines,
		"Preview:",
		result.preview,
		"",
		"Use read_command_output tool with artifact_id to search or read the full output in parts using offset and limit if needed.",
	].join("\n")
}

/**
 * Format bytes to human-readable string
 */
function formatBytes(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes}B`
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)}KB`
	}
	return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

/**
 * Format milliseconds to human-readable duration (e.g. "45s", "2m 15s")
 */
function formatDuration(ms: number): string {
	const totalSeconds = Math.max(0, Math.floor(ms / 1000))
	if (totalSeconds < 60) {
		return `${totalSeconds}s`
	}
	const minutes = Math.floor(totalSeconds / 60)
	const remainingSeconds = totalSeconds % 60
	return `${minutes}m ${remainingSeconds}s`
}

export const executeCommandTool = new ExecuteCommandTool()
