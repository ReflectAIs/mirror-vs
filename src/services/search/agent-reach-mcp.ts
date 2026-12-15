import type { McpServer, McpToolCallResponse } from "@mirror-vs/types"
import type { SearchResult } from "../../api/search/types"
import { isRelevantSearchResult } from "../../api/search/router"

type AgentReachMcpHub = {
	getServers(): McpServer[]
	callTool(serverName: string, toolName: string, args?: Record<string, unknown>): Promise<McpToolCallResponse>
}

function getSearchArgument(
	tool: NonNullable<McpServer["tools"]>[number],
	query: string,
): Record<string, unknown> | undefined {
	const schema = tool.inputSchema as { properties?: Record<string, unknown> } | undefined
	const properties = schema?.properties
	if (!properties) return undefined

	const args: Record<string, unknown> = {}
	const queryKey = ["query", "search_query", "q", "keywords"].find((key) => key in properties)
	if (!queryKey) return undefined
	args[queryKey] = query

	const limitKey = ["limit", "count", "max_results", "num_results"].find((key) => key in properties)
	if (limitKey) args[limitKey] = 8
	return args
}

function findResultArray(value: unknown, depth = 0): unknown[] | undefined {
	if (depth > 4 || value == null) return undefined
	if (Array.isArray(value)) return value
	if (typeof value !== "object") return undefined
	const record = value as Record<string, unknown>
	if (record.ok === false || record.isError === true) return undefined
	for (const key of ["items", "results", "web_results", "organic_results"])
		if (Array.isArray(record[key])) return record[key] as unknown[]
	for (const key of ["data", "web", "result"])
		if (key in record) {
			const found = findResultArray(record[key], depth + 1)
			if (found) return found
		}
	return undefined
}

function parseResponse(response: McpToolCallResponse, query: string): SearchResult[] {
	if (response.isError) return []
	for (const block of response.content ?? []) {
		if (block.type !== "text") continue
		try {
			const parsed = JSON.parse(block.text) as unknown
			const items = findResultArray(parsed)
			if (!items) continue
			const results = items.flatMap((item): SearchResult[] => {
				if (!item || typeof item !== "object") return []
				const row = item as Record<string, unknown>
				const url = row.url ?? row.link ?? row.href
				if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return []
				const title = row.title ?? row.name ?? url
				const snippet = row.snippet ?? row.text ?? row.description ?? row.content ?? ""
				return [{ url, title: String(title), snippet: String(snippet) }]
			})
			return results.filter((result) => isRelevantSearchResult(query, result)).slice(0, 8)
		} catch {
			// Non-JSON text is not a structured result set; let the configured fallback handle it.
		}
	}
	return []
}

/** Calls an explicitly named Agent Reach MCP search tool, if one is connected. */
export async function searchWithAgentReachMcp(
	hub: AgentReachMcpHub | undefined,
	query: string,
): Promise<SearchResult[] | undefined> {
	if (!hub) return undefined
	const candidate = hub
		.getServers()
		.filter((server) => server.status === "connected" && !server.disabled && /agent[\s_-]*reach/i.test(server.name))
		.flatMap((server) =>
			(server.tools ?? [])
				.filter(
					(tool) =>
						tool.enabledForPrompt !== false &&
						/ search/i.test(` ${tool.name} ${tool.description ?? ""}`) &&
						/search/i.test(tool.name),
				)
				.map((tool) => ({ server, tool, args: getSearchArgument(tool, query) })),
		)
		.find((entry) => entry.args)

	if (!candidate?.args) return undefined
	try {
		return parseResponse(await hub.callTool(candidate.server.name, candidate.tool.name, candidate.args), query)
	} catch {
		return []
	}
}
