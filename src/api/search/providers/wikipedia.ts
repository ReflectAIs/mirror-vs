/**
 * Wikipedia OpenSearch fallback provider (no API key required).
 */
import type { HealthStatus, ProviderCapabilities, SearchOptions, SearchResult } from "../types"
import type { SearchProvider } from "../provider"

export class WikipediaProvider implements SearchProvider {
	readonly name = "Wikipedia"

	async health(): Promise<HealthStatus> {
		try {
			const res = await fetch(
				"https://en.wikipedia.org/w/api.php?action=opensearch&search=test&limit=1&format=json",
				{
					signal: AbortSignal.timeout(5000),
				},
			)
			return { alive: res.ok, message: `HTTP ${res.status}` }
		} catch (e) {
			return { alive: false, message: e instanceof Error ? e.message : String(e) }
		}
	}

	async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
		const maxResults = Math.min(options?.maxResults ?? 5, 10)
		const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=${maxResults}&namespace=0&format=json`
		const res = await fetch(url, {
			signal: options?.signal ?? AbortSignal.timeout(6000),
		})
		if (!res.ok) {
			throw new Error(`Wikipedia search failed: HTTP ${res.status}`)
		}
		const data = (await res.json()) as [string, string[], string[], string[]]
		const titles = data[1] || []
		const descs = data[2] || []
		const urls = data[3] || []
		return titles.map((title, idx) => ({
			title,
			url: urls[idx] || "",
			snippet: descs[idx] || "",
			metadata: { source: "wikipedia" },
		}))
	}

	getCapabilities(): ProviderCapabilities {
		return {
			supportsWebSearch: true,
			supportsNewsSearch: false,
			supportsImageSearch: false,
			supportsVideoSearch: false,
			supportsSafeSearch: false,
			supportsFreshnessFiltering: false,
			supportsLocaleFiltering: false,
		}
	}
}

export const wikipediaProvider = new WikipediaProvider()
