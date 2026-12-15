import type OpenAI from "openai"

const SKILL_DESCRIPTION = `Load a skill from AVAILABLE SKILLS by name. Returns a concise summary and heading index by default to save tokens; pass section to read a specific section or full: true for the complete body. Use proactively whenever a skill's domain, workflow, or checklist fits the task.`

const SKILL_PARAMETER_DESCRIPTION = `Exact skill name from <available_skills>.`

const ARGS_PARAMETER_DESCRIPTION = `Optional context or arguments for the skill (pass null if none).`

const SECTION_PARAMETER_DESCRIPTION = `Optional heading/section name to load from the skill (pass null for summary).`

const FULL_PARAMETER_DESCRIPTION = `Pass true to load the full skill body instead of summary; otherwise false or null.`

export default {
	type: "function",
	function: {
		name: "skill",
		description: SKILL_DESCRIPTION,
		strict: true,
		parameters: {
			type: "object",
			properties: {
				skill: {
					type: "string",
					description: SKILL_PARAMETER_DESCRIPTION,
				},
				args: {
					type: ["string", "null"],
					description: ARGS_PARAMETER_DESCRIPTION,
				},
				section: {
					type: ["string", "null"],
					description: SECTION_PARAMETER_DESCRIPTION,
				},
				full: {
					type: ["boolean", "null"],
					description: FULL_PARAMETER_DESCRIPTION,
				},
			},
			required: ["skill", "args", "section", "full"],
			additionalProperties: false,
		},
	},
} satisfies OpenAI.Chat.ChatCompletionTool
