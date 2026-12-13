export interface ToolUseGuidelinesOptions {
	/**
	 * True when the active mode includes the `browser` group, so the browser tools
	 * actually exist. Defaults to true for callers that do not know the mode; the
	 * system prompt always passes the real value, which keeps non-browser modes from
	 * being told to call tools they cannot use.
	 */
	hasBrowserTool?: boolean
}

export function getToolUseGuidelinesSection(options: ToolUseGuidelinesOptions = {}): string {
	const hasBrowserTool = options.hasBrowserTool ?? true

	const browserBullet = hasBrowserTool
		? `\n- Browser verification: after UI/frontend changes, use \`browser_snapshot\` and \`browser_actions\` for representative real user flows, including empty, success, and error states; reserve \`browser_screenshot\` for visual layout checks.`
		: ""

	return `## Tool Selection Guidelines
- Read code: \`read_file\` | Search code: \`search_files\` or \`codebase_search\`
- Truncated files: when \`read_file\` indicates output is truncated, call \`read_file\` with \`offset\` set to the next line number to read remaining parts.
- Truncated terminal output: copy the exact numeric Artifact ID shown in command output into \`read_command_output\`; never invent an ID from the command or test name.
- Edit code: \`apply_diff\` | Create file: \`write_to_file\` | Shell command: \`execute_command\`
- Non-interactive execution: pass the CLI's own non-interactive flags, and disable any interactive progress spinner (e.g. '--progress=plain' for 'docker compose'), so nothing blocks waiting for a TTY.
- Destructive commands always require explicit user confirmation, even in autonomous mode. Never assume a command is safe because it looks equivalent to an approved one.
- Long commands: never pipe a long-running command into \`tail\`/\`head\` (it buffers everything and hides the exit code). Redirect to a file and read it with \`read_command_output\`.
- Web info: \`web_search\`, \`docs_search\`, \`package_search\`, \`github_search\`, or \`read_url\` | List files: \`list_files\`
- Refresh context: \`get_workspace_file_tree\`, \`get_workspace_pulse\`, \`get_git_status\`${browserBullet}
- Session shared context: use \`read_session_context\` to pull sibling-tab awareness, shared knowledge notes, and user-curated session notes on demand

## Batching Rules
- Independent read-only calls (\`read_file\`, \`search_files\`, \`list_files\`, context retrieval tools) should be batched in parallel in a single turn whenever inspecting multiple files or searching across locations.
- Parallel writes are safe only when the target paths are distinct and no running command can modify them. Treat verification, build, format, migration, and generation commands as potential writers unless proven read-only; wait for background command callbacks before editing any file they could touch. Never batch or overlap two operations that could write the same file.
- Build verification scripts in a unique temporary path or a dedicated test file; never place verification-script content in a production/source path. Before restoring any file with Git, inspect its diff and preserve pre-existing user changes; never use checkout/reset/restore to discard a file blindly.
- Flow-terminating tools (\`attempt_completion\`, \`switch_mode\`, \`new_task\`) must NEVER be batched.`
}
