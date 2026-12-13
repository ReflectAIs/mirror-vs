import { describe, expect, it } from "vitest"
import { checkAutoApproval } from "../index"
import { BROWSER_TOOL_ACTIONS, BROWSER_TOOL_NAMES, TOOL_GROUPS } from "../../../shared/tools"

describe("checkAutoApproval for browser tools", () => {
	const tools = [...BROWSER_TOOL_ACTIONS]

	it("does NOT auto-approve browser tools in autonomous mode when alwaysAllowBrowser is false", async () => {
		for (const tool of tools) {
			const result = await checkAutoApproval({
				ask: "tool",
				text: JSON.stringify({ tool }),
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowBrowser: false,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		}
	})

	it("auto-approves browser tools in autonomous mode when alwaysAllowBrowser is true", async () => {
		for (const tool of tools) {
			const result = await checkAutoApproval({
				ask: "tool",
				text: JSON.stringify({ tool }),
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowBrowser: true,
				},
			})
			expect(result).toEqual({ decision: "approve" })
		}
	})

	it("auto-approves browserSnapshot and browserActions when alwaysAllowBrowser is true", async () => {
		for (const tool of ["browserSnapshot", "browserActions"]) {
			const result = await checkAutoApproval({
				ask: "tool",
				text: JSON.stringify({ tool }),
				state: {
					autoApprovalEnabled: true,
					autonomousMode: false,
					alwaysAllowBrowser: true,
				},
			})
			expect(result).toEqual({ decision: "approve" })
		}
	})

	it("does NOT auto-approve device control in autonomous mode when alwaysAllowDevice is false", async () => {
		for (const tool of ["device_action", "deviceAction"]) {
			const result = await checkAutoApproval({
				ask: "tool",
				text: JSON.stringify({ tool }),
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowDevice: false,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		}
	})

	it("auto-approves device control in autonomous mode when alwaysAllowDevice is true", async () => {
		const result = await checkAutoApproval({
			ask: "tool",
			text: JSON.stringify({ tool: "device_action" }),
			state: {
				autoApprovalEnabled: true,
				autonomousMode: true,
				alwaysAllowDevice: true,
			},
		})
		expect(result).toEqual({ decision: "approve" })
	})

	it("keeps the browser tool name and action lists in sync with TOOL_GROUPS.browser", () => {
		expect(new Set(BROWSER_TOOL_NAMES)).toEqual(new Set(TOOL_GROUPS.browser.tools))
		expect(BROWSER_TOOL_ACTIONS).toHaveLength(BROWSER_TOOL_NAMES.length)
	})
})
