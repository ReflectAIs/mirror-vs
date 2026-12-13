/**
 * Policy block messaging.
 *
 * A harness that refuses a command without saying what to do next invites the model
 * to rephrase the same intent until something slips through. Every block message
 * therefore (a) states that it is a policy block, (b) tells the model not to try
 * variants, and (c) offers the two legitimate exits: ask the user, or stop.
 *
 * Repeated blocks of the same intent are counted so the escalation can state the
 * count objectively instead of relying on the model to notice the loop.
 */

import { normalizeSubCommand, splitSubCommands } from "../tools/riskyCommandClassifier"

/** Appended to every policy block message. */
export const POLICY_BLOCK_GUIDANCE = "Blocked by policy. Do not try variants of this command. Ask the user or stop."

/** Same-intent blocks needed before an explicit escalation line is added. */
export const POLICY_REPEAT_ESCALATION_THRESHOLD = 3

export interface BlockedIntentState {
	intent: string
	count: number
	firstAt: number
	lastAt: number
}

/**
 * Coarse, stable intent key for a command: verb plus first non-flag argument,
 * ignoring wrappers and environment assignments. `sudo git push upstream main` and
 * `git push --force upstream main` share the key `git push`.
 */
export function intentKeyForCommand(command: string): string {
	const first = splitSubCommands(command)[0] ?? command
	const normalized = normalizeSubCommand(first)
	const tokens = normalized.split(/\s+/).filter(Boolean)
	const verb = (tokens[0] ?? "").split(/[\\/]/).pop() ?? ""
	const second = tokens.slice(1).find((token) => !token.startsWith("-")) ?? ""
	const key = [verb, second].filter(Boolean).join(" ").toLowerCase().trim()
	return key || "unknown"
}

/** Record one block for an intent. Returns the new state and whether to escalate. */
export function noteBlockedIntent(
	previous: BlockedIntentState | undefined,
	intent: string,
	now: number = Date.now(),
): { state: BlockedIntentState; escalated: boolean } {
	const count = (previous && previous.intent === intent ? previous.count : 0) + 1
	const state: BlockedIntentState = {
		intent,
		count,
		firstAt: previous && previous.intent === intent ? previous.firstAt : now,
		lastAt: now,
	}
	return { state, escalated: count >= POLICY_REPEAT_ESCALATION_THRESHOLD }
}

/** Build the full tool-result message for a blocked command. */
export function formatPolicyBlockMessage(violation: string, state?: BlockedIntentState): string {
	const lines = [violation.trim(), "", POLICY_BLOCK_GUIDANCE]
	if (state && state.count > 1) {
		lines.push(
			state.count >= POLICY_REPEAT_ESCALATION_THRESHOLD
				? `Same blocked action attempted ${state.count} times. Repeating it will not change the outcome. Stop and ask the user.`
				: `Same blocked action attempted ${state.count} times.`,
		)
	}
	return lines.join("\n")
}
