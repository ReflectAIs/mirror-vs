/**
 * Per-model capability profiles.
 *
 * Small and large models need different harness behaviour: a weak model benefits
 * from one command per call and stricter validation, while a strong model is slowed
 * down by the same restrictions. Profiles are user-editable and keyed by model id;
 * nothing here names a specific model.
 *
 * Resolution order: exact model id, then longest matching id prefix, then defaults.
 */

import { classifyRiskyCommand } from "../tools/riskyCommandClassifier"

export type ValidationStrictness = "lenient" | "standard" | "strict"
export type PromptVerbosity = "concise" | "normal" | "detailed"

export interface ModelCapabilityProfile {
	/** How many shell commands the model is trusted to compose in one call. */
	commandBatchSize?: number
	/** How much optional prompt material the model receives. */
	promptVerbosity?: PromptVerbosity
	/** How much pre-execution validation is applied. */
	validationStrictness?: ValidationStrictness
	/** How many corrective nudges are allowed before the harness stops retrying. */
	retryBudget?: number
	/** Inline output cap in bytes for command results. */
	outputCapBytes?: number
}

export type ModelCapabilityProfiles = Record<string, ModelCapabilityProfile>

export const DEFAULT_MODEL_CAPABILITY_PROFILE: Required<ModelCapabilityProfile> = {
	commandBatchSize: 1,
	promptVerbosity: "normal",
	validationStrictness: "standard",
	retryBudget: 3,
	outputCapBytes: 12_000,
}

function pickString<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
	return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined
}

function pickNumber(value: unknown, min: number): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= min ? value : undefined
}

/** Find the profile for a model id: exact match, then longest prefix match. */
export function findCapabilityProfile(
	modelId: string | undefined,
	profiles: ModelCapabilityProfiles | undefined,
): ModelCapabilityProfile | undefined {
	if (!modelId || !profiles) return undefined
	if (profiles[modelId]) return profiles[modelId]

	let best: ModelCapabilityProfile | undefined
	let bestLength = -1
	for (const [key, profile] of Object.entries(profiles)) {
		if (!key) continue
		if (modelId.startsWith(key) && key.length > bestLength) {
			best = profile
			bestLength = key.length
		}
	}
	return best
}

/** Resolve a complete, validated profile for a model. */
export function resolveCapabilityProfile(
	modelId: string | undefined,
	profiles: ModelCapabilityProfiles | undefined,
): Required<ModelCapabilityProfile> {
	const raw = findCapabilityProfile(modelId, profiles) ?? {}
	return {
		commandBatchSize: pickNumber(raw.commandBatchSize, 1) ?? DEFAULT_MODEL_CAPABILITY_PROFILE.commandBatchSize,
		promptVerbosity:
			pickString(raw.promptVerbosity, ["concise", "normal", "detailed"] as const) ??
			DEFAULT_MODEL_CAPABILITY_PROFILE.promptVerbosity,
		validationStrictness:
			pickString(raw.validationStrictness, ["lenient", "standard", "strict"] as const) ??
			DEFAULT_MODEL_CAPABILITY_PROFILE.validationStrictness,
		retryBudget: pickNumber(raw.retryBudget, 0) ?? DEFAULT_MODEL_CAPABILITY_PROFILE.retryBudget,
		outputCapBytes: pickNumber(raw.outputCapBytes, 1_000) ?? DEFAULT_MODEL_CAPABILITY_PROFILE.outputCapBytes,
	}
}

/** Count top-level sub-commands in a compound shell command. */
export function countSubCommands(command: string): number {
	return command
		.split(/&&|\|\||;|\n/)
		.map((part) => part.trim())
		.filter(Boolean).length
}

/**
 * True when this profile requires the command to be split into separate calls.
 *
 * Only applies under `strict` validation, and only when the command both chains
 * several sub-commands and includes a risky one — plenty of trivial chains are fine.
 */
export function requiresSplitCommand(command: string, profile: Required<ModelCapabilityProfile>): boolean {
	if (profile.validationStrictness !== "strict") return false
	if (profile.commandBatchSize > 1) return false
	if (countSubCommands(command) <= profile.commandBatchSize) return false
	return classifyRiskyCommand(command).risky
}

/** Message returned when a command must be split. */
export function formatSplitCommandMessage(command: string, profile: Required<ModelCapabilityProfile>): string {
	const parts = countSubCommands(command)
	return [
		`Command was not executed: the capability profile for this model requires one command per call and this command chains ${parts}.`,
		"",
		`Split it into ${parts} separate calls: run each sub-command on its own so each result can be checked before the next one runs.`,
		"Nothing ran.",
	].join("\n")
}
