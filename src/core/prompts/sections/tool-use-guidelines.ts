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
		? `\n- Browser verification: after UI changes use \`browser_snapshot\` and \`browser_actions\` for representative real user flows (empty, success, error); reserve \`browser_screenshot\` for visual layout checks.`
		: ""

	return `## Tool Selection Guidelines
- Read: \`read_file\` | Symbols: \`code_graph\` | Search: \`search_files\`/\`codebase_search\` | Edit: \`apply_diff\` | Create: \`write_to_file\` | Shell: \`execute_command\`
- Search: concrete identifiers/\`code_graph\`; word boundaries (\`\\bword\\b\`) for short words. Check local conventions first.
- Act decisively: keep thinking brief; edit/check once evidence suffices.
- Batch independent reads/searches/edits; never call \`update_todo_list\` alone — always piggyback it on the next call.
- Truncated file: \`read_file\` with \`offset\`. Truncated output: \`read_command_output\` with Artifact ID.
- Non-interactive flags, no spinners (e.g. \`--progress=plain\`). Confirm destructive commands first.
- Long commands: no \`| tail\`/\`| head\`; run directly and use \`read_command_output\`.
- Verify once with cheapest check (if \`build\` runs \`tsc\`, skip separate \`typecheck\`). Stop retrying blocked env workarounds after 2 failures. Clean up temp artifacts.
- Web: \`web_search\`, \`docs_search\`, \`package_search\`, \`github_search\`, \`read_url\` | List: \`list_files\`
- Context: \`get_workspace_file_tree\`, \`get_workspace_pulse\`, \`get_git_status\`${browserBullet}

## Batching Rules
- Batch independent reads in parallel. Batch independent edits to distinct files; combine edits to the same file into one call. Never write paths a running command can touch.
- Verification scripts go in temp/test files. Inspect git diff before restoring files.
- Never batch flow-terminating tools (\`attempt_completion\`, \`switch_mode\`, \`new_task\`).`
}
