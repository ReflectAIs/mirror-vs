import type OpenAI from "openai"

const SLEEP_DESCRIPTION = `Pause once so a background process can make progress.
Use this tool when you have started a background terminal command, dev server, build, or long-running process and need to give it a short, bounded head start. This is the \`sleep\` TOOL — never use the shell command \`sleep 5\` or an \`echo\` loop inside \`execute_command\`.
Make at most ONE call per wait. Do not call it repeatedly to poll: the terminal callback and the 90-second progress notice tell you when the process finishes, so end your turn instead of looping.

Parameters:
- seconds: (optional) Number of seconds to pause (between 1 and 300). Defaults to 5.
- reason: (optional) Explanation of what background process or event you are waiting for.

Example:
{ "seconds": 10, "reason": "Waiting for frontend dev server to compile bundle" }`

export default {
	type: "function",
	function: {
		name: "sleep",
		description: SLEEP_DESCRIPTION,
		strict: true,
		parameters: {
			type: "object",
			properties: {
				seconds: {
					type: ["number", "null"],
					description: "The number of seconds to pause (1-300). Defaults to 5.",
				},
				reason: {
					type: ["string", "null"],
					description: "Optional description of what you are waiting for.",
				},
			},
			required: ["seconds", "reason"],
			additionalProperties: false,
		},
	},
} satisfies OpenAI.Chat.ChatCompletionTool
