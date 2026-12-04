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
	 * fallback (DuckDuckGo → Bing RSS → Wikipedia) if the active provider throws
	 * (e.g. rate-limited or blocked by a bot challenge).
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
			return await activeProvider.search(query, options)
		} catch (primaryErr) {
			const fallbackKeys = ["bing-rss", "wikipedia"].filter(
				(k) => SearchProviderRegistry.get(k) && SearchProviderRegistry.get(k) !== activeProvider,
			)
			for (const key of fallbackKeys) {
				const fallback = SearchProviderRegistry.get(key)
				if (!fallback) continue
				try {
					const results = await fallback.search(query, options)
					if (results.length > 0) return results
				} catch {
					// try next fallback
				}
			}
			throw primaryErr
		}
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
