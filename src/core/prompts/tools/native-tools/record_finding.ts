import type OpenAI from "openai"

const RECORD_FINDING_DESCRIPTION = `Record a fact you have established so you never have to re-derive it. The finding is injected into every subsequent turn under "FINDINGS (already established — do not re-derive)".

Use this whenever you conclude something that took real work to determine: a root cause, a file's structure, a decision and its reason, a measured number, or a location you will need again.

Rules:
- One fact per call. Keep it short (one or two sentences).
- Use a stable, descriptive key. Re-recording the same key replaces the text instead of duplicating.
- Record the conclusion, not the exploration that led to it.
- Do not record things that are trivially re-readable (e.g. "the file exists").

Example:
{ "key": "customer-login-root-cause", "text": "POST /org/customers never sets customers.user_id, so portal login can never succeed for org-created customers." }

Example:
{ "key": "workouts-file-map", "text": "Workouts.tsx: AssignWorkoutModal at L341, ExerciseCard at L563, list state at L120." }`

const KEY_PARAMETER_DESCRIPTION = `Stable, descriptive identifier for this fact, e.g. "customer-login-root-cause". Re-using a key replaces the existing finding.`

const TEXT_PARAMETER_DESCRIPTION = `The fact itself, one or two sentences. Record the conclusion, not the exploration.`

export default {
	type: "function",
	function: {
		name: "record_finding",
		description: RECORD_FINDING_DESCRIPTION,
		strict: true,
		parameters: {
			type: "object",
			properties: {
				key: {
					type: "string",
					description: KEY_PARAMETER_DESCRIPTION,
				},
				text: {
					type: "string",
					description: TEXT_PARAMETER_DESCRIPTION,
				},
			},
			required: ["key", "text"],
			additionalProperties: false,
		},
	},
} satisfies OpenAI.Chat.ChatCompletionTool
