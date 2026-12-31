import type OpenAI from "openai"

const ATTEMPT_COMPLETION_DESCRIPTION = `Use this after completing the requested work and checking required results. Trust tool results delivered by the system; do not wait for the user to confirm routine tool success. If a required operation is still running, wait for its result. If blocked on user approval or missing information, ask instead. The user may send feedback or steering while work is active; incorporate it into the current task unless they clearly replace or cancel that task.

IMPORTANT: Emit NO prose or summary text alongside \`attempt_completion\` — put your entire final answer inside \`result\` only so the user does not see it duplicated.

Parameters:
- result: (required) The result of the task. Formulate this result in a way that is final and does not require further input from the user. Don't end your result with questions or offers for further assistance.

Example: Completing after updating CSS
{ "result": "I've updated the CSS to use flexbox layout for better responsiveness" }`

const RESULT_PARAMETER_DESCRIPTION = `Final result message to deliver to the user once the task is complete`

export default {
	type: "function",
	function: {
		name: "attempt_completion",
		description: ATTEMPT_COMPLETION_DESCRIPTION,
		strict: true,
		parameters: {
			type: "object",
			properties: {
				result: {
					type: "string",
					description: RESULT_PARAMETER_DESCRIPTION,
				},
			},
			required: ["result"],
			additionalProperties: false,
		},
	},
} satisfies OpenAI.Chat.ChatCompletionTool
