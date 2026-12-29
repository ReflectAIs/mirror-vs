/**
 * Helper to detect repetitive loops in streamed assistant messages.
 * Catches degenerative repetition loops from LLMs (such as DeepSeek on OpenRouter)
 * while strictly exempting markdown tables, table creation formatting (like '------'),
 * divider lines, and code blocks.
 */

export interface SentenceRepetitionResult {
	hasLoop: boolean
	repeatedContent?: string
	reason?: "consecutive_lines" | "consecutive_sentences" | "tail_cycle" | "low_diversity_tail" | "paraphrased_cycle"
}

/**
 * Checks whether a line is a markdown table row, ASCII table line, or separator/divider.
 * CRITICAL: These formatting lines MUST NEVER trigger repetition detection.
 */
export function isTableOrFormattingLine(line: string): boolean {
	const trimmed = line.trim()
	if (!trimmed) {
		return true
	}

	// 1. Markdown tables with pipe '|' (e.g. '| Col 1 | Col 2 |' or '|---|---|')
	if (trimmed.includes("|")) {
		return true
	}

	// 2. Lines consisting exclusively of table/border/divider/box-drawing characters:
	//    +, -, =, *, _, ~, #, :, spaces, tabs, and Unicode box-drawing characters
	if (/^[+\-|:=_~#*\s\u2500-\u257F\u2550-\u256C]+$/.test(trimmed)) {
		return true
	}

	// 3. Repeated divider lines such as "------", "======", "***", "___", "###"
	if (/^[-=*_~#]{2,}$/.test(trimmed)) {
		return true
	}

	// 4. Code block fence delimiters (``` or ~~~)
	if (/^[`~]{3,}/.test(trimmed)) {
		return true
	}

	return false
}

/**
 * Normalizes text for comparison by lowercasing, stripping punctuation,
 * and collapsing whitespace.
 */
export function normalizeSentence(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^\w\s]/g, "")
		.replace(/\s+/g, " ")
		.trim()
}

const MIN_SENTENCE_LENGTH = 20
const MIN_WORD_COUNT = 4

/**
 * Detects if the assistant message has entered a runaway repetition loop.
 *
 * @param text The full or tail of the assistant message streamed so far.
 * @returns SentenceRepetitionResult indicating if a loop was detected.
 */
export function detectSentenceRepetition(text: string): SentenceRepetitionResult {
	if (!text || text.length < 60) {
		return { hasLoop: false }
	}

	// Inspect the most recent portion (last 3000 chars) to keep detection fast and focused
	const splitOffset = text.length > 3000 ? text.length - 3000 : 0
	const inspectText = splitOffset > 0 ? text.slice(splitOffset) : text
	const lines = inspectText.split(/\r?\n/)

	// Determine whether we start inside a fenced code block if text was sliced
	let inCodeBlock = false
	if (splitOffset > 0) {
		for (const preLine of text.slice(0, splitOffset).split(/\r?\n/)) {
			if (/^[`~]{3,}/.test(preLine.trim())) {
				inCodeBlock = !inCodeBlock
			}
		}
	}

	// Strictly exempt fenced code blocks, markdown tables, and divider lines
	const proseLines: string[] = []
	for (const rawLine of lines) {
		if (/^[`~]{3,}/.test(rawLine.trim())) {
			inCodeBlock = !inCodeBlock
			continue
		}
		if (inCodeBlock || isTableOrFormattingLine(rawLine)) {
			continue
		}
		proseLines.push(rawLine)
	}

	// -------------------------------------------------------------
	// Check 1: Substantive Line Repetition (k=1 single, k=2 pair cycles)
	// -------------------------------------------------------------
	const substantiveLines: Array<{ raw: string; norm: string }> = []
	for (const rawLine of proseLines) {
		const trimmed = rawLine.trim()
		const words = trimmed.split(/\s+/).filter(Boolean)
		if (trimmed.length < MIN_SENTENCE_LENGTH || words.length < MIN_WORD_COUNT) {
			continue
		}
		substantiveLines.push({ raw: trimmed, norm: normalizeSentence(trimmed) })
	}

	// Check line cycles of length k=1 (identical line x3) or k=2 (line pair x3)
	for (let k = 1; k <= 2; k++) {
		if (substantiveLines.length >= 3 * k) {
			let isLineCycle = true
			const n = substantiveLines.length
			for (let i = 0; i < k; i++) {
				const l1 = substantiveLines[n - 3 * k + i].norm
				const l2 = substantiveLines[n - 2 * k + i].norm
				const l3 = substantiveLines[n - k + i].norm
				if (l1 !== l2 || l2 !== l3) {
					isLineCycle = false
					break
				}
			}
			if (isLineCycle) {
				return {
					hasLoop: true,
					repeatedContent: substantiveLines
						.slice(-k)
						.map((l) => l.raw)
						.join("\n"),
					reason: k === 1 ? "consecutive_lines" : "tail_cycle",
				}
			}
		}
	}

	// -------------------------------------------------------------
	// Check 2: Substantive Sentence Repetition (k=1, k=2, k=3 cycles)
	// Works across line boundaries or within single long lines
	// -------------------------------------------------------------
	const nonTableText = proseLines.join(" ")

	if (nonTableText.length >= 60) {
		const rawSentences = nonTableText.split(/(?<=[.!?])\s+/)
		const substantiveSentences: Array<{ raw: string; norm: string }> = []

		for (const rawSent of rawSentences) {
			if (isTableOrFormattingLine(rawSent)) {
				continue
			}
			const trimmed = rawSent.trim()
			const words = trimmed.split(/\s+/).filter(Boolean)
			if (trimmed.length < MIN_SENTENCE_LENGTH || words.length < MIN_WORD_COUNT) {
				continue
			}
			substantiveSentences.push({ raw: trimmed, norm: normalizeSentence(trimmed) })
		}

		// Check sentence cycles of length k=1, k=2, or k=3
		for (let k = 1; k <= 3; k++) {
			if (substantiveSentences.length >= 3 * k) {
				let isSentenceCycle = true
				const n = substantiveSentences.length
				for (let i = 0; i < k; i++) {
					const s1 = substantiveSentences[n - 3 * k + i].norm
					const s2 = substantiveSentences[n - 2 * k + i].norm
					const s3 = substantiveSentences[n - k + i].norm
					if (s1 !== s2 || s2 !== s3) {
						isSentenceCycle = false
						break
					}
				}
				if (isSentenceCycle) {
					return {
						hasLoop: true,
						repeatedContent: substantiveSentences
							.slice(-k)
							.map((s) => s.raw)
							.join(" "),
						reason: k === 1 ? "consecutive_sentences" : "tail_cycle",
					}
				}
			}
		}
	}

	// -------------------------------------------------------------
	// Check 3: Short-phrase / near-duplicate hesitation loops (e.g.
	// "Let me write. / Let me write the file. / OK. / Let me write it.")
	// -------------------------------------------------------------
	const nonEmptyLines = proseLines
		.map((rawLine) => ({ raw: rawLine.trim(), norm: normalizeSentence(rawLine) }))
		.filter((entry) => entry.norm.length > 0)

	if (nonEmptyLines.length >= 8) {
		const tail = nonEmptyLines.slice(-10)
		const uniqueNorms = new Set(tail.map((l) => l.norm))
		const allWords = tail.flatMap((l) => l.norm.split(" ").filter(Boolean))
		const uniqueWords = new Set(allWords)

		// Flag only when lines actually repeat in a short-line hesitation loop:
		// 1) >= half of the tail lines are exact duplicates, OR
		// 2) at least 3 lines repeat, average line is short (<= 35 chars), AND vocabulary diversity <= 0.30.
		const hasRepeatedLines = uniqueNorms.size <= tail.length - 3
		const avgNormLen = tail.reduce((sum, l) => sum + l.norm.length, 0) / tail.length
		const hasLowLineDiversity = tail.length >= 8 && uniqueNorms.size <= Math.floor(tail.length / 2)
		const hasLowWordDiversity =
			hasRepeatedLines && avgNormLen <= 35 && allWords.length >= 20 && uniqueWords.size / allWords.length <= 0.3

		if (hasLowLineDiversity || hasLowWordDiversity) {
			return {
				hasLoop: true,
				repeatedContent: tail
					.slice(-3)
					.map((l) => l.raw)
					.join("\n"),
				reason: "low_diversity_tail",
			}
		}
	}

	// -------------------------------------------------------------
	// Check 4: Paraphrased paragraph re-derivation (token-set Jaccard)
	// Catches loops that re-derive the same conclusion in slightly
	// different wording across 3+ paragraphs without exact repeats.
	// -------------------------------------------------------------
	const stopWords = new Set([
		"the",
		"and",
		"for",
		"that",
		"this",
		"with",
		"from",
		"have",
		"will",
		"not",
		"but",
		"are",
		"was",
		"were",
		"been",
		"being",
		"can",
		"could",
		"should",
		"would",
		"let",
		"now",
		"then",
		"also",
		"just",
		"only",
		"more",
	])
	const paragraphs = inspectText
		.split(/\r?\n\s*\r?\n/)
		.map((p) => p.trim())
		.filter((p) => p.length >= 120 && !isTableOrFormattingLine(p))

	if (paragraphs.length >= 3) {
		const paraSets = paragraphs.map((p) => {
			const words = normalizeSentence(p)
				.split(" ")
				.filter((w) => w.length >= 4 && !stopWords.has(w))
			return new Set(words)
		})
		const lastIdx = paraSets.length - 1
		const lastSet = paraSets[lastIdx]
		if (lastSet.size >= 15) {
			let matchingEarlier = 0
			for (let i = 0; i < lastIdx; i++) {
				const prevSet = paraSets[i]
				if (prevSet.size < 15) continue
				let inter = 0
				for (const tok of lastSet) {
					if (prevSet.has(tok)) inter++
				}
				const union = lastSet.size + prevSet.size - inter
				if (union > 0 && inter / union >= 0.65) {
					matchingEarlier++
				}
			}
			if (matchingEarlier >= 2) {
				return {
					hasLoop: true,
					repeatedContent: paragraphs[lastIdx].slice(0, 180),
					reason: "paraphrased_cycle",
				}
			}
		}
	}

	return { hasLoop: false }
}
