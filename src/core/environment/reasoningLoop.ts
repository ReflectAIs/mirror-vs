/**
 * Cross-turn reasoning-loop detection.
 *
 * The per-stream repetition check in TaskMainLoop only sees one response at a time.
 * Weak models can spend a dozen turns re-deriving the same conclusion ("X already
 * implements Y, but maybe it is broken…") with slightly different wording each time,
 * burning a full round-trip and thousands of reasoning tokens per turn.
 *
 * This module fingerprints the *claim* in a turn's reasoning (language-agnostic:
 * word tokens, no repo/file names, no task rules) and counts consecutive turns that
 * repeat the same claim without making progress. The caller gets an objective count
 * it can surface once as an escalation line. Nothing here knows about any task,
 * language, file, or tool-specific pattern.
 */

const STOP_WORDS = new Set([
	"a",
	"an",
	"and",
	"are",
	"as",
	"at",
	"be",
	"but",
	"by",
	"can",
	"do",
	"does",
	"for",
	"from",
	"has",
	"have",
	"if",
	"in",
	"is",
	"it",
	"its",
	"let",
	"maybe",
	"me",
	"my",
	"no",
	"not",
	"of",
	"on",
	"or",
	"our",
	"so",
	"that",
	"the",
	"their",
	"then",
	"there",
	"this",
	"to",
	"up",
	"was",
	"we",
	"were",
	"what",
	"when",
	"which",
	"why",
	"will",
	"with",
	"would",
	"you",
	"your",
])

/** Generic unit tokens that carry no topical signal across languages/frameworks. */
const UNIT_TOKENS = new Set(["px", "em", "rem", "ms", "sec", "min", "deg", "vh", "vw"])

/** Normalize prose into a comparable set of content words. */
export function reasoningFingerprint(text: string): Set<string> {
	const words = String(text ?? "")
		.toLowerCase()
		.replace(/[`*_#>~|\[\](){}"':;,.!?/<>=+\-\\]/g, " ")
		.split(/\s+/)
		.filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !STOP_WORDS.has(word) && !UNIT_TOKENS.has(word))
	// The recurring *claim* is made of the words the model stresses by repeating them
	// within one turn ("already implements marquee … maybe broken … maybe broken").
	const counts = new Map<string, number>()
	for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
	return new Set([...counts.entries()].filter(([, count]) => count >= 2).map(([word]) => word))
}

/** Overlap of two fingerprints (0..1). Stable across paraphrases, unlike exact equality. */
export function reasoningOverlap(a: Set<string>, b: Set<string>): number {
	if (!a.size || !b.size) return 0
	let shared = 0
	for (const word of a) if (b.has(word)) shared++
	return shared / (a.size + b.size - shared)
}

export interface ReasoningLoopState {
	/** Fingerprint from the previous reasoning turn. */
	fingerprint: Set<string>
	/** Consecutive turns with a substantially overlapping claim. */
	count: number
	/** Reasoning characters seen in the current turn. */
	chars: number
	/** Whether the escalation has already been emitted for this streak. */
	announced: boolean
}

export const EMPTY_REASONING_LOOP_STATE: ReasoningLoopState = {
	fingerprint: new Set(),
	count: 0,
	chars: 0,
	announced: false,
}

/**
 * A single turn's reasoning this large is pathological regardless of topic: it is
 * deliberation that should have become an action. Escalate immediately instead of
 * waiting for three similar turns, by which time the tokens are already spent.
 */
export const REASONING_SIZE_ESCALATION_CHARS = 2200

/** Consecutive same-claim reasoning turns before escalation. */
export const REASONING_LOOP_THRESHOLD = 3

/** Overlap needed for two consecutive turns to count as re-deriving the same claim. */
export const REASONING_SIMILARITY_THRESHOLD = 0.25

/**
 * Record one turn's reasoning. Any edit/progress signal resets the streak: a model
 * that has started changing files is no longer stuck in analysis.
 */
export function trackReasoningTurn(
	previous: ReasoningLoopState | undefined,
	reasoningText: string,
	options: { madeProgress?: boolean } = {},
): ReasoningLoopState {
	const state = previous ?? EMPTY_REASONING_LOOP_STATE
	const fingerprint = reasoningFingerprint(reasoningText)
	const chars = reasoningText.length
	if (options.madeProgress) return EMPTY_REASONING_LOOP_STATE
	if (!fingerprint.size) {
		return { ...EMPTY_REASONING_LOOP_STATE, chars }
	}
	if (reasoningOverlap(fingerprint, state.fingerprint) >= REASONING_SIMILARITY_THRESHOLD) {
		return { fingerprint, count: state.count + 1, chars, announced: state.announced }
	}
	return { fingerprint, count: 1, chars, announced: false }
}

/**
 * Build a one-shot reminder for pathological reasoning.
 * Both lines are emitted at most once per streak: v3 re-fired the size line on every
 * oversized turn and regressed (marquee 10t/95k complete → 16t/185k incomplete) —
 * repeating the same reminder becomes tokens the model argues with instead of acting on.
 */
export function buildReasoningLoopReminder(state: ReasoningLoopState | undefined): string {
	if (!state || state.announced) return ""
	if (state.chars >= REASONING_SIZE_ESCALATION_CHARS) {
		return (
			`THINKING BLOAT — ${state.chars} reasoning characters in one turn. Stop deliberating. ` +
			`State the decision in one sentence and take the next concrete step (edit, test, or attempt_completion).`
		)
	}
	if (state.count < REASONING_LOOP_THRESHOLD) return ""
	return (
		`THINKING LOOP — the last ${state.count} turns repeated the same conclusion without acting. ` +
		`Stop re-deriving it. State the decision in one sentence and take the next concrete step (edit, test, or attempt_completion).`
	)
}
