/**
 * SearchProviderRouter — the single entry-point for web search.
 *
 * The router:
 *  1. Resolves the active provider from a configurable selector
 *  2. Delegates the call to `provider.search()`
 *  3. Handles fallback logic and error wrapping
 *
 * Tools and other callers never import provider implementations directly.
 *
 * Mirrors ImageProviderRouter in src/api/image/router.ts.
 */
import type { SearchProvider } from "./provider"
import type { SearchResult, SearchOptions } from "./types"
import { SearchProviderRegistry } from "./registry"
import { bingRssProvider } from "./providers/bing-rss"
import { wikipediaProvider } from "./providers/wikipedia"

SearchProviderRegistry.register("bing-rss", bingRssProvider)
SearchProviderRegistry.register("wikipedia", wikipediaProvider)

export type ProviderSelector = () => string | undefined

const QUERY_STOP_WORDS = new Set([
	"a",
	"an",
	"and",
	"are",
	"for",
	"how",
	"in",
	"is",
	"of",
	"on",
	"or",
	"the",
	"to",
	"with",
])

function queryTerms(query: string): string[] {
	return [
		...new Set(
			query
				.toLowerCase()
				.split(/[^\p{L}\p{N}]+/u)
				.filter((term) => (term.length > 1 || /^\d+$/.test(term)) && !QUERY_STOP_WORDS.has(term)),
		),
	]
}

/** Reject generic/challenge results that do not contain enough of the query's key terms. */
export function isRelevantSearchResult(query: string, result: SearchResult): boolean {
	const terms = queryTerms(query)
	if (terms.length === 0) return true
	const contentTerms = new Set(
		`${result.title} ${result.snippet} ${result.url}`
			.toLowerCase()
			.split(/[^\p{L}\p{N}]+/u)
			.filter(Boolean),
	)
	const matchedTerms = terms.filter((term) => contentTerms.has(term)).length
	const requiredMatches = terms.length <= 2 ? 1 : terms.length <= 5 ? 2 : Math.min(3, Math.ceil(terms.length * 0.35))
	return matchedTerms >= requiredMatches
}

/**
 * Default selector: returns "duckduckgo" as the built-in default.
 * Override for testing, user configuration, or alternative resolution strategies.
 */
let activeProviderSelector: ProviderSelector = () => "duckduckgo"

export function setActiveProviderSelector(selector: ProviderSelector): void {
	activeProviderSelector = selector
}

export class SearchProviderRouter {
	/**
	 * Resolve the currently active provider using the configured selector.
	 */
	static getActiveProvider(): SearchProvider | undefined {
		const key = activeProviderSelector()
		if (!key) return undefined
		return SearchProviderRegistry.get(key)
	}

	/**
	 * Perform a web search using the active provider, with automatic multi-engine
	 * fallback if the active provider throws (e.g. rate-limited or blocked by a bot
	 * challenge) or returns results that do not match the query.
	 */
	static async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
		if (SearchProviderRegistry.getAvailable().length === 0) {
			throw new Error("No search provider is configured or available.")
		}

		const activeProvider = SearchProviderRouter.getActiveProvider() ?? SearchProviderRegistry.get("duckduckgo")
		if (!activeProvider) {
			throw new Error("No search provider is configured or available.")
		}

		try {
			const results = await activeProvider.search(query, options)
			const relevant = results.filter((result) => isRelevantSearchResult(query, result))
			if (relevant.length > 0) return relevant
		} catch {
			// Continue to independent providers. A blocked engine should not turn
			// into a tool error that makes the model retry the same query in a loop.
		}

		// Treat empty or clearly off-query results like provider degradation. Try
		// independent engines before returning, and never report unrelated pages as hits.
		const fallbackKeys = ["brave", "bing-rss", "duckduckgo", "wikipedia"].filter(
			(key) => SearchProviderRegistry.get(key) && SearchProviderRegistry.get(key) !== activeProvider,
		)
		for (const key of fallbackKeys) {
			const fallback = SearchProviderRegistry.get(key)
			if (!fallback) continue
			try {
				const results = await fallback.search(query, options)
				const relevant = results.filter((result) => isRelevantSearchResult(query, result))
				if (relevant.length > 0) return relevant
			} catch {
				// try next fallback
			}
		}

		// Return a normal empty search result when all engines fail or are blocked.
		// The web_search tool can then give the model a bounded, actionable result
		// instead of triggering repeated tool-error retries.
		return []
	}

	/**
	 * Get the health status of the active provider.
	 */
	static async health(): Promise<{ alive: boolean; message?: string }> {
		const provider = SearchProviderRouter.getActiveProvider()
		if (!provider) {
			return { alive: false, message: "No search provider configured" }
		}
		return provider.health()
	}

	/**
	 * Get capabilities of the active provider.
	 */
	static getCapabilities() {
		const provider = SearchProviderRouter.getActiveProvider()
		if (!provider) {
			return null
		}
		return provider.getCapabilities()
	}
}
