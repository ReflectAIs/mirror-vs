// npx vitest run core/prompts/tools/__tests__/filter-tools-for-mode.spec.ts

import type OpenAI from "openai"

import { filterNativeToolsForMode } from "../filter-tools-for-mode"
import { BROWSER_TOOL_NAMES } from "../../../../shared/tools"

function makeTool(name: string): OpenAI.Chat.ChatCompletionTool {
	return {
		type: "function",
		function: {
			name,
			description: `${name} tool`,
			parameters: { type: "object", properties: {} },
		},
	} as OpenAI.Chat.ChatCompletionTool
}

describe("filterNativeToolsForMode - disabledTools", () => {
	const nativeTools: OpenAI.Chat.ChatCompletionTool[] = [
		makeTool("execute_command"),
		makeTool("read_file"),
		makeTool("write_to_file"),
		makeTool("apply_diff"),
		makeTool("edit"),
	]

	it("removes tools listed in settings.disabledTools", () => {
		const settings = {
			disabledTools: ["execute_command"],
		}

		const result = filterNativeToolsForMode(nativeTools, "code", undefined, undefined, undefined, settings)

		const resultNames = result.map((t) => (t as any).function.name)
		expect(resultNames).not.toContain("execute_command")
		expect(resultNames).toContain("read_file")
		expect(resultNames).toContain("write_to_file")
		expect(resultNames).toContain("apply_diff")
	})

	it("does not remove any tools when disabledTools is empty", () => {
		const settings = {
			disabledTools: [],
		}

		const result = filterNativeToolsForMode(nativeTools, "code", undefined, undefined, undefined, settings)

		const resultNames = result.map((t) => (t as any).function.name)
		expect(resultNames).toContain("execute_command")
		expect(resultNames).toContain("read_file")
		expect(resultNames).toContain("write_to_file")
		expect(resultNames).toContain("apply_diff")
	})

	it("does not remove any tools when disabledTools is undefined", () => {
		const settings = {}

		const result = filterNativeToolsForMode(nativeTools, "code", undefined, undefined, undefined, settings)

		const resultNames = result.map((t) => (t as any).function.name)
		expect(resultNames).toContain("execute_command")
		expect(resultNames).toContain("read_file")
	})

	it("combines disabledTools with other setting-based exclusions", () => {
		const settings = {
			disabledTools: ["execute_command"],
		}

		const result = filterNativeToolsForMode(nativeTools, "code", undefined, undefined, undefined, settings)

		const resultNames = result.map((t) => (t as any).function.name)
		expect(resultNames).not.toContain("execute_command")
		expect(resultNames).toContain("read_file")
	})

	it("disables canonical tool when disabledTools contains alias name", () => {
		const settings = {
			disabledTools: ["search_and_replace"],
			modelInfo: {
				includedTools: ["search_and_replace"],
			},
		}

		const result = filterNativeToolsForMode(nativeTools, "code", undefined, undefined, undefined, settings)

		const resultNames = result.map((t) => (t as any).function.name)
		expect(resultNames).not.toContain("search_and_replace")
		expect(resultNames).not.toContain("edit")
	})

	it("prunes MCP discovery tools when no MCP servers exist, and prunes workspace/session schemas appropriately", () => {
		const extendedTools: OpenAI.Chat.ChatCompletionTool[] = [
			...nativeTools,
			makeTool("search_mcp_tools"),
			makeTool("activate_mcp_tool"),
			makeTool("read_session_context"),
			makeTool("get_workspace_file_tree"),
			makeTool("get_workspace_pulse"),
			makeTool("get_git_status"),
			makeTool("device_action"),
		]

		const emptyMcpHub = { getServers: () => [] } as any
		const activeMcpHub = { getServers: () => [{ name: "github", resources: [] }] } as any

		// Single-tab code mode with no MCP servers
		const codeFiltered = filterNativeToolsForMode(
			extendedTools,
			"code",
			undefined,
			undefined,
			undefined,
			{
				hasSessionContext: false,
			},
			emptyMcpHub,
		)
		const codeNames = codeFiltered.map((t) => (t as any).function.name)
		expect(codeNames).not.toContain("search_mcp_tools")
		expect(codeNames).not.toContain("activate_mcp_tool")
		expect(codeNames).not.toContain("read_session_context")
		expect(codeNames).toContain("get_workspace_file_tree")

		// Connected MCP hub keeps MCP discovery tools
		const withMcp = filterNativeToolsForMode(
			extendedTools,
			"code",
			undefined,
			undefined,
			undefined,
			{
				hasSessionContext: true,
			},
			activeMcpHub,
		)
		const withMcpNames = withMcp.map((t) => (t as any).function.name)
		expect(withMcpNames).toContain("search_mcp_tools")
		expect(withMcpNames).toContain("activate_mcp_tool")
		expect(withMcpNames).toContain("read_session_context")

		// Device mode prunes workspace meta-tools to reduce prompt bloat
		const deviceFiltered = filterNativeToolsForMode(
			extendedTools,
			"device",
			undefined,
			undefined,
			undefined,
			{},
			emptyMcpHub,
		)
		const deviceNames = deviceFiltered.map((t) => (t as any).function.name)
		expect(deviceNames).not.toContain("get_workspace_file_tree")
		expect(deviceNames).not.toContain("get_workspace_pulse")
		expect(deviceNames).not.toContain("get_git_status")
		expect(deviceNames).not.toContain("read_session_context")
		expect(deviceNames).toContain("device_action")
	})
})

describe("filterNativeToolsForMode - browser and device autonomous gating", () => {
	const browserTools = BROWSER_TOOL_NAMES.map((name) => makeTool(name))
	const deviceTools = [makeTool("device_action")]

	const namesOf = (tools: OpenAI.Chat.ChatCompletionTool[]) => tools.map((t) => (t as any).function.name)

	it("prunes every browser tool when the browser experiment is off", () => {
		const result = filterNativeToolsForMode(browserTools, "code", undefined, { browser: false }, undefined, {
			autonomousMode: false,
		})

		expect(namesOf(result)).toHaveLength(0)
	})

	it("prunes every browser tool in autonomous mode when browser auto-approve is off", () => {
		const result = filterNativeToolsForMode(browserTools, "code", undefined, { browser: true }, undefined, {
			autonomousMode: true,
			alwaysAllowBrowser: false,
		})

		expect(namesOf(result)).toHaveLength(0)
	})

	it("keeps every browser tool in autonomous mode when browser auto-approve is on", () => {
		const result = filterNativeToolsForMode(browserTools, "code", undefined, { browser: true }, undefined, {
			autonomousMode: true,
			alwaysAllowBrowser: true,
		})

		expect(new Set(namesOf(result))).toEqual(new Set(BROWSER_TOOL_NAMES))
	})

	it("prunes device control in autonomous mode when device auto-approve is off", () => {
		const result = filterNativeToolsForMode(deviceTools, "device", undefined, undefined, undefined, {
			autonomousMode: true,
			alwaysAllowDevice: false,
		})

		expect(namesOf(result)).toHaveLength(0)
	})

	it("keeps device control in autonomous mode when device auto-approve is on", () => {
		const result = filterNativeToolsForMode(deviceTools, "device", undefined, undefined, undefined, {
			autonomousMode: true,
			alwaysAllowDevice: true,
		})

		expect(namesOf(result)).toContain("device_action")
	})
})
