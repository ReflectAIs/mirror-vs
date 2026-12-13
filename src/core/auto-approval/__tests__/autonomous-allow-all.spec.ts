import { describe, expect, it } from "vitest"

import { checkAutoApproval } from "../index"

const riskyCommands = [
	"git filter-repo --path secret.txt --invert-paths",
	"git push --force origin main",
	"git reset --hard HEAD~3",
	"git clean -fd",
	"git branch -D feature",
	"git update-ref -d refs/heads/main",
	"git reflog expire --expire=now --all",
	"git gc --prune=now",
	"rm -rf ./src",
	"rm -rf .git/refs",
]

describe("autonomousAllowAllCommands", () => {
	describe("default (off)", () => {
		it("still asks for risky commands in autonomous mode", async () => {
			for (const command of riskyCommands) {
				const result = await checkAutoApproval({
					ask: "command",
					text: command,
					state: {
						autoApprovalEnabled: true,
						autonomousMode: true,
						alwaysAllowExecute: true,
						autonomousAllowAllCommands: false,
					},
				})
				expect(result).toEqual({ decision: "ask" })
			}
		})

		it("still asks for risky commands when the setting is undefined", async () => {
			const result = await checkAutoApproval({
				ask: "command",
				text: "git filter-repo --path x --invert-paths",
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowExecute: true,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		})

		it("still asks for git commands in autonomous mode", async () => {
			const result = await checkAutoApproval({
				ask: "command",
				text: "git commit -m 'x'",
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowExecute: true,
					autonomousAllowAllCommands: false,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		})
	})

	describe("enabled", () => {
		it("auto-approves risky commands in autonomous mode", async () => {
			for (const command of riskyCommands) {
				const result = await checkAutoApproval({
					ask: "command",
					text: command,
					state: {
						autoApprovalEnabled: true,
						autonomousMode: true,
						alwaysAllowExecute: true,
						autonomousAllowAllCommands: true,
					},
				})
				expect(result).toEqual({ decision: "approve" })
			}
		})

		it("auto-approves git commands in autonomous mode", async () => {
			const result = await checkAutoApproval({
				ask: "command",
				text: "git commit -m 'x'",
				state: {
					autoApprovalEnabled: true,
					autonomousMode: true,
					alwaysAllowExecute: true,
					autonomousAllowAllCommands: true,
				},
			})
			expect(result).toEqual({ decision: "approve" })
		})

		it("does not bypass the gate when autonomous mode is off", async () => {
			const result = await checkAutoApproval({
				ask: "command",
				text: "git filter-repo --path x --invert-paths",
				state: {
					autoApprovalEnabled: true,
					autonomousMode: false,
					alwaysAllowExecute: true,
					autonomousAllowAllCommands: true,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		})

		it("does not bypass the gate when auto-approval is disabled", async () => {
			const result = await checkAutoApproval({
				ask: "command",
				text: "git filter-repo --path x --invert-paths",
				state: {
					autoApprovalEnabled: false,
					autonomousMode: true,
					alwaysAllowExecute: true,
					autonomousAllowAllCommands: true,
				},
			})
			expect(result).toEqual({ decision: "ask" })
		})
	})
})
