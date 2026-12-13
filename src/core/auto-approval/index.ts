import {
	type MirrorAsk,
	type MirrorSayTool,
	type McpServerUse,
	type FollowUpData,
	type ExtensionState,
	isNonBlockingAsk,
} from "@mirror-vs/types"

import { MirrorAskResponse } from "../../shared/WebviewMessage"
import { BROWSER_TOOL_ACTIONS } from "../../shared/tools"

import { isWriteToolAction, isReadOnlyToolAction } from "./tools"
import { isMcpToolAlwaysAllowed } from "./mcp"
import { getCommandDecision } from "./commands"
import { classifyRiskyCommand } from "../tools/riskyCommandClassifier"

// We have auto-approval actions for different categories.
export type AutoApprovalState =
	| "alwaysAllowReadOnly"
	| "alwaysAllowWrite"
	| "alwaysAllowMcp"
	| "alwaysAllowModeSwitch"
	| "alwaysAllowSubtasks"
	| "alwaysAllowExecute"
	| "alwaysAllowGitCommit"
	| "alwaysAllowFollowupQuestions"
	| "alwaysAllowBrowser"
	| "alwaysAllowDevice"
	| "autonomousMode"
	| "autonomousAllowAllCommands"

// Some of these actions have additional settings associated with them.
export type AutoApprovalStateOptions =
	| "autoApprovalEnabled"
	| "alwaysAllowReadOnlyOutsideWorkspace" // For `alwaysAllowReadOnly`.
	| "alwaysAllowWriteOutsideWorkspace" // For `alwaysAllowWrite`.
	| "alwaysAllowWriteProtected"
	| "followupAutoApproveTimeoutMs" // For `alwaysAllowFollowupQuestions`.
	| "mcpServers" // For `alwaysAllowMcp`.
	| "allowedCommands" // For `alwaysAllowExecute`.
	| "deniedCommands"

export type CheckAutoApprovalResult =
	| { decision: "approve" }
	| { decision: "deny" }
	| { decision: "ask" }
	| {
			decision: "timeout"
			timeout: number
			fn: () => { askResponse: MirrorAskResponse; text?: string; images?: string[] }
	  }

export async function checkAutoApproval({
	state,
	ask,
	text,
	isProtected,
}: {
	state?: Pick<ExtensionState, AutoApprovalState | AutoApprovalStateOptions>
	ask: MirrorAsk
	text?: string
	isProtected?: boolean
}): Promise<CheckAutoApprovalResult> {
	if (isNonBlockingAsk(ask)) {
		return { decision: "approve" }
	}

	// Context truncation after condensation failure must always ask the user first;
	// only auto-approve after a 60s grace window when autonomous mode is enabled.
	if (ask === "context_truncation") {
		if (state?.autonomousMode === true) {
			return {
				decision: "timeout",
				timeout: 60_000,
				fn: () => ({ askResponse: "yesButtonClicked" }),
			}
		}
		return { decision: "ask" }
	}

	if (!state || !state.autoApprovalEnabled) {
		return { decision: "ask" }
	}

	// ── Risky-command check (runs BEFORE autonomous mode) ────────────────
	// Destructive operations (history rewrites, force-push, hard reset,
	// recursive deletes, writes inside .git/) are confirmed by the user by
	// default, even in autonomous/trust-everything mode. Classification is by
	// intent, so equivalent commands (e.g. `mv` instead of `rm -rf`) are caught.
	//
	// `autonomousAllowAllCommands` is an explicit opt-in that lets autonomous
	// mode approve these too. It defaults to false so the safe behaviour is
	// preserved unless the user deliberately turns it on.
	const allowAllInAutonomous = state.autonomousMode === true && state.autonomousAllowAllCommands === true

	// Planner/executor routing setting for risky actions:
	//   "off"    — no extra gate from this layer
	//   "ask"    — confirm risky actions (default)
	//   "always" — confirm risky actions even when autonomous mode allows everything
	const reviewPolicy = ((state as any).riskyActionReview as "off" | "ask" | "always" | undefined) ?? "ask"
	const riskyGateActive = reviewPolicy === "always" || (reviewPolicy === "ask" && !allowAllInAutonomous)

	if (ask === "command" && text && riskyGateActive) {
		if (classifyRiskyCommand(text).risky) {
			return { decision: "ask" }
		}
	}

	// ── Git command check (runs BEFORE autonomous mode) ──────────────────
	// Git operations (commit, push, add, pull, merge, rebase, etc.) modify the
	// user's repository, so they are gated by the explicit alwaysAllowGitCommit
	// toggle. When the user has opted into autonomousAllowAllCommands, that
	// opt-in supersedes the git gate as well.
	if (ask === "command" && text && !allowAllInAutonomous) {
		const trimmedText = text.trim()
		const isGitCommand = /^git\b/.test(trimmedText)

		if (isGitCommand) {
			if (state.alwaysAllowGitCommit === true) {
				return { decision: "approve" }
			}
			return { decision: "ask" }
		}
	}

	// Autonomous mode: auto-approve execute commands, MCP use, and outside-workspace file operations.
	// Browser and device control are deliberately NOT covered by this blanket trust: they are
	// governed by their own alwaysAllowBrowser / alwaysAllowDevice toggles in every mode, so
	// disabling the toggle in Auto-approve also disables it here.
	if (state.autonomousMode === true) {
		if (ask === "command") {
			return { decision: "approve" }
		}

		if (ask === "use_mcp_server") {
			return { decision: "approve" }
		}

		if (ask === "tool" && text) {
			try {
				const tool = JSON.parse(text) as MirrorSayTool

				if (tool.tool === "updateTodoList" || tool.tool === "skill") {
					return { decision: "approve" }
				}

				if (BROWSER_TOOL_ACTIONS.includes(tool.tool)) {
					return state.alwaysAllowBrowser === true ? { decision: "approve" } : { decision: "ask" }
				}

				if ((tool.tool as string) === "device_action" || (tool.tool as string) === "deviceAction") {
					return state.alwaysAllowDevice === true ? { decision: "approve" } : { decision: "ask" }
				}

				if (tool.tool === "switchMode") {
					return state.alwaysAllowModeSwitch === true ? { decision: "approve" } : { decision: "ask" }
				}

				if (["newTask", "finishTask"].includes(tool.tool)) {
					return state.alwaysAllowSubtasks === true ? { decision: "approve" } : { decision: "ask" }
				}

				// In autonomous mode, auto-approve operations outside workspace
				const isOutsideWorkspace = !!tool.isOutsideWorkspace

				if (isReadOnlyToolAction(tool) && isOutsideWorkspace) {
					return { decision: "approve" }
				}

				if (isWriteToolAction(tool) && isOutsideWorkspace) {
					// Still respect protected file protection in autonomous mode
					if (isProtected && state.alwaysAllowWriteProtected !== true) {
						return { decision: "ask" }
					}
					return { decision: "approve" }
				}

				// For inside-workspace operations, fall through to normal rules
			} catch {
				// Fall through to normal rules
			}
		}
	}

	if (ask === "followup") {
		if (state.alwaysAllowFollowupQuestions === true) {
			try {
				const suggestion = (JSON.parse(text || "{}") as FollowUpData).suggest?.[0]

				if (
					suggestion &&
					typeof state.followupAutoApproveTimeoutMs === "number" &&
					state.followupAutoApproveTimeoutMs > 0
				) {
					return {
						decision: "timeout",
						timeout: state.followupAutoApproveTimeoutMs,
						fn: () => ({ askResponse: "messageResponse", text: suggestion.answer }),
					}
				} else {
					return { decision: "ask" }
				}
			} catch (error) {
				return { decision: "ask" }
			}
		} else {
			return { decision: "ask" }
		}
	}

	if (ask === "use_mcp_server") {
		if (!text) {
			return { decision: "ask" }
		}

		try {
			const mcpServerUse = JSON.parse(text) as McpServerUse

			if (mcpServerUse.type === "use_mcp_tool") {
				return state.alwaysAllowMcp === true && isMcpToolAlwaysAllowed(mcpServerUse, state.mcpServers)
					? { decision: "approve" }
					: { decision: "ask" }
			} else if (mcpServerUse.type === "access_mcp_resource") {
				return state.alwaysAllowMcp === true ? { decision: "approve" } : { decision: "ask" }
			}
		} catch (error) {
			return { decision: "ask" }
		}

		return { decision: "ask" }
	}

	if (ask === "command") {
		if (!text) {
			return { decision: "ask" }
		}

		if (state.alwaysAllowExecute === true) {
			const decision = getCommandDecision(text, state.allowedCommands || [], state.deniedCommands || [])

			if (decision === "auto_approve") {
				return { decision: "approve" }
			} else if (decision === "auto_deny") {
				return { decision: "deny" }
			} else {
				return { decision: "ask" }
			}
		}
	}

	if (ask === "tool") {
		let tool: MirrorSayTool | undefined

		try {
			tool = JSON.parse(text || "{}")
		} catch (error) {
			console.error("Failed to parse tool:", error)
		}

		if (!tool) {
			return { decision: "ask" }
		}

		if (tool.tool === "updateTodoList") {
			return { decision: "approve" }
		}

		// The skill tool only loads pre-defined instructions from global or project skills.
		// It does not read arbitrary files - skills must be explicitly installed/defined by the user.
		// Auto-approval is intentional to provide a seamless experience when loading task instructions.
		if (tool.tool === "skill") {
			return { decision: "approve" }
		}

		if (tool?.tool === "switchMode") {
			return state.alwaysAllowModeSwitch === true ? { decision: "approve" } : { decision: "ask" }
		}

		// Auto-approve browser tools when alwaysAllowBrowser is enabled.
		if (BROWSER_TOOL_ACTIONS.includes(tool?.tool)) {
			return state.alwaysAllowBrowser === true ? { decision: "approve" } : { decision: "ask" }
		}

		if ((tool?.tool as string) === "device_action") {
			return state.alwaysAllowDevice === true ? { decision: "approve" } : { decision: "ask" }
		}

		if (["newTask", "finishTask"].includes(tool?.tool)) {
			return state.alwaysAllowSubtasks === true ? { decision: "approve" } : { decision: "ask" }
		}

		const isOutsideWorkspace = !!tool.isOutsideWorkspace

		if (isReadOnlyToolAction(tool)) {
			return state.alwaysAllowReadOnly === true &&
				(!isOutsideWorkspace || state.alwaysAllowReadOnlyOutsideWorkspace === true)
				? { decision: "approve" }
				: { decision: "ask" }
		}

		if (isWriteToolAction(tool)) {
			return state.alwaysAllowWrite === true &&
				(!isOutsideWorkspace || state.alwaysAllowWriteOutsideWorkspace === true) &&
				(!isProtected || state.alwaysAllowWriteProtected === true)
				? { decision: "approve" }
				: { decision: "ask" }
		}
	}

	return { decision: "ask" }
}

export { AutoApprovalHandler } from "./AutoApprovalHandler"
