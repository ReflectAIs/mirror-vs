/**
 * Second-review-pass policy for risky actions.
 *
 * The behaviour is a SETTING (off / ask / always) rather than hardcoded model names
 * or specific operations. Nothing here inspects a model id or names a product.
 */

import { classifyRiskyCommand, type RiskyCommandResult, type RiskyRuleOverrides } from "./riskyCommandClassifier"

/** How risky actions are reviewed before execution. */
export type ReviewPolicy = "off" | "ask" | "always"

export interface ReviewDecision {
	/** True when a review pass must run before execution. */
	requiresReview: boolean
	/** True when the user should be asked whether to review. */
	shouldAsk: boolean
	/** Reason, for logging and the UI. */
	reason: string
	/** The classification that triggered the decision. */
	classification: RiskyCommandResult
}

/**
 * Decide whether a command needs a review pass.
 *
 * - `off`    — never review (confirmation still happens via the risky-command gate).
 * - `ask`    — ask the user whether to run a review pass.
 * - `always` — always run a review pass for risky commands.
 */
export function decideReviewPolicy(
	command: string,
	policy: ReviewPolicy = "ask",
	overrides?: RiskyRuleOverrides,
): ReviewDecision {
	const classification = classifyRiskyCommand(command, overrides)

	if (!classification.risky) {
		return {
			requiresReview: false,
			shouldAsk: false,
			reason: "Command is not classified as risky.",
			classification,
		}
	}

	switch (policy) {
		case "off":
			return {
				requiresReview: false,
				shouldAsk: false,
				reason: "Review policy is off; relying on the confirmation gate only.",
				classification,
			}
		case "always":
			return {
				requiresReview: true,
				shouldAsk: false,
				reason: "Review policy is always; running a review pass for this risky command.",
				classification,
			}
		case "ask":
		default:
			return {
				requiresReview: false,
				shouldAsk: true,
				reason: "Review policy is ask; prompting the user whether to review this risky command.",
				classification,
			}
	}
}
