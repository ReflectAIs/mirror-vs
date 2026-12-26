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
- Read code: \`read_file\` | Search code: \`search_files\`/\`codebase_search\` | Edit code: \`apply_diff\` | Create: \`write_to_file\` | Shell: \`execute_command\`
- Search: prefer concrete identifiers over broad tokens.
- Local first: check repo conventions before external docs.
- Batch independent reads/searches/edits; combine shell steps when safe.
- Piggyback \`update_todo_list\` onto the next substantive call.
- Truncated files: call \`read_file\` with \`offset\` for next lines.
- Truncated terminal output: copy the Artifact ID into \`read_command_output\`.
- Non-interactive execution: pass non-interactive flags; disable progress spinners (e.g. \`--progress=plain\`).
- Destructive commands always require explicit user confirmation, even autonomously.
- Long commands: never pipe a long-running command into \`tail\`/\`head\`; run it directly so output is captured automatically and use \`read_command_output\` with its Artifact ID.
- Verification budget: verify once with the cheapest check; if a workaround fails twice for environment reasons, stop iterating and report verified vs. unverified.
- Clean up temp verification artifacts (scratch scripts, test deps, preview servers).
- Web info: \`web_search\`, \`docs_search\`, \`package_search\`, \`github_search\`, \`read_url\` | List files: \`list_files\`
- Refresh context: \`get_workspace_file_tree\`, \`get_workspace_pulse\`, \`get_git_status\`${browserBullet}

## Batching Rules
- Independent read-only calls (\`read_file\`, \`search_files\`, \`list_files\`, context tools) should be batched in parallel in one turn.
- Parallel writes: batch independent edits to distinct files in one turn; combine multiple edits to the same file into one call. Never run writes on paths a running command can touch; wait for background callbacks first.
- Put verification scripts in a temp path or test file, never production. Before restoring a file with Git, inspect its diff and preserve pre-existing changes; never blindly checkout/reset/restore.
- Flow-terminating tools (\`attempt_completion\`, \`switch_mode\`, \`new_task\`) must NEVER be batched.`
}
