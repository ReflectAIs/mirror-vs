import * as vscode from "vscode"

import { type ModeConfig, type PromptComponent, type CustomModePrompts, type TodoItem } from "@mirror-vs/types"

import { Mode, modes, defaultModeSlug, getModeBySlug, getGroupName, getModeSelection } from "../../shared/modes"
import { DiffStrategy } from "../../shared/tools"
import { formatLanguage } from "../../shared/language"
import { isEmpty } from "../../utils/object"

import { McpHub } from "../../services/mcp/McpHub"
import { CodeIndexManager } from "../../services/code-index/manager"
import { SkillsManager } from "../../services/skills/SkillsManager"
import { describeShellForPrompt } from "../../integrations/terminal/shellDetection"

import type { SystemPromptSettings } from "./types"
import {
	getRulesSection,
	getSystemInfoSection,
	getObjectiveSection,
	getSharedToolUseSection,
	getToolUseGuidelinesSection,
	getCapabilitiesSection,
	getModesSection,
	addCustomInstructions,
	markdownFormattingSection,
	getSkillsSection,
} from "./sections"

// Helper function to get prompt component, filtering out empty objects
export function getPromptComponent(
	customModePrompts: CustomModePrompts | undefined,
	mode: string,
): PromptComponent | undefined {
	const component = customModePrompts?.[mode]
	// Return undefined if component is empty
	if (isEmpty(component)) {
		return undefined
	}
	return component
}

async function generatePrompt(
	context: vscode.ExtensionContext,
	cwd: string,
	supportsComputerUse: boolean,
	mode: Mode,
	mcpHub?: McpHub,
	diffStrategy?: DiffStrategy,
	promptComponent?: PromptComponent,
	customModeConfigs?: ModeConfig[],
	globalCustomInstructions?: string,
	experiments?: Record<string, boolean>,
	language?: string,
	mirrorIgnoreInstructions?: string,
	settings?: SystemPromptSettings,
	todoList?: TodoItem[],
	modelId?: string,
	skillsManager?: SkillsManager,
	sessionSharedContext?: string,
	workspacePath?: string,
	sandboxPath?: string,
	sandboxBranch?: string,
): Promise<string> {
	if (!context) {
		throw new Error("Extension context is required for generating system prompt")
	}

	// Get the full mode config to ensure we have the role definition (used for groups, etc.)
	const modeConfig = getModeBySlug(mode, customModeConfigs) || modes.find((m) => m.slug === mode) || modes[0]
	const { roleDefinition, baseInstructions } = getModeSelection(mode, promptComponent, customModeConfigs)

	// Check if MCP functionality should be included
	const hasMcpGroup = modeConfig.groups.some((groupEntry) => getGroupName(groupEntry) === "mcp")
	const hasMcpServers = mcpHub && mcpHub.getServers().length > 0
	const shouldIncludeMcp = hasMcpGroup && hasMcpServers

	const codeIndexManager = CodeIndexManager.getInstance(context, cwd)

	// The image tool ships in the edit group; only advertise it where it can actually run.
	const includesImageTools = modeConfig.groups.some((groupEntry) => getGroupName(groupEntry) === "edit")

	// Browser tools are gated by the browser experiment (not by mode groups), so only
	// advertise them when they can actually run — otherwise the guidance is dead weight
	// and invites a tool call that can only fail.
	const hasBrowserTool =
		experiments?.browser === true || modeConfig.groups.some((groupEntry) => getGroupName(groupEntry) === "browser")

	const [modesSection, skillsSection] = await Promise.all([
		getModesSection(context, mode as string),
		getSkillsSection(skillsManager, mode as string),
	])

	// Tools catalog is not included in the system prompt.
	const toolsCatalog = ""

	const basePrompt = `${roleDefinition}

${markdownFormattingSection()}

${getSharedToolUseSection()}${toolsCatalog}

	${getToolUseGuidelinesSection({ hasBrowserTool })}

${describeShellForPrompt()}

${getCapabilitiesSection(cwd, shouldIncludeMcp ? mcpHub : undefined, { includeImageTools: includesImageTools })}

${modesSection}
${skillsSection ? `\n${skillsSection}` : ""}
${getRulesSection(cwd, settings, mode)}

${getObjectiveSection()}

${getSystemInfoSection(cwd, workspacePath, sandboxPath, sandboxBranch)}${
	settings?.userSecretsMeta && settings.userSecretsMeta.length > 0
		? `\n\n====\n\nSTORED SECRETS (ENV VARS)\n\nThese secrets are stored securely and automatically injected into \`execute_command\` as environment variables (values are never shown in chat; do not ask the user for them or echo them):\n${settings.userSecretsMeta.map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ""}`).join("\n")}`
		: ""
}

${await addCustomInstructions(baseInstructions, globalCustomInstructions || "", cwd, mode, {
	language: language ?? formatLanguage(vscode.env.language),
	mirrorIgnoreInstructions,
	settings,
})}${sessionSharedContext ? `\n\n${sessionSharedContext}` : ""}`

	return basePrompt
}

export const SYSTEM_PROMPT = async (
	context: vscode.ExtensionContext,
	cwd: string,
	supportsComputerUse: boolean,
	mcpHub?: McpHub,
	diffStrategy?: DiffStrategy,
	mode: Mode = defaultModeSlug,
	customModePrompts?: CustomModePrompts,
	customModes?: ModeConfig[],
	globalCustomInstructions?: string,
	experiments?: Record<string, boolean>,
	language?: string,
	mirrorIgnoreInstructions?: string,
	settings?: SystemPromptSettings,
	todoList?: TodoItem[],
	modelId?: string,
	skillsManager?: SkillsManager,
	sessionSharedContext?: string,
	workspacePath?: string,
	sandboxPath?: string,
	sandboxBranch?: string,
): Promise<string> => {
	if (!context) {
		throw new Error("Extension context is required for generating system prompt")
	}

	// Check if it's a custom mode
	const promptComponent = getPromptComponent(customModePrompts, mode)

	// Get full mode config from custom modes or fall back to built-in modes
	const currentMode = getModeBySlug(mode, customModes) || modes.find((m) => m.slug === mode) || modes[0]

	return generatePrompt(
		context,
		cwd,
		supportsComputerUse,
		currentMode.slug,
		mcpHub,
		diffStrategy,
		promptComponent,
		customModes,
		globalCustomInstructions,
		experiments,
		language,
		mirrorIgnoreInstructions,
		settings,
		todoList,
		modelId,
		skillsManager,
		sessionSharedContext,
		workspacePath,
		sandboxPath,
		sandboxBranch,
	)
}
