/**
 * Bing RSS fallback search provider (no API key required).
 */
import * as cheerio from "cheerio"
import type { HealthStatus, ProviderCapabilities, SearchOptions, SearchResult } from "../types"
import type { SearchProvider } from "../provider"

export class BingRssProvider implements SearchProvider {
	readonly name = "BingRSS"

	private readonly userAgent =
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

	async health(): Promise<HealthStatus> {
		try {
			const res = await fetch("https://www.bing.com/search?q=test&format=rss", {
				method: "HEAD",
				signal: AbortSignal.timeout(5000),
				headers: { "User-Agent": this.userAgent },
			})
			return { alive: res.ok, message: `HTTP ${res.status}` }
		} catch (e) {
			return { alive: false, message: e instanceof Error ? e.message : String(e) }
		}
	}

	async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
		const maxResults = options?.maxResults ?? 8
		const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`

		const res = await fetch(url, {
			headers: {
				"User-Agent": this.userAgent,
				Accept: "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8",
				"Accept-Language": "en-US,en;q=0.9",
			},
			signal: options?.signal ?? AbortSignal.timeout(8000),
		})

		if (!res.ok) {
			throw new Error(`Bing RSS search failed: HTTP ${res.status}`)
		}

		const xml = await res.text()
		const $ = cheerio.load(xml, { xmlMode: true })
		const results: SearchResult[] = []

		$("item").each((_, el) => {
			if (results.length >= maxResults) return
			const title = $(el).find("title").text().trim()
			const link = $(el).find("link").text().trim()
			const snippet = $(el).find("description").text().trim()
			if (title && link.startsWith("http")) {
				results.push({
					title,
					url: link,
					snippet,
					metadata: { source: "bing-rss" },
				})
			}
		})

		return results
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

export const bingRssProvider = new BingRssProvider()
