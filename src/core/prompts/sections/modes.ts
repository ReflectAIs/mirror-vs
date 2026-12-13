import * as vscode from "vscode"

import type { ModeConfig } from "@mirror-vs/types"

import { getAllModesWithPrompts } from "../../../shared/modes"
import { ensureSettingsDirectoryExists } from "../../../utils/globalContext"

/**
 * Pure formatter for the MODES prompt block.
 *
 * Kept separate from `getModesSection` so it can be measured by the prompt budget
 * tests without needing a real `ExtensionContext` or globalState.
 */
export function formatModesSection(allModes: ModeConfig[], currentMode?: string): string {
	return `====

MODES

- These are the currently available modes. The current mode includes its full guidance; use \`switch_mode\` to change.
${allModes
	.map((mode: ModeConfig) => {
		const summary = mode.roleDefinition.split(".")[0]
		if (mode.slug === currentMode) {
			// Full guidance only for the active mode; keeps the block small as modes grow.
			const guidance =
				mode.whenToUse && mode.whenToUse.trim() !== "" ? mode.whenToUse.replace(/\n/g, "\n    ") : summary
			return `  * "${mode.name}" mode (${mode.slug}) - ${guidance} (current mode)`
		}
		return `  * "${mode.name}" mode (${mode.slug}) - ${summary}`
	})
	.join("\n")}`
}

export async function getModesSection(context: vscode.ExtensionContext, currentMode?: string): Promise<string> {
	// Make sure path gets created
	await ensureSettingsDirectoryExists(context)

	// Get all modes with their overrides from extension state
	const allModes = await getAllModesWithPrompts(context)

	return formatModesSection(allModes, currentMode)
}
