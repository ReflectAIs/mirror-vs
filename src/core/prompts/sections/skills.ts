import type { SkillsManager } from "../../../services/skills/SkillsManager"

type SkillsManagerLike = Pick<SkillsManager, "getSkillsForMode">

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/\"/g, "&quot;")
		.replace(/'/g, "&apos;")
}

/**
 * Generate the skills section for the system prompt.
 * Only includes skills relevant to the current mode.
 * Format matches the modes section style.
 *
 * @param skillsManager - The SkillsManager instance
 * @param currentMode - The current mode slug (e.g., 'code', 'architect')
 */
export async function getSkillsSection(
	skillsManager: SkillsManagerLike | undefined,
	currentMode: string | undefined,
): Promise<string> {
	if (!skillsManager || !currentMode) return ""

	// Get skills filtered by current mode (with override resolution)
	const skills = skillsManager.getSkillsForMode(currentMode)
	if (skills.length === 0) return ""

	const skillsXml = skills
		.map((skill) => {
			const name = escapeXml(skill.name)
			const description = escapeXml(skill.description)
			return `  <skill><name>${name}</name><description>${description}</description></skill>`
		})
		.join("\n")

	return `====

AVAILABLE SKILLS

<available_skills>
${skillsXml}
</available_skills>

<skill_usage_rules>
- Before acting, scan <available_skills>. Whenever a skill's domain, workflow, or review/audit checklist specifically matches the request, load it first via the \`skill\` tool (you may load multiple complementary skills).
- Never load a new skill mid-task after you have already inspected the target files, unless you hit an unexpected domain.
- \`skill\` returns a concise summary + heading index by default to save tokens; pass \`section\` to load a specific section (or \`full: true\` only when needed). Read linked files only when required by the task.
- Verify local repository files/scripts before acting on skill examples, and never reload a skill already in this conversation.
</skill_usage_rules>
`
}
