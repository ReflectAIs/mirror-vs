import { describe, expect, it } from "vitest"
import { checkAutoApproval } from "../index"

describe("checkAutoApproval for browser tools", () => {
	const tools = [
		"browserNavigate",
		"browserClick",
		"browserType",
		"browserScreenshot",
		"browserScroll",
		"browserSelect",
		"browserEvaluate",
		"browserSnapshot",
		"browserActions",
		"renderPreview",
	]

	it("auto-approves all browser tools when autonomousMode is true", async () => {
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
})
