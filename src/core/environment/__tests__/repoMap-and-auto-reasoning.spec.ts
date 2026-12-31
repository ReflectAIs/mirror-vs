import { describe, it, expect } from "vitest"
import os from "os"
import path from "path"
import fs from "fs/promises"
import { buildCompactRepoMap } from "../repoMap"
import { resolveAutoReasoningEffort } from "../../../api/providers/utils/autoReasoningEffort"
import { pruneHistoricalToolResults } from "../../task/pruneHistoricalToolResults"
import type { ApiMessage } from "../../task-persistence/apiMessages"

describe("buildCompactRepoMap", () => {
	it("extracts exports, routes, and multi-language declarations while skipping tests and node_modules", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mirror-repomap-"))
		try {
			await fs.mkdir(path.join(tmp, "src"), { recursive: true })
			await fs.mkdir(path.join(tmp, "node_modules/pkg"), { recursive: true })
			await fs.writeFile(
				path.join(tmp, "src/server.ts"),
				"export async function startServer() {}\napp.get('/api/health', () => {})\n",
			)
			await fs.writeFile(path.join(tmp, "src/server.spec.ts"), "export function ignoredTest() {}\n")
			await fs.writeFile(path.join(tmp, "node_modules/pkg/index.js"), "export function ignoredDep() {}\n")

			const map = await buildCompactRepoMap(tmp, [
				"src/server.ts",
				"src/server.spec.ts",
				"node_modules/pkg/index.js",
			])
			expect(map).toContain("src/server.ts")
			expect(map).toContain("L1:startServer")
			expect(map).toContain("L2:route:/api/health")
			expect(map).not.toContain("ignoredTest")
			expect(map).not.toContain("ignoredDep")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})
})

describe("resolveAutoReasoningEffort", () => {
	it("chooses effort by task complexity and only escalates on repeated tool failures", () => {
		// Simple prompt -> low
		expect(resolveAutoReasoningEffort([{ role: "user", content: "hi" }])).toBe("low")
		expect(resolveAutoReasoningEffort([{ role: "user", content: "Rename button label to Save" }])).toBe("low")

		// Single tool failure on a simple task -> stays low (no overthinking a typo)
		const singleError: any[] = [
			{ role: "user", content: "fix button label" },
			{ role: "assistant", content: [{ type: "tool_use", id: "1", name: "execute_command", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "Exit code: 1\nBoom" }] },
		]
		expect(resolveAutoReasoningEffort(singleError)).toBe("low")

		// Repeated failures (2+ in last 2 tool turns) -> escalates to medium
		const repeatedErrors: any[] = [
			{ role: "user", content: "fix button label" },
			{ role: "assistant", content: [{ type: "tool_use", id: "1", name: "execute_command", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "Exit code: 1\nBoom" }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "2", name: "apply_diff", input: {} }] },
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "2", content: "[SYNTAX ERROR in a.ts: Unclosed '{']" }],
			},
		]
		expect(resolveAutoReasoningEffort(repeatedErrors)).toBe("medium")

		// Complex task (architecture / root cause / security audit) -> medium immediately
		expect(
			resolveAutoReasoningEffort([{ role: "user", content: "Find the root cause of the race condition" }]),
		).toBe("medium")

		// Straightforward UI/CSS/typo tweak and short confirmation stay on low
		expect(resolveAutoReasoningEffort([{ role: "user", content: "Fix button text contrast color in CSS" }])).toBe(
			"low",
		)
		expect(resolveAutoReasoningEffort([{ role: "user", content: "yes, fix it" }])).toBe("low")
	})
})

describe("pruneHistoricalToolResults shell-read digest", () => {
	it("appends a read digest when folding a large historical shell-read output", () => {
		const bigShellOutput = [
			"1 | function alphaHandler(req) {",
			"2 |   return req",
			"3 | }",
			...Array.from({ length: 120 }, (_, i) => `${i + 4} | const line_${i} = ${i}`),
			"124 | function omegaHandler(res) { return res }",
		].join("\n")

		const messages: ApiMessage[] = [{ role: "user", content: "inspect" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "cmd_1",
						name: "execute_command",
						input: { command: "nl -ba server/app.js" },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "cmd_1", content: bigShellOutput }] },
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `s${i}` }, { role: "user", content: `n${i}` })
		}

		const pruned = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 2,
			pruneBlockSize: 1,
			maxToolResultChars: 500,
		})
		const folded = (pruned[2].content as any[])[0].content
		expect(folded).toContain("Historical Output folded")
		expect(folded).toContain("alphaHandler")
		expect(folded).toContain("omegaHandler")
	})
})
