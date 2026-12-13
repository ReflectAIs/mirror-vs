import type OpenAI from "openai"

const EXECUTE_COMMAND_DESCRIPTION = `Execute a CLI command. Tailor commands to the user's system and explain what each does. Use shell chaining syntax; prefer complex CLI commands over scripts. Use relative paths. Always use non-interactive flags (e.g. -y, --no-input, and '--non-interactive' for Firebase CLI commands such as 'firebase deploy --non-interactive') and pass '--progress=plain' with 'docker compose' commands to prevent interactive prompts or TTY progress spinners from hanging. When running commands that might run long (such as large package installs, compilation, test suites, multi-step operations, or downloads), keep or enable a progress indicator, step log, or progress bar so the user can see what is happening in the terminal; this progress output is purely informational for the user and must not interfere with exit codes or automated background completion callbacks. Continuous execution logs are saved to disk for every terminal run. If you need to read one, copy its exact numeric Artifact ID from that command output; never invent an ID from the command or test name. When executing long-running commands, dev servers, or builds, provide a timeout parameter (in seconds) to transition them to background execution. Once a command transitions to the background: (1) If you have other independent tasks, proceed immediately without waiting; (2) If you have no other work to do, end your turn peacefully. Do NOT poll with sleep, echo, or read_command_output; the terminal callback will automatically wake you up with a notification when the background command finishes. When a background process finishes, you will receive an automated '[Terminal Callback: Background process for '<command>' finished...]' system notification with its exit status and output. You MUST review the exit status and output, and immediately proceed with the next steps of your task or conclude with attempt_completion. If the command continues running, a fallback notice is delivered every 90 seconds (1.5 minutes) with elapsed duration, line count, and recent output so you can inform the user of progress. If a command fails due to missing authentication or interactive credentials, do not repeatedly retry it—diagnose or inform the user.

Params: command (required), cwd (optional), timeout (optional, in seconds — for long-running processes like dev servers or builds).

Example: { "command": "npm run dev", "cwd": null, "timeout": 5 }`

const COMMAND_PARAMETER_DESCRIPTION = `Shell command to execute`

const CWD_PARAMETER_DESCRIPTION = `Optional working directory, relative or absolute`

const TIMEOUT_PARAMETER_DESCRIPTION = `Timeout in seconds. The command moves to background after timeout and will automatically notify and wake you up upon completion, with periodic 90s fallback progress notices. Continuous logs are saved to disk; copy the exact numeric Artifact ID from the command output if you need to read one.`

export default {
	type: "function",
	function: {
		name: "execute_command",
		description: EXECUTE_COMMAND_DESCRIPTION,
		strict: true,
		parameters: {
			type: "object",
			properties: {
				command: {
					type: "string",
					description: COMMAND_PARAMETER_DESCRIPTION,
				},
				cwd: {
					type: ["string", "null"],
					description: CWD_PARAMETER_DESCRIPTION,
				},
				timeout: {
					type: ["number", "null"],
					description: TIMEOUT_PARAMETER_DESCRIPTION,
				},
			},
			required: ["command", "cwd", "timeout"],
			additionalProperties: false,
		},
	},
} satisfies OpenAI.Chat.ChatCompletionTool
