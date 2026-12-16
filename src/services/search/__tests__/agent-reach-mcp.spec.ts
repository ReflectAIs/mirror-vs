import { describe, expect, it, vi } from "vitest"
import type { McpServer } from "@mirror-vs/types"
import { searchWithAgentReachMcp } from "../agent-reach-mcp"

describe("searchWithAgentReachMcp", () => {
	const server = {
		name: "agent-reach",
		status: "connected",
		tools: [
			{
				name: "web_search",
				description: "Search the public web",
				inputSchema: { properties: { query: { type: "string" }, limit: { type: "number" } } },
			},
		],
	} as McpServer

	it("calls the Agent Reach search tool with the exact query and normalizes relevant results", async () => {
		const callTool = vi.fn().mockResolvedValue({
			content: [
				{
					type: "text",
					text: JSON.stringify({
						ok: true,
						items: [
							{
								title: "Zod v4 release notes",
								url: "https://zod.dev/v4",
								text: "Release notes for Zod v4.",
							},
						],
					}),
				},
			],
		})
		const hub = { getServers: () => [server], callTool }

		await expect(searchWithAgentReachMcp(hub, "zod v4 release notes")).resolves.toEqual([
			{
				title: "Zod v4 release notes",
				url: "https://zod.dev/v4",
				snippet: "Release notes for Zod v4.",
			},
		])
		expect(callTool).toHaveBeenCalledWith("agent-reach", "web_search", {
			query: "zod v4 release notes",
			limit: 8,
		})
	})

	it("does not call disabled tools or accept irrelevant results", async () => {
		const disabledServer = {
			...server,
			tools: server.tools?.map((tool) => ({ ...tool, enabledForPrompt: false })),
		} as McpServer
		const callTool = vi.fn()
		await expect(
			searchWithAgentReachMcp({ getServers: () => [disabledServer], callTool }, "react hook cleanup"),
		).resolves.toBeUndefined()
		expect(callTool).not.toHaveBeenCalled()

		const irrelevantCall = vi.fn().mockResolvedValue({
			content: [
				{ type: "text", text: JSON.stringify({ items: [{ title: "Music", url: "https://example.com" }] }) },
			],
		})
		await expect(
			searchWithAgentReachMcp({ getServers: () => [server], callTool: irrelevantCall }, "react hook cleanup"),
		).resolves.toEqual([])
	})

	it("returns undefined when Agent Reach MCP is not configured", async () => {
		await expect(searchWithAgentReachMcp(undefined, "typescript release notes")).resolves.toBeUndefined()
	})
})
