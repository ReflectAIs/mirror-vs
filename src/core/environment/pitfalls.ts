/**
 * Pitfalls scratchpad.
 *
 * Findings are facts the model established (see `findings.ts`). Pitfalls are the
 * complement: attempts that already failed, commands the harness refused, and
 * tools that do not work in this workspace. Keeping them in a separate, very short
 * list stops the model from repeating a failing approach while keeping the facts
 * section clean.
 *
 * The list is capped and deduplicated by key, and only rendered when it changed, so
 * a well-behaved task pays nothing for it.
 */

export interface Pitfall {
	/** Stable identity: tool name plus a short failure signature. */
	key: string
	/** One short line describing what does not work. */
	text: string
	/** How many times the same pitfall was recorded. */
	count: number
	lastAt: number
}

const MAX_PITFALLS = 6
const MAX_TEXT_CHARS = 200

/** First non-empty line, trimmed and bounded, so entries stay one line. */
export function normalizePitfallText(text: string): string {
	const line = text
		.split(/\r?\n/)
		.map((part) => part.trim())
		.find((part) => part.length > 0)
	if (!line) return ""
	const collapsed = line.replace(/\s+/g, " ")
	return collapsed.length > MAX_TEXT_CHARS ? `${collapsed.slice(0, MAX_TEXT_CHARS - 1)}…` : collapsed
}

/** Record (or bump) a pitfall. Returns a new list; never mutates the input. */
export function recordPitfall(
	list: Pitfall[] | undefined,
	key: string,
	text: string,
	now: number = Date.now(),
): Pitfall[] {
	const current = list ?? []
	const normalizedKey = key.trim().toLowerCase()
	if (!normalizedKey) return current

	const cleaned = normalizePitfallText(text)
	// A failure with no message still carries information: remember that it failed.
	const fallback = "previous attempt failed"
	const body = cleaned || fallback

	const existing = current.find((entry) => entry.key === normalizedKey)
	const without = current.filter((entry) => entry.key !== normalizedKey)
	const entry: Pitfall = {
		key: normalizedKey,
		text: body,
		count: (existing?.count ?? 0) + 1,
		lastAt: now,
	}

	return [...without, entry].slice(-MAX_PITFALLS)
}

/** Stable fingerprint so unchanged lists are not re-sent. */
export function pitfallsFingerprint(list: Pitfall[] | undefined): string {
	if (!list || list.length === 0) return ""
	return list.map((entry) => `${entry.key}:${entry.count}:${entry.text}`).join("|")
}

/** Render the pitfall section, or an empty string when there is nothing to show. */
export function formatPitfalls(list: Pitfall[] | undefined): string {
	if (!list || list.length === 0) return ""
	const rows = list.map((entry) => `- ${entry.text}${entry.count > 1 ? ` (x${entry.count})` : ""}`)
	return `\n\n# Pitfalls (already failed — do not repeat)\n${rows.join("\n")}`
}
