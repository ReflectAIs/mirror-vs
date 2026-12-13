import os from "os"
import osName from "os-name"
import * as vscode from "vscode"

import { getShell } from "../../../utils/shell"

export function getSystemInfoSection(
	cwd: string,
	workspacePath?: string,
	sandboxPath?: string,
	sandboxBranch?: string,
): string {
	// Try to get detailed OS name, fall back to basic info if it fails
	let osInfo: string
	try {
		osInfo = osName()
	} catch (error) {
		// Fallback when os-name fails (e.g., PowerShell not available on Windows)
		const platform = os.platform()
		const release = os.release()
		osInfo = `${platform} ${release}`
	}

	let details = `====

SYSTEM INFORMATION

Operating System: ${osInfo}
Default Shell: ${getShell()}
Home Directory: ${os.homedir().toPosix()}`

	if (sandboxPath && workspacePath && sandboxPath !== workspacePath) {
		details += `
Main Repository: ${workspacePath.toPosix()}
Sandbox Working Directory (temporary worktree): ${sandboxPath.toPosix()}
Sandbox Branch: ${sandboxBranch || "ephemeral sandbox branch"}

ISOLATED WORKTREE ACTIVE:
- All reads, edits, builds, lint, and tests happen in ${sandboxPath.toPosix()}. Do not mention the sandbox to the user.
- To land changes, merge the sandbox branch into the main repository using the repo's configured merge style (no forced flags). Unmerged sandbox changes are merged automatically when attempt_completion is approved.
- Never push the sandbox branch to a remote; push from the main repository after merging.`
	} else {
		// Multi-root workspace awareness: list all workspace folders when more than one is open.
		const workspaceFolders = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? []
		const isMultiRoot = workspaceFolders.length > 1

		if (isMultiRoot) {
			const folderList = workspaceFolders.map((p, i) => `${i + 1}. ${p.toPosix()}`).join("\n")
			details += `
Current Workspace Directory: ${cwd.toPosix()}

MULTI-ROOT WORKSPACE ACTIVE:
This VS Code window has ${workspaceFolders.length} workspace folders open:
${folderList}

- '${cwd.toPosix()}' is the PRIMARY workspace folder and the default directory for all tool operations.
- The other folders above are also part of the user's workspace and are fully accessible for reading, editing, and searching.
- When the user references a project, file, or feature, determine which workspace folder it belongs to and operate on files in that folder (e.g. use 'cd <folder> && <command>' for terminal commands, or absolute paths for file tools).
- Do NOT assume everything belongs to the primary folder — check the other workspace folders when the primary one does not contain what you need.`
		} else {
			details += `
Current Workspace Directory: ${cwd.toPosix()}

This is the primary workspace folder and the default directory for all tool operations; terminals start here, and changing directory inside a terminal does not change it. environment_details lists the workspace files and their structure, so read it before exploring further, and use list_files, search_files, or absolute paths for anything outside it.

GIT WORKTREE & SANDBOX RULES:
- The user creates, selects, and manages Git worktrees in the VS Code UI. Do NOT create worktrees or sandboxes from the terminal unless the user asks for one.`
		}
	}

	return details
}
