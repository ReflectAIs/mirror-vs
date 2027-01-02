import path from "path"
import os from "os"
import fs from "fs/promises"

import * as vscode from "vscode"
import pWaitFor from "p-wait-for"
import delay from "delay"

import { formatLanguage } from "../../shared/language"
import { defaultModeSlug, getFullModeDetails } from "../../shared/modes"
import { getApiMetrics } from "../../shared/getApiMetrics"
import { listFiles } from "../../services/glob/list-files"
import { TerminalRegistry } from "../../integrations/terminal/TerminalRegistry"
import { Terminal } from "../../integrations/terminal/Terminal"
import { arePathsEqual } from "../../utils/path"
import { formatResponse } from "../prompts/responses"
import { getGitStatus } from "../../utils/git"

import { Task } from "../task/Task"
import { formatReminderSection, formatCompactReminder, todoListFingerprint } from "./reminder"
import { ACTION_PACING_THRESHOLD, buildEscalationReminder } from "./escalation"
import { buildReasoningLoopReminder } from "./reasoningLoop"
import { formatFindings } from "./findings"
import { formatDiskSpaceLine, formatDiskSpaceWarning, isDiskSpaceLow, readDiskSpace } from "./diskSpace"
import { formatPitfalls, pitfallsFingerprint } from "./pitfalls"
import { buildWorkspacePulse } from "./workspacePulse"
import { buildCompactRepoMap } from "./repoMap"

export interface EnvironmentDetailsOptions {
	isIntermediateTurn?: boolean
}

const lastGitStatusByTask = new WeakMap<Task, string>()

export async function getEnvironmentDetails(
	mirror: Task,
	includeFileDetails: boolean = false,
	modeSlug?: string,
	options?: EnvironmentDetailsOptions,
) {
	let details = ""
	let volatileDetails = ""

	const mirrorProvider = mirror.providerRef.deref()
	const state = await mirrorProvider?.getState()
	const { maxWorkspaceFiles = 200 } = state ?? {}

	const { mode, customModes, customModePrompts, customInstructions: globalCustomInstructions, language } = state ?? {}
	const { id: modelId } = mirror.api.getModel()
	const effectiveMode = modeSlug ?? mode ?? defaultModeSlug

	// On intermediate turns, the model already has the static environment details
	// (mode, file tree, open tabs, visible files, time) in its prefix cache.
	// Skipping redundant re-generation saves 500-1,200 tokens per turn and prevents
	// cache-busting timestamp/tab shifts.
	const isIntermediate = options?.isIntermediateTurn === true
	const isDeviceMode = effectiveMode === "device" || effectiveMode === "device-background"

	// ── SEMI-STATIC BLOCK (cacheable — changes infrequently) ──────────────

	if (!isIntermediate) {
		// 1. Current Mode (changes only on mode switch)
		const modeDetails = await getFullModeDetails(effectiveMode, customModes, customModePrompts, {
			cwd: mirror.cwd,
			globalCustomInstructions,
			language: language ?? formatLanguage(vscode.env.language),
		})

		details += `# Current Mode\n`
		details += `<slug>${effectiveMode}</slug>\n`
		details += `<name>${modeDetails.name}</name>\n`
		details += `<model>${modelId}</model>\n`
	}

	// 2. Workspace File Tree (semi-static — skipped on intermediate/terminal-notice turns and device modes to save tokens)
	if (includeFileDetails && !isDeviceMode && !isIntermediate) {
		details += `\n\n# Current Workspace Directory (${mirror.cwd.toPosix()}) Files\n`
		const isDesktop = arePathsEqual(mirror.cwd, path.join(os.homedir(), "Desktop"))

		if (isDesktop) {
			details += "(Desktop files not shown automatically. Use list_files to explore if needed.)"
		} else {
			const maxFiles = maxWorkspaceFiles ?? 200

			if (maxFiles === 0) {
				details += "(Workspace files context disabled. Use list_files to explore if needed.)"
			} else {
				const fetchLimit = Math.min(Math.max(maxFiles * 2, maxFiles), 500)
				const [rawFiles, didHitLimit] = await listFiles(mirror.cwd, true, fetchLimit)
				const { showMirrorIgnoredFiles = false } = state ?? {}
				// Exclude bundled/vendored skill & fixture folders from the default workspace tree,
				// and prioritize source directories before deploy/docs/config dirs so truncation
				// never collapses active app code while expanding infra folders.
				const sourceDirRe = /(?:^|\/)(?:src|app|web|server|shared|packages|lib|components)(?:\/|$)/i
				const sortedFiles = rawFiles
					.filter(
						(abs) =>
							!/(?:^|\/)(?:skills|predefined-skills|fixtures)(?:\/|$)|\/__tests__\/output(?:\/|$)/.test(
								path.relative(mirror.cwd, abs).replace(/\\/g, "/"),
							),
					)
					.sort((a, b) => {
						const relA = path.relative(mirror.cwd, a).replace(/\\/g, "/")
						const relB = path.relative(mirror.cwd, b).replace(/\\/g, "/")
						const aSrc = sourceDirRe.test(relA) ? 0 : 1
						const bSrc = sourceDirRe.test(relB) ? 0 : 1
						return aSrc - bSrc
					})
				const files = sortedFiles.slice(0, maxFiles)
				const effectiveDidHitLimit = didHitLimit || sortedFiles.length > maxFiles

				const result = formatResponse.formatFilesList(
					mirror.cwd,
					files,
					effectiveDidHitLimit,
					mirror.mirrorIgnoreController,
					showMirrorIgnoredFiles,
				)
				details += result
			}
		}

		// 2b. Compact Project Manifest Snapshot (semi-static, Turn-1 only, cached across turns)
		// Saves 1-2 discovery turns spent reading package.json / manifests just to learn scripts & deps.
		if (!isIntermediate) {
			const manifestCandidates = ["package.json", "pyproject.toml", "Cargo.toml", "go.mod"]
			const snippets: string[] = []
			let remainingChars = 1500
			for (const rel of manifestCandidates) {
				if (remainingChars <= 100) break
				try {
					const fullPath = path.join(mirror.cwd, rel)
					const raw = await fs.readFile(fullPath, "utf8")
					const trimmed = raw.trim()
					if (!trimmed) continue
					const slice =
						trimmed.length > remainingChars
							? `${trimmed.slice(0, remainingChars)}\n... (truncated)`
							: trimmed
					snippets.push(`### ${rel}\n${slice}`)
					remainingChars -= slice.length
				} catch {
					// Manifest absent or unreadable — skip silently
				}
			}
			if (snippets.length > 0) {
				details += `\n\n# Project Manifest Snapshot\n${snippets.join("\n\n")}`
			}

			// 2c. Compact Export/Route Map (semi-static, Turn-1 only, <=1500 chars, cached across turns)
			try {
				const [mapFiles] = await listFiles(mirror.cwd, true, Math.min(maxWorkspaceFiles ?? 200, 120))
				const relMapFiles = mapFiles.map((abs) => path.relative(mirror.cwd, abs))
				const repoMap = await buildCompactRepoMap(mirror.cwd, relMapFiles, { maxChars: 1500 })
				if (repoMap) {
					details += `\n\n# Export & Route Map\n${repoMap}`
				}
			} catch {
				// Best effort — never block environment details
			}
		}
	}

	// 3. VSCode Visible Files (semi-static)
	if (!isIntermediate) {
		const visibleFilePaths = vscode.window.visibleTextEditors
			?.map((editor) => editor.document?.uri?.fsPath)
			.filter(Boolean)
			.map((absolutePath) => path.relative(mirror.cwd, absolutePath))
			.slice(0, maxWorkspaceFiles)

		const allowedVisibleFiles = mirror.mirrorIgnoreController
			? mirror.mirrorIgnoreController.filterPaths(visibleFilePaths)
			: visibleFilePaths.map((p) => p.toPosix()).join("\n")

		if (allowedVisibleFiles) {
			details += "\n\n# VSCode Visible Files"
			details += `\n${allowedVisibleFiles}`
		}

		// 4. VSCode Open Tabs (semi-static)
		const { maxOpenTabsContext } = state ?? {}
		const maxTabs = maxOpenTabsContext ?? 20
		const openTabPaths = vscode.window.tabGroups.all
			.flatMap((group) => group.tabs)
			.filter((tab) => tab.input instanceof vscode.TabInputText)
			.map((tab) => (tab.input as vscode.TabInputText).uri.fsPath)
			.filter(Boolean)
			.map((absolutePath) => path.relative(mirror.cwd, absolutePath).toPosix())
			.slice(0, maxTabs)

		const allowedOpenTabs = mirror.mirrorIgnoreController
			? mirror.mirrorIgnoreController.filterPaths(openTabPaths)
			: openTabPaths.map((p) => p.toPosix()).join("\n")

		if (allowedOpenTabs) {
			details += "\n\n# VSCode Open Tabs"
			details += `\n${allowedOpenTabs}`
		}
	}

	// 5. Recently Modified Files (semi-static — changes on edit)
	const recentlyModifiedFiles = mirror.fileContextTracker.getAndClearRecentlyModifiedFiles()

	if (recentlyModifiedFiles.length > 0) {
		details +=
			"\n\n# Recently Modified Files\nThese files have been modified since you last accessed them (file was just edited so you may need to re-read it before editing):"
		for (const filePath of recentlyModifiedFiles) {
			details += `\n${filePath}`
		}
	}

	// 6. Workspace Pulse (semi-static signal about project health — skipped in device control modes)
	// Fetch git status once and share it with both the pulse (architect mode) and the
	// volatile Git Status block below, avoiding duplicate `getGitStatus` calls.
	const { maxGitStatusFiles = 0 } = state ?? {}
	const needsGitStatus =
		!isDeviceMode && (maxGitStatusFiles > 0 || (includeFileDetails && effectiveMode === "architect"))
	const gitStatusLimit = maxGitStatusFiles > 0 ? maxGitStatusFiles : 50
	const sharedGitStatus = needsGitStatus ? ((await getGitStatus(mirror.cwd, gitStatusLimit)) ?? undefined) : undefined

	if (!isDeviceMode && includeFileDetails) {
		// Pass the already-read recently-modified files: `getAndClearRecentlyModifiedFiles()`
		// is a destructive read, so letting the pulse call it again would always yield an
		// empty list and the pulse's "Recent Changes" section would never appear.
		const pulse = await buildWorkspacePulse(mirror, effectiveMode, {
			recentlyModifiedFiles,
			gitStatus: sharedGitStatus,
		})
		details += pulse
	} else if (!isDeviceMode && !isIntermediate) {
		details += `\n\n# Workspace Pulse\n(Use \`get_workspace_pulse\` for live project health data — diagnostics, git branch, terminals, recent changes.)`
	}

	// ── VOLATILE BLOCK (cache-busting — changes every turn) ───────────────

	// 7. Terminal Output (volatile)
	const busyTerminals = [
		...TerminalRegistry.getTerminals(true, mirror.taskId),
		...TerminalRegistry.getBackgroundTerminals(true),
	]

	const inactiveTerminals = [
		...TerminalRegistry.getTerminals(false, mirror.taskId),
		...TerminalRegistry.getBackgroundTerminals(false),
	]

	if (busyTerminals.length > 0) {
		if (mirror.didEditFile) {
			await delay(300)
		}

		await pWaitFor(() => busyTerminals.every((t) => !TerminalRegistry.isProcessHot(t.id)), {
			interval: 100,
			timeout: 5_000,
		}).catch(() => {})
	}

	// Track whether any file has been edited before resetting the per-turn flag,
	// otherwise buildEscalationReminder() always saw hasEdited === false and fired PLAN GATE late.
	if (mirror.didEditFile) {
		;(mirror as any).hasEditedAnyFile = true
	}
	mirror.didEditFile = false

	if (busyTerminals.length > 0) {
		volatileDetails += "\n\n# Actively Running Terminals"

		for (const busyTerminal of busyTerminals) {
			const cwd = busyTerminal.getCurrentWorkingDirectory()
			volatileDetails += `\n## Terminal ${busyTerminal.id} (Active)`
			volatileDetails += `\n### Working Directory: \`${cwd}\``
			volatileDetails += `\n### Original command: \`${busyTerminal.getLastCommand()}\``
			let newOutput = TerminalRegistry.getUnretrievedOutput(busyTerminal.id)

			if (newOutput) {
				newOutput = Terminal.compressTerminalOutput(newOutput)
				if (newOutput.length > 2000) {
					const head = newOutput.slice(0, 1000)
					const tail = newOutput.slice(-800)
					newOutput = `${head}\n\n[... Truncated ${newOutput.length - 1800} characters. Use read_command_output to inspect full output if needed ...]\n\n${tail}`
				}
				volatileDetails += `\n### New Output\n${newOutput}`
			}
		}
	}

	const terminalsWithOutput = inactiveTerminals.filter((terminal) => {
		const completedProcesses = terminal.getProcessesWithOutput()
		return completedProcesses.length > 0
	})

	if (terminalsWithOutput.length > 0) {
		volatileDetails += "\n\n# Inactive Terminals with Completed Process Output"

		for (const inactiveTerminal of terminalsWithOutput) {
			const completedProcesses = inactiveTerminal.getProcessesWithOutput()
			const terminalOutputs: string[] = []

			for (const process of completedProcesses) {
				let output = process.getUnretrievedOutput()

				if (output) {
					output = Terminal.compressTerminalOutput(output)
					if (output.length > 2000) {
						const head = output.slice(0, 1000)
						const tail = output.slice(-800)
						output = `${head}\n\n[... Truncated ${output.length - 1800} characters. Use read_command_output with artifact_id to inspect full output if needed ...]\n\n${tail}`
					}
					terminalOutputs.push(`Command: \`${process.command}\`\n${output}`)
				}
			}

			inactiveTerminal.cleanCompletedProcessQueue()

			if (terminalOutputs.length > 0) {
				const cwd = inactiveTerminal.getCurrentWorkingDirectory()
				volatileDetails += `\n## Terminal ${inactiveTerminal.id} (Inactive)`
				volatileDetails += `\n### Working Directory: \`${cwd}\``
				terminalOutputs.forEach((output) => {
					volatileDetails += `\n### New Output\n${output}`
				})
			}
		}
	}

	// 7b. Disk Space (preflight for writes that can fail with ENOSPC).
	// Cache-safe by design: the value is bucketed (see diskSpace.ts), only sent on
	// non-intermediate turns, and only when the rendered line actually changed, so
	// a normal turn does not rewrite the prefix and keep re-sending identical text.
	const diskSpace = await readDiskSpace(mirror.cwd, (state as any)?.diskSpaceWarningThresholdMb)
	if (diskSpace) {
		const low = isDiskSpaceLow(diskSpace)
		const line = low ? formatDiskSpaceWarning(diskSpace) : formatDiskSpaceLine(diskSpace)
		const previousLine = (mirror as any).lastDiskSpaceLine as string | undefined
		;(mirror as any).lastDiskSpaceLine = line
		if (low) {
			volatileDetails += `\n\n# Disk Space\n${line}`
		} else if (!isIntermediate && line !== previousLine) {
			volatileDetails += `\n\n# Disk Space\n${line}`
		}
	}

	// 8. Git Status (volatile — changes on edit/commit)
	// Reuse the status fetched above (shared with the architect-mode pulse).
	// On intermediate turns, skip re-sending if identical to the previous turn's git status.
	if (maxGitStatusFiles > 0 && sharedGitStatus) {
		const prevGitStatus = lastGitStatusByTask.get(mirror)
		if (!isIntermediate || prevGitStatus !== sharedGitStatus) {
			volatileDetails += `\n\n# Git Status\n${sharedGitStatus}`
		}
		lastGitStatusByTask.set(mirror, sharedGitStatus)
	}

	// 9. Current Cost (disabled by default to prevent prefix cache invalidation across turns)
	const { includeCurrentCost = false } = state ?? {}

	if (includeCurrentCost) {
		const { totalCost } = getApiMetrics(mirror.mirrorMessages)
		volatileDetails += `\n\n# Current Cost\n${totalCost !== null ? `$${totalCost.toFixed(2)}` : "(Not available)"}`
	}

	// 10. Current Time (Date & Timezone - stabilized across turns for prompt caching)
	const { includeCurrentTime = true } = state ?? {}

	if (!isIntermediate && includeCurrentTime) {
		const now = new Date()
		const dateStr = now.toISOString().split("T")[0] // YYYY-MM-DD
		const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
		const timeZoneOffset = -now.getTimezoneOffset() / 60
		const timeZoneOffsetHours = Math.floor(Math.abs(timeZoneOffset))
		const timeZoneOffsetMinutes = Math.abs(Math.round((Math.abs(timeZoneOffset) - timeZoneOffsetHours) * 60))
		const timeZoneOffsetStr = `${timeZoneOffset >= 0 ? "+" : "-"}${timeZoneOffsetHours}:${timeZoneOffsetMinutes.toString().padStart(2, "0")}`
		volatileDetails += `\n\n# Current Time\nCurrent date: ${dateStr}\nUser time zone: ${timeZone}, UTC${timeZoneOffsetStr}`
	}

	// 11. Sibling Tabs in Session (semi-static overview — deep inspection via read_session_context)
	// Only injected on initial/non-intermediate turns to prevent cross-tab cache invalidation during multi-tab workflows.
	if (!isDeviceMode && !isIntermediate && mirror.sessionId && mirrorProvider) {
		const sessionContext = await mirrorProvider.buildSessionSharedContext(mirror.taskId)
		if (sessionContext) {
			details += `\n\n${sessionContext}`
		}
	}

	if (volatileDetails) {
		details += volatileDetails
	}

	// 10b. Findings scratchpad — facts the model has already established. Injected
	// every turn so the model never re-derives the same conclusion (measured ~35
	// re-derivations of one fact in the baseline session).
	const findingsSection = formatFindings((mirror as any).findings)

	// 10b2. Pitfalls — attempts that already failed, kept apart from facts so the
	// model does not retry them. Re-sent only when the list changes.
	const pitfallsSection = (() => {
		const fingerprint = pitfallsFingerprint(mirror.pitfalls)
		if (!fingerprint) {
			;(mirror as any).lastPitfallsFingerprint = undefined
			return ""
		}
		if (fingerprint === ((mirror as any).lastPitfallsFingerprint as string | undefined)) {
			return ""
		}
		;(mirror as any).lastPitfallsFingerprint = fingerprint
		return formatPitfalls(mirror.pitfalls)
	})()

	// 10c. Harness-enforced reminders — repeated identical failures and a missing
	// todo list. Empty for a well-behaved task, so this costs nothing normally.
	const hasTodoList = (mirror.todoList?.length ?? 0) > 0
	const escalationSection = buildEscalationReminder((mirror as any).toolCallTracker, {
		hasTodoList,
		planGateAnnounced: Boolean((mirror as any).planGateAnnounced),
		hasEdited: Boolean((mirror as any).hasEditedAnyFile),
	})
	if (escalationSection.includes("PLAN GATE")) {
		;(mirror as any).planGateAnnounced = true
	}
	if (escalationSection.includes("ACTION PACING") && (mirror as any).toolCallTracker) {
		const readStreak = (mirror as any).toolCallTracker.consecutiveReadOnly ?? 0
		;(mirror as any).toolCallTracker = {
			...(mirror as any).toolCallTracker,
			lastActionPacingBucket: Math.floor(readStreak / ACTION_PACING_THRESHOLD),
		}
	}
	const reasoningLoopSection = buildReasoningLoopReminder((mirror as any).reasoningLoop)
	if (reasoningLoopSection) {
		;(mirror as any).reasoningLoop = { ...(mirror as any).reasoningLoop, announced: true }
	}
	const behaviorSection = reasoningLoopSection
		? escalationSection
			? `${escalationSection}- ${reasoningLoopSection}\n`
			: `\n# Harness Reminders\n- ${reasoningLoopSection}\n`
		: escalationSection

	// 11. Reminder Section (moderately volatile)
	const todoListEnabled =
		state && typeof state.apiConfiguration?.todoListEnabled === "boolean"
			? state.apiConfiguration.todoListEnabled
			: true

	// Send the full reminder table only when it changed, after a resume, or after
	// context condensation. Otherwise send a single compact line. This avoids
	// re-sending an identical ~200-token table on every turn (measured ~40 times
	// in the baseline session, ~8k tokens).
	let reminderSection = ""
	if (todoListEnabled) {
		const fingerprint = todoListFingerprint(mirror.todoList)
		const lastFingerprint = (mirror as any).lastReminderFingerprint as string | undefined
		const forceFull =
			(mirror as any).forceFullReminder === true ||
			lastFingerprint === undefined ||
			lastFingerprint !== fingerprint

		reminderSection = forceFull ? formatReminderSection(mirror.todoList) : formatCompactReminder(mirror.todoList)
		;(mirror as any).lastReminderFingerprint = fingerprint
		;(mirror as any).forceFullReminder = false
	}

	if (isIntermediate) {
		const combined =
			`${volatileDetails.trim()}\n${findingsSection}${pitfallsSection}${behaviorSection}\n${reminderSection}`.trim()
		if (!combined) {
			return ""
		}
		return `<environment_details>\n${combined}\n</environment_details>`
	}

	return `<environment_details>\n${details.trim()}\n${findingsSection}${pitfallsSection}${behaviorSection}\n${reminderSection}\n</environment_details>`
}
