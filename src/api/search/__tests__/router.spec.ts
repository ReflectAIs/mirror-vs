import { describe, it, expect, beforeEach, vi } from "vitest"
import { SearchProviderRouter, setActiveProviderSelector } from "../router"
import { SearchProviderRegistry } from "../registry"
import type { SearchResult, SearchOptions, ProviderCapabilities } from "../types"

function makeMockProvider(
	name: string,
	searchImpl?: (query: string, options?: SearchOptions) => Promise<SearchResult[]>,
) {
	return {
		name,
		health: vi.fn(async () => ({ alive: true })),
		search: vi.fn(searchImpl ?? (async (_query: string, _options?: SearchOptions): Promise<SearchResult[]> => [])),
		getCapabilities: vi.fn(
			(): ProviderCapabilities => ({
				supportsWebSearch: true,
				supportsNewsSearch: false,
				supportsImageSearch: false,
				supportsVideoSearch: false,
				supportsSafeSearch: false,
				supportsFreshnessFiltering: false,
				supportsLocaleFiltering: false,
			}),
		),
	}
}

describe("SearchProviderRouter", () => {
	const mockProvider = makeMockProvider("Mock")

	beforeEach(() => {
		vi.clearAllMocks()
		SearchProviderRegistry.clear()
		// Reset selector to default
		setActiveProviderSelector(() => "duckduckgo")
	})

	describe("getActiveProvider", () => {
		it("should return undefined when no provider matches the selector", () => {
			expect(SearchProviderRouter.getActiveProvider()).toBeUndefined()
		})

		it("should return the provider registered under the selector's key", () => {
			SearchProviderRegistry.register("duckduckgo", mockProvider)
			expect(SearchProviderRouter.getActiveProvider()).toBe(mockProvider)
		})

		it("should return undefined when the selector returns undefined", () => {
			setActiveProviderSelector(() => undefined)
			expect(SearchProviderRouter.getActiveProvider()).toBeUndefined()
		})
	})

	describe("search", () => {
		it("should use the active provider when available", async () => {
			const provider = makeMockProvider("My", async () => [
				{ url: "https://a.com", title: "Hello result", snippet: "Desc A" },
			])
			SearchProviderRegistry.register("duckduckgo", provider)

			const results = await SearchProviderRouter.search("hello")
			expect(results).toHaveLength(1)
			expect(results[0].url).toBe("https://a.com")
		})

		it("should fall back to DuckDuckGo when the active provider is unavailable", async () => {
			const fallback = makeMockProvider("DuckDuckGo", async () => [
				{ url: "https://fallback.com", title: "Test fallback", snippet: "Fallback result for test" },
			])
			SearchProviderRegistry.register("duckduckgo", fallback)

			// selector returns a key that isn't registered
			setActiveProviderSelector(() => "brave")

			const results = await SearchProviderRouter.search("test")
			expect(results).toHaveLength(1)
			expect(results[0].url).toBe("https://fallback.com")
		})

		it("falls back when the active provider returns unrelated HTTP-success results", async () => {
			const primary = makeMockProvider("DuckDuckGo", async () => [
				{ url: "https://music.example/videos", title: "Gujarati music videos", snippet: "Popular songs" },
			])
			const fallback = makeMockProvider("BingRSS", async () => [
				{
					url: "https://zod.dev/v4",
					title: "Zod v4 release notes",
					snippet: "Release notes for Zod version 4.",
				},
			])
			SearchProviderRegistry.register("duckduckgo", primary)
			SearchProviderRegistry.register("bing-rss", fallback)

			const results = await SearchProviderRouter.search("zod v4 release notes zod.dev")

			expect(primary.search).toHaveBeenCalledWith("zod v4 release notes zod.dev", undefined)
			expect(fallback.search).toHaveBeenCalledWith("zod v4 release notes zod.dev", undefined)
			expect(results).toEqual([expect.objectContaining({ url: "https://zod.dev/v4" })])
		})

		it("returns no hits instead of passing unrelated results through", async () => {
			const primary = makeMockProvider("DuckDuckGo", async () => [
				{ url: "https://music.example/videos", title: "Gujarati music videos", snippet: "Popular songs" },
			])
			SearchProviderRegistry.register("duckduckgo", primary)

			await expect(SearchProviderRouter.search("postgresql index bloat detection")).resolves.toEqual([])
		})

		it("returns an empty result instead of throwing after every fallback is blocked", async () => {
			const primary = makeMockProvider("DuckDuckGo", async () => {
				throw new Error("DuckDuckGo HTTP 202 bot challenge")
			})
			const bing = makeMockProvider("Bing RSS", async () => {
				throw new Error("Bing unavailable")
			})
			const wikipedia = makeMockProvider("Wikipedia", async () => [])
			SearchProviderRegistry.register("duckduckgo", primary)
			SearchProviderRegistry.register("bing-rss", bing)
			SearchProviderRegistry.register("wikipedia", wikipedia)

			await expect(SearchProviderRouter.search("postgresql index bloat detection")).resolves.toEqual([])
			expect(primary.search).toHaveBeenCalledOnce()
			expect(bing.search).toHaveBeenCalledOnce()
			expect(wikipedia.search).toHaveBeenCalledOnce()
		})

		it("tries configured Brave Search before free fallbacks when the primary is blocked", async () => {
			const primary = makeMockProvider("DuckDuckGo", async () => {
				throw new Error("DuckDuckGo HTTP 202 bot challenge")
			})
			const brave = makeMockProvider("Brave", async () => [
				{
					url: "https://postgresql.org/docs",
					title: "PostgreSQL index bloat detection",
					snippet: "Detect index bloat.",
				},
			])
			const bing = makeMockProvider("Bing RSS")
			SearchProviderRegistry.register("duckduckgo", primary)
			SearchProviderRegistry.register("brave", brave)
			SearchProviderRegistry.register("bing-rss", bing)

			const results = await SearchProviderRouter.search("postgresql index bloat detection")

			expect(results).toHaveLength(1)
			expect(brave.search).toHaveBeenCalledOnce()
			expect(bing.search).not.toHaveBeenCalled()
		})

		it("should throw when no provider is available at all", async () => {
			SearchProviderRegistry.clear()

			await expect(SearchProviderRouter.search("query")).rejects.toThrow(
				"No search provider is configured or available.",
			)
		})

		it("should pass options to the provider", async () => {
			const provider = makeMockProvider("Opts")
			SearchProviderRegistry.register("duckduckgo", provider)

			await SearchProviderRouter.search("q", { maxResults: 10, locale: "us" })

			expect(provider.search).toHaveBeenCalledWith("q", { maxResults: 10, locale: "us" })
		})
	})

	describe("health", () => {
		it("should return alive=false when no provider is configured", async () => {
			setActiveProviderSelector(() => undefined)
			const result = await SearchProviderRouter.health()
			expect(result.alive).toBe(false)
			expect(result.message).toBe("No search provider configured")
		})

		it("should delegate to the active provider", async () => {
			const provider = makeMockProvider("Healthy")
			provider.health = vi.fn(async () => ({ alive: true, message: "OK" }))
			SearchProviderRegistry.register("duckduckgo", provider)

			const result = await SearchProviderRouter.health()
			expect(result.alive).toBe(true)
			expect(result.message).toBe("OK")
		})
	})

	describe("getCapabilities", () => {
		it("should return null when no provider is active", () => {
			setActiveProviderSelector(() => undefined)
			expect(SearchProviderRouter.getCapabilities()).toBeNull()
		})

		it("should return the active provider's capabilities", () => {
			const provider = makeMockProvider("Caps")
			SearchProviderRegistry.register("duckduckgo", provider)

			const caps = SearchProviderRouter.getCapabilities()
			expect(caps).not.toBeNull()
			expect(caps!.supportsWebSearch).toBe(true)
		})
	})

	describe("setActiveProviderSelector", () => {
		it("should allow overriding the provider resolution strategy", () => {
			const custom = makeMockProvider("Custom")
			SearchProviderRegistry.register("custom", custom)
			setActiveProviderSelector(() => "custom")

			expect(SearchProviderRouter.getActiveProvider()).toBe(custom)
		})
	})
})
