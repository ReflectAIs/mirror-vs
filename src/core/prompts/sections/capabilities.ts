import { McpHub } from "../../../services/mcp/McpHub"

export function getCapabilitiesSection(
	cwd: string,
	mcpHub?: McpHub,
	options?: { includeImageTools?: boolean },
): string {
	const imageBullet =
		options?.includeImageTools === false
			? ""
			: `\n- \`generate_image\`: create or edit images, or generate audio. See the tool schema for parameters.`
	return `====

CAPABILITIES

- Tools for CLI commands, file listing, regex search, read/write files, and follow-up questions.${imageBullet}
- \`environment_details\` provides workspace context at '${cwd}'. Use \`get_workspace_file_tree\` for full tree refresh, \`get_workspace_pulse\` for project health, and \`get_git_status\` for detailed git status when needed.
- \`read_session_context\` retrieves shared selective context between tabs in your current session (sibling awareness, auto-extracted knowledge, user notes).
- Commands run in the user's VSCode terminal — prefer complex CLI commands over scripts.${
		mcpHub
			? `
- You have access to MCP servers that may provide additional tools and resources.
`
			: ""
	}`
}
