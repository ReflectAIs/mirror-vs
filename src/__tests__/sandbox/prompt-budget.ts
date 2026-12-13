/**
 * Prompt budget meter (test-only).
 *
 * The harness pays for the system prompt on *every* turn, so a regression of a few
 * hundred characters is a permanent tax. This module composes the same sections the
 * real prompt builder uses (`src/core/prompts/system.ts`) and returns a per-section
 * breakdown so tests can assert budgets and so before/after numbers are verifiable
 * instead of guessed.
 *
 * Deliberately avoids `getModesSection`/`getSkillsSection`, which need a real
 * `ExtensionContext`/`SkillsManager`. The pure `formatModesSection` formatter is used
 * instead, so mode-block growth is still measured.
 */

import type { ModeConfig } from "@mirror-vs/types"

import {
	getCapabilitiesSection,
	getObjectiveSection,
	getRulesSection,
	getSharedToolUseSection,
	getSystemInfoSection,
	getToolUseGuidelinesSection,
	markdownFormattingSection,
} from "../../core/prompts/sections"
import { formatModesSection } from "../../core/prompts/sections/modes"
import { modes as defaultModes } from "../../shared/modes"

export interface SectionMeasurement {
	/** Character count of the section text. */
	chars: number
	/** Estimated tokens (~4 chars/token). Cheap and deterministic, good enough for budgets. */
	tokens: number
}

export interface PromptBudget {
	cwd: string
	mode: string
	/** Section name -> measurement, in prompt order. */
	sections: Record<string, SectionMeasurement>
	/** Sum of all measured sections. */
	total: SectionMeasurement
	/** The concatenated text, so tests can lint it for task bias. */
	text: string
}

/** Characters-per-token approximation. Deliberately conservative for budget tests. */
export const CHARS_PER_TOKEN = 4

export function measureText(text: string): SectionMeasurement {
	const chars = text.length
	return { chars, tokens: Math.ceil(chars / CHARS_PER_TOKEN) }
}

export interface CollectPromptBudgetOptions {
	cwd?: string
	mode?: string
	/** Override the mode list (defaults to the built-in modes). */
	allModes?: ModeConfig[]
	/** Optional pre-rendered skills block, since it needs a SkillsManager. */
	skillsSection?: string
	/** Advertise browser tools (defaults to true, the worst-case budget). */
	hasBrowserTool?: boolean
}

/**
 * Build the fixed portion of the system prompt and measure it section by section.
 *
 * The order matches `generatePrompt` in `src/core/prompts/system.ts` so the section
 * names line up with the real prompt.
 */
export function collectPromptBudget(options: CollectPromptBudgetOptions = {}): PromptBudget {
	const cwd = options.cwd ?? "/workspace/project"
	const mode = options.mode ?? "code"
	const allModes = options.allModes ?? (defaultModes as ModeConfig[])

	const ordered: Array<[string, string]> = [
		["markdownFormatting", markdownFormattingSection()],
		["toolUse", getSharedToolUseSection()],
		["toolUseGuidelines", getToolUseGuidelinesSection({ hasBrowserTool: options.hasBrowserTool })],
		["capabilities", getCapabilitiesSection(cwd)],
		["modes", formatModesSection(allModes)],
		["rules", getRulesSection(cwd, undefined, mode)],
		["objective", getObjectiveSection()],
		["systemInfo", getSystemInfoSection(cwd)],
	]

	if (options.skillsSection) {
		// Inserted before rules, matching the real prompt order.
		ordered.splice(5, 0, ["skills", options.skillsSection])
	}

	const sections: Record<string, SectionMeasurement> = {}
	let totalChars = 0
	let text = ""

	for (const [name, sectionText] of ordered) {
		const measurement = measureText(sectionText)
		sections[name] = measurement
		totalChars += measurement.chars
		text += sectionText + "\n"
	}

	return {
		cwd,
		mode,
		sections,
		total: { chars: totalChars, tokens: Math.ceil(totalChars / CHARS_PER_TOKEN) },
		text,
	}
}

/** Rows of `name | chars | tokens`, sorted by cost descending. Handy for reports. */
export function budgetRows(budget: PromptBudget): Array<{ section: string; chars: number; tokens: number }> {
	return Object.entries(budget.sections)
		.map(([section, m]) => ({ section, chars: m.chars, tokens: m.tokens }))
		.sort((a, b) => b.chars - a.chars)
}

/** Per-section char delta between two measurements (negative = saved). */
export function diffBudgets(before: PromptBudget, after: PromptBudget): Record<string, number> {
	const deltas: Record<string, number> = {}
	const names = new Set([...Object.keys(before.sections), ...Object.keys(after.sections)])
	for (const name of names) {
		const b = before.sections[name]?.chars ?? 0
		const a = after.sections[name]?.chars ?? 0
		deltas[name] = a - b
	}
	return deltas
}
