import { describe, it, expect } from "vitest"
import { pruneHistoricalToolResults, buildReadDigest } from "../pruneHistoricalToolResults"
import { ApiMessage } from "../../task-persistence/apiMessages"

describe("pruneHistoricalToolResults", () => {
	it("leaves conversation untouched if turns are within keepRecentTurns", () => {
		const messages: ApiMessage[] = [
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "x".repeat(5000) }] },
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "next" },
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 3 })
		expect(result).toEqual(messages)
	})

	it("folds large tool results in turns older than keepRecentTurns", () => {
		const largeContent = "line 1\nline 2\nline 3\n" + "line x\n".repeat(200)
		const messages: ApiMessage[] = [
			// Turn 1 (Old)
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: largeContent }] },
			{ role: "assistant", content: "ok" },
			// Turn 2
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "small output" }] },
			{ role: "assistant", content: "ok" },
			// Turn 3
			{ role: "user", content: "step 3" },
			{ role: "assistant", content: "ok" },
			// Turn 4 (Recent)
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t4", content: largeContent }] },
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, maxToolResultChars: 100 })

		// Turn 1 (old) should be folded
		const turn1Content = result[0].content as any[]
		expect(turn1Content[0].content).toContain("Output folded")
		expect(turn1Content[0].content).toContain("line 1\nline 2\nline 3")
		expect(turn1Content[0].content.length).toBeLessThan(largeContent.length)

		// Turn 2 (small) should NOT be folded
		const turn2Content = result[2].content as any[]
		expect(turn2Content[0].content).toBe("small output")

		// Turn 4 (recent) should NOT be folded
		const turn4Content = result[6].content as any[]
		expect(turn4Content[0].content).toBe(largeContent)
	})

	it("never folds error tool results", () => {
		const largeError = "FATAL ERROR\n" + "stack trace line\n".repeat(200)
		const messages: ApiMessage[] = [
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t1", content: largeError, is_error: true }],
			},
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "step 2" },
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "step 3" },
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 1, maxToolResultChars: 100 })
		const turn1Content = result[0].content as any[]
		expect(turn1Content[0].content).toBe(largeError)
	})

	it("never folds tool results containing images when pruneHistoricalScreenshots is false", () => {
		const messages: ApiMessage[] = [
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: [
							{ type: "text", text: "x".repeat(5000) },
							{ type: "image", source: { type: "base64", media_type: "image/png", data: "..." } },
						],
					},
				],
			},
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "step 2" },
		]

		const result = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 1,
			maxToolResultChars: 100,
			pruneHistoricalScreenshots: false,
		})
		expect(result).toEqual(messages)
	})

	it("folds heavy historical screenshots when older than keepRecentTurns by default", () => {
		const messages: ApiMessage[] = [
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: [
							{ type: "text", text: "Preview rendered successfully" },
							{
								type: "image",
								source: { type: "base64", media_type: "image/webp", data: "VERY_LARGE_BASE64_DATA" },
							},
						],
					},
				],
			},
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "step 2" },
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 1 })
		const turn1 = result[0].content as any[]
		expect(turn1[0].content[1].type).toBe("text")
		expect(turn1[0].content[1].text).toContain("Historical")
		expect(turn1[0].content[1].text).toContain("screenshot")
	})

	it("folds historical environment_details in older turns while preserving turn 0 and recent turns", () => {
		const envBlock =
			"<environment_details>\n# Files\n" +
			"src/index.ts\n".repeat(50) +
			"# Terminals\nLots of terminal text\n</environment_details>"
		const messages: ApiMessage[] = [
			// Turn 0 (Initial user message - should NOT fold)
			{
				role: "user",
				content: [
					{ type: "text", text: "Create feature" },
					{ type: "text", text: envBlock },
				],
			},
			{ role: "assistant", content: "ok" },
			// Turn 1 (Historical intermediate turn - SHOULD fold)
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "t1", content: "done" },
					{ type: "text", text: envBlock },
				],
			},
			{ role: "assistant", content: "ok" },
			// Turn 2 (Recent turn - should NOT fold)
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "t2", content: "done" },
					{ type: "text", text: envBlock },
				],
			},
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 1 })

		// Turn 0 should preserve original environment details
		const turn0Env = (result[0].content as any[])[1].text
		expect(turn0Env).toBe(envBlock)

		// Turn 1 should be folded
		const turn1Env = (result[2].content as any[])[1].text
		expect(turn1Env).toContain("Historical environment details folded")
		expect(turn1Env.length).toBeLessThan(envBlock.length)

		// Turn 2 (recent) should preserve original environment details
		const turn2Env = (result[4].content as any[])[1].text
		expect(turn2Env).toBe(envBlock)
	})

	it("sanitizes degenerated assistant tool_use diffs to prevent autoregressive priming", () => {
		const degeneratedDiff =
			"<<<<<<< SEARCH\nfunction LineChart() {}\n=======\n" +
			"=======\nfunction LineChart() {}\n".repeat(10) +
			">>>>>>> REPLACE"

		const messages: ApiMessage[] = [
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_diff_1",
						name: "apply_diff",
						input: {
							path: "file.ts",
							diff: degeneratedDiff,
						},
					} as any,
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t_diff_1",
						content: "ERROR: Special marker found",
						is_error: true,
					},
				],
			},
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 5 })
		const assistantMsg = result[0]
		const toolUseBlock = (assistantMsg.content as any[])[0]
		expect(toolUseBlock.input.diff).toContain("sanitized to prevent context poisoning")
		expect(toolUseBlock.input.diff).not.toContain("=======\n=======")
	})

	it("preserves exact prefix stability across turns using quantized block pruning", () => {
		const largeContent = "data\n" + "x\n".repeat(100)
		// Helper to create N turns
		const createTurns = (n: number): ApiMessage[] => {
			const msgs: ApiMessage[] = []
			for (let i = 1; i <= n; i++) {
				msgs.push({
					role: "user",
					content: [{ type: "tool_result", tool_use_id: `t${i}`, content: largeContent }],
				})
				msgs.push({
					role: "assistant",
					content: `assistant turn ${i}`,
				})
			}
			return msgs
		}

		// Keep 4 turns, block size 4
		// Turns 1..4: unpruned
		const msgs4 = createTurns(4)
		const res4 = pruneHistoricalToolResults(msgs4, {
			keepRecentTurns: 4,
			pruneBlockSize: 4,
			maxToolResultChars: 50,
		})
		expect((res4[0].content as any[])[0].content).toBe(largeContent)

		// Turn 5: excess turns = 1. Math.floor(1/4)*4 = 0 -> still unpruned! Prefix is identical to turn 4!
		const msgs5 = createTurns(5)
		const res5 = pruneHistoricalToolResults(msgs5, {
			keepRecentTurns: 4,
			pruneBlockSize: 4,
			maxToolResultChars: 50,
		})
		expect((res5[0].content as any[])[0].content).toBe(largeContent)

		// Turn 8: excess turns = 4. Math.floor(4/4)*4 = 4 -> first 4 turns are folded!
		const msgs8 = createTurns(8)
		const res8 = pruneHistoricalToolResults(msgs8, {
			keepRecentTurns: 4,
			pruneBlockSize: 4,
			maxToolResultChars: 50,
		})
		expect((res8[0].content as any[])[0].content).toContain("Output folded")
		// Turn 5 (index 8) is NOT folded
		expect((res8[8].content as any[])[0].content).toBe(largeContent)

		// Turn 9: excess turns = 5. Math.floor(5/4)*4 = 4 -> first 4 turns are STILL folded, turns 5..8 untouched!
		const msgs9 = createTurns(9)
		const res9 = pruneHistoricalToolResults(msgs9, {
			keepRecentTurns: 4,
			pruneBlockSize: 4,
			maxToolResultChars: 50,
		})
		// Turn 1 is folded identically to turn 8
		expect((res9[0].content as any[])[0].content).toBe((res8[0].content as any[])[0].content)
		// Turn 5 is still untouched! Prefix between turn 8 and turn 9 matches!
		expect((res9[8].content as any[])[0].content).toBe(largeContent)
	})

	it("folds superseded read_file results in pruned turns even if under maxToolResultChars", () => {
		// Must exceed MIN_SUPERSEDED_FOLD_CHARS (1200) so the tiny-file floor does not keep it verbatim.
		const smallContent = "const x = 1\nconst y = 2\n" + "// filler line\n".repeat(80)
		const messages: ApiMessage[] = [
			// Turn 1: user prompt
			{ role: "user", content: "read the file" },
			// Assistant calls read_file
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "t_read_1", name: "read_file", input: { path: "src/calc.ts" } } as any,
				],
			},
			// Turn 2: tool result for read_file
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t_read_1", content: smallContent }],
			},
			// Assistant edits the file
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_edit_1",
						name: "apply_diff",
						input: { path: "src/calc.ts", diff: "some diff" },
					} as any,
				],
			},
			// Turn 3: tool result for edit
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t_edit_1", content: "Successfully applied diff" }],
			},
			{ role: "assistant", content: "done edit" },
			// Turn 4
			{ role: "user", content: "now check again" },
			{ role: "assistant", content: "done" },
		]

		const result = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 2,
			pruneBlockSize: 2,
			maxToolResultChars: 1000,
		})

		const turn2ToolResult = (result[2].content as any[])[0]
		expect(turn2ToolResult.content).toContain("superseded by a later edit or re-read")
		expect(turn2ToolResult.content).toContain("src/calc.ts")
		// The digest must carry real content, not just a notice.
		expect(turn2ToolResult.content).toContain("Digest below")
	})

	it("folds a turn-0 large read on a short 8-turn task with default options", () => {
		// Regression: keepRecentTurns defaulted to 12, so a 7-9 turn task never folded the
		// turn-0 read and re-sent it verbatim on every later turn (~24k input tokens/turn).
		const bigRead = "IMPORTANT: File content truncated.\n" + "1234 | const x = 1\n".repeat(400)
		const messages: ApiMessage[] = [{ role: "user", content: "read the big file" }]
		messages.push(
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "t_read", name: "read_file", input: { path: "big.js" } } as any],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_read", content: bigRead }] },
		)
		// 7 more assistant/user exchanges (user messages only, as tool results are user-role too).
		for (let i = 0; i < 7; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages)
		const firstTool = (result[2].content as any[])[0]
		expect(firstTool.content.length).toBeLessThan(bigRead.length)
		expect(firstTool.content).toContain("folded")
	})

	it("folds an oversized result that is still inside keepRecentTurns (size-aware hot window)", () => {
		const bigRead = "header\n" + "line of output\n".repeat(1200) // ~14k chars > maxHotToolResultChars
		const messages: ApiMessage[] = [{ role: "user", content: "read the big file" }]
		messages.push(
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "t_read", name: "read_file", input: { path: "big.js" } } as any],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_read", content: bigRead }] },
		)
		// 3 more turns: still inside keepRecentTurns=6, but older than hotResultTurns=2.
		for (let i = 0; i < 3; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 6, pruneBlockSize: 1 })
		const firstTool = (result[2].content as any[])[0]
		expect(firstTool.content.length).toBeLessThan(bigRead.length)
		expect(firstTool.content).toContain("folded")
	})

	it("keeps a small result inside keepRecentTurns untouched by the hot window", () => {
		const small = "small output"
		const messages: ApiMessage[] = [{ role: "user", content: "run it" }]
		messages.push(
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "t_cmd", name: "execute_command", input: { command: "ls" } } as any],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_cmd", content: small }] },
		)
		for (let i = 0; i < 3; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}
		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 6, pruneBlockSize: 1 })
		expect((result[2].content as any[])[0].content).toBe(small)
	})

	it("does not treat disjoint range reads as superseded (no ping-pong)", () => {
		// Regression: supersession was path-only, so reading 1-50 then 51-80 marked 1-50
		// superseded; re-reading 1-50 then marked 51-80 superseded -> infinite re-read loop.
		const rangeA = "A\n" + "a line\n".repeat(200)
		const rangeB = "B\n" + "b line\n".repeat(200)
		const messages: ApiMessage[] = [{ role: "user", content: "read parts" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_a",
						name: "read_file",
						input: { path: "big.js", start_line: 1, end_line: 50 },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_a", content: rangeA }] },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_b",
						name: "read_file",
						input: { path: "big.js", start_line: 51, end_line: 80 },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_b", content: rangeB }] },
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const toolA = (result[2].content as any[])[0].content
		const toolB = (result[4].content as any[])[0].content
		expect(toolA).not.toContain("superseded")
		expect(toolB).not.toContain("superseded")
		expect(toolA).toBe(rangeA)
		expect(toolB).toBe(rangeB)
	})

	it("still treats an identical-range re-read as superseded", () => {
		const rangeA = "A\n" + "a line\n".repeat(200)
		const messages: ApiMessage[] = [{ role: "user", content: "read parts" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_a",
						name: "read_file",
						input: { path: "big.js", start_line: 1, end_line: 50 },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_a", content: rangeA }] },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_b",
						name: "read_file",
						input: { path: "big.js", start_line: 1, end_line: 50 },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_b", content: rangeA }] },
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const toolA = (result[2].content as any[])[0].content
		expect(toolA).toContain("superseded by a later edit or re-read")
	})

	it("keeps a tiny superseded read verbatim (folding it loses the only copy)", () => {
		const tiny = "const x = 1\nconst y = 2\n"
		const messages: ApiMessage[] = [
			{ role: "user", content: "read the file" },
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "t_read_1", name: "read_file", input: { path: "src/calc.ts" } } as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_read_1", content: tiny }] },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_edit_1",
						name: "write_to_file",
						input: { path: "src/calc.ts", content: "rewritten" },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_edit_1", content: "File written" }] },
			{ role: "assistant", content: "done" },
			{ role: "user", content: "now check again" },
			{ role: "assistant", content: "done" },
		]
		const result = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 2,
			pruneBlockSize: 2,
			maxToolResultChars: 1000,
		})
		expect((result[2].content as any[])[0].content).toBe(tiny)
	})

	it("does not treat a read taken AFTER an edit as superseded", () => {
		// Regression: supersession was path-only (editedPaths.has(path)), so every read of a
		// path became 'superseded' as soon as any edit to it existed anywhere in history —
		// including reads made after the edit. Those post-edit reads were folded to digests,
		// so the model re-read the file it had just fetched (a 10-turn verification loop).
		const freshRead = "IMPORTANT: File content truncated.\n" + "1234 | const x = 1\n".repeat(90)
		const messages: ApiMessage[] = [{ role: "user", content: "edit then verify" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t_edit",
						name: "apply_diff",
						input: { path: "src/calc.ts", diff: "some diff" },
					} as any,
				],
			},
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t_edit", content: "Applied 1 diff hunk(s)" }],
			},
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "t_read_after", name: "read_file", input: { path: "src/calc.ts" } } as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t_read_after", content: freshRead }] },
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const postEditRead = (result[4].content as any[])[0].content
		expect(postEditRead).not.toContain("superseded")
		expect(postEditRead).toBe(freshRead)
	})

	it("does not supersede an untouched-range read when the edit is elsewhere", () => {
		// Regression: an edit at line 2601 folded an earlier read of lines 1-120 to a digest,
		// so the model lost the function it was comparing against and re-read it.
		const headRead =
			"IMPORTANT: File content truncated.\n" + "51 | async function getRegionOverview(db) {\n".repeat(60)
		const tailRead = "IMPORTANT: File content truncated.\n" + "2601 | const conditions = []\n".repeat(60)
		const messages: ApiMessage[] = [{ role: "user", content: "compare then fix" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "r_head",
						name: "read_file",
						input: { path: "svc.js", start_line: 1, end_line: 120 },
					} as any,
					{
						type: "tool_use",
						id: "r_tail",
						name: "read_file",
						input: { path: "svc.js", start_line: 2590, end_line: 2700 },
					} as any,
				],
			},
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "r_head", content: headRead },
					{ type: "tool_result", tool_use_id: "r_tail", content: tailRead },
				],
			},
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "e_tail",
						name: "edit_file",
						input: { path: "svc.js", search: "x", replace: "y" },
					} as any,
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "e_tail",
						content:
							"Applied 1 search/replace operation(s) to svc.js.\nEdited region of 'svc.js' now reads (lines 2598-2610 of 3350):\n2598 | x",
					},
				],
			},
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const head = (result[2].content as any[])[0].content
		const tail = (result[2].content as any[])[1].content
		// The edit touched 2598-2610: the head read (1-120) stays verbatim, the tail read folds.
		expect(head).toBe(headRead)
		expect(tail).toContain("superseded")
	})

	it("labels anchors already shown in a bounded preview so the model does not re-read them", () => {
		// Regression: after a bounded preview printed lines 1-250 verbatim, the digest listed
		// every anchor the same way and the model re-read lines 1-75 it already had.
		const lines: string[] = []
		lines.push("function headOne(x) { return x }")
		lines.push("function headTwo(x) { return x }")
		for (let i = 0; i < 400; i++) lines.push(`function filler${i}(x) { return x }`)
		lines.push("function tailBig(db) {")
		for (let i = 0; i < 30; i++) lines.push(`\tconst q${i} = db.query(${i})`)
		lines.push("}")
		const numbered = lines.map((l, i) => `${i + 1} | ${l}`).join("\n")
		const digest = buildReadDigest(numbered, 8, { shownThroughLine: 250 })
		expect(digest).toContain("Anchors already in the text above (do NOT re-read these lines):")
		expect(digest).toContain("L1: function headOne(x) { return x }")
		expect(digest).toContain("Anchors not yet read:")
		expect(digest).toContain("tailBig")
	})

	it("ranks digest anchors by declaration size so real entry points survive the cap", () => {
		// Regression: a 3000-line service file has dozens of tiny helpers. Head/tail anchor
		// sampling filled the outline with helpers and dropped the big functions the model
		// was asked about, so it spent a turn searching for a symbol the digest had.
		const lines: string[] = []
		const push = (s: string) => lines.push(s)
		push("const A = 1")
		push("function tiny1(x) { return x }")
		push("function targetBig(db) {")
		for (let i = 0; i < 40; i++) push(`\tconst row${i} = db.query(${i})`)
		push("}")
		for (let i = 0; i < 20; i++) {
			push(`function tinyPad${i}(x) { return x + ${i} }`)
		}
		push("function finalHelper(x) { return x }")
		const numbered = lines.map((l, i) => `${i + 1} | ${l}`).join("\n")
		const digest = buildReadDigest(numbered, 6)
		expect(digest).toContain("L3: function targetBig(db) {")
		// The tail declaration is still represented.
		expect(digest).toContain("finalHelper")
	})

	it("folds an attempt_completion echo in historical turns, but keeps a feedback result", () => {
		// Regression: the model's attempt_completion result is sent twice on every later turn
		// (once in the assistant tool_use input, once in the "[TASK_COMPLETED] …" tool_result).
		const completion =
			"Added the issuedMonth filter to src/services/invoiceService.js and passed it through from the route query, keeping the existing filters intact. " +
			"SQL condition: issued_at >= $3::date AND issued_at < ($3::date + interval '1 month'). Added a regression assertion in test/invoice.test.js."
		const messages: ApiMessage[] = [
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "c1",
						name: "attempt_completion",
						input: { result: completion },
					},
				],
			},
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "c1", content: `[TASK_COMPLETED] ${completion}` }],
			},
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "c2",
						name: "attempt_completion",
						input: { result: "Second turn result." },
					},
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "c2",
						content: "[TASK_COMPLETED] <user_message>\nPlease also add a test.\n</user_message>",
					},
				],
			},
			{ role: "user", content: "next" },
			{ role: "assistant", content: "ok" },
			{ role: "user", content: "next2" },
			{ role: "assistant", content: "ok" },
		]

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 1, pruneBlockSize: 1 })
		const echo = (result[1].content as any[])[0].content
		expect(echo).toContain("earlier completion result")
		expect(echo.length).toBeLessThan(completion.length)
		// A result carrying user feedback is not an echo — it must stay verbatim.
		const feedback = (result[3].content as any[])[0].content
		expect(feedback).toContain("Please also add a test.")
	})

	it("buildReadDigest reads symbols from line-numbered read_file output", () => {
		// Regression: read_file output is "123 | code"; the symbol regexes did not strip
		// the prefix, so the digest was just "N lines." and gave the model no orientation.
		const numbered = [
			"IMPORTANT: File content truncated.",
			"Showing lines 1-50 of 3351.",
			"",
			"1 | /** header */",
			"2 | function getRegionOverview(db) {",
			"3 | \treturn db.query('x')",
			"4 | }",
			"5 | function ExportRegionRows(db) {",
			"6 | \treturn db.query('y')",
			"7 | }",
		].join("\n")
		const digest = buildReadDigest(numbered)
		expect(digest).toContain("getRegionOverview")
		expect(digest).toContain("ExportRegionRows")
		expect(digest).not.toBe("7 lines.")
		// Anchors carry the original line numbers so the model can jump straight to the range.
		expect(digest).toContain("Anchors:")
		expect(digest).toContain("L2: function getRegionOverview(db) {")
		expect(digest).toContain("L5: function ExportRegionRows(db) {")
		// Unnumbered preview headers must NOT inflate the line count.
		expect(digest.startsWith("7 lines.")).toBe(true)
	})

	it("invalidates a prior read overlapped by a secondary hunk of a multi-hunk edit", () => {
		const tailRead = "IMPORTANT: File content truncated.\n" + "500 | const y = 2\n".repeat(80)
		const messages: ApiMessage[] = [{ role: "user", content: "read then multi-hunk edit" }]
		messages.push(
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "r_tail",
						name: "read_file",
						input: { path: "big.js", start_line: 490, end_line: 550 },
					} as any,
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "r_tail", content: tailRead }] },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "e_multi",
						name: "apply_diff",
						input: { path: "big.js", diff: "multi" },
					} as any,
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "e_multi",
						content: [
							"Edited region of 'big.js' now reads (lines 10-20 of 600):",
							"10 | const a = 1",
							"",
							"Also edited — lines 500-520 of 600:",
							"500 | const y = 99",
						].join("\n"),
					},
				],
			},
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const tail = (result[2].content as any[])[0].content
		expect(tail).toContain("superseded")
	})

	it("tightens an unbounded read_file to its bounded preview range so far-away edits do not supersede it", () => {
		const preview = [
			"IMPORTANT: 'svc.js' has 3345 lines, so the default read returned a bounded preview.",
			"Showing lines 1-250 of 3345.",
			"",
			...Array.from({ length: 60 }, (_, i) => `${i + 1} | const v${i} = ${i}`),
		].join("\n")
		const messages: ApiMessage[] = [{ role: "user", content: "preview then edit far below" }]
		messages.push(
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "r_unbounded", name: "read_file", input: { path: "svc.js" } } as any],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "r_unbounded", content: preview }] },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "e_far",
						name: "apply_diff",
						input: { path: "svc.js", diff: "far" },
					} as any,
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "e_far",
						content: "Edited region of 'svc.js' now reads (lines 2598-2610 of 3345):\n2598 | const z = 1",
					},
				],
			},
		)
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		const result = pruneHistoricalToolResults(messages, { keepRecentTurns: 2, pruneBlockSize: 1 })
		const head = (result[2].content as any[])[0].content
		expect(head).not.toContain("superseded")
		expect(head).toBe(preview)
	})

	it("buildReadDigest recognizes Python def, Go func, and Rust fn declarations", () => {
		const multiLang = [
			"def fetch_orders(db):",
			"    return []",
			"func HandleRequest(w http.ResponseWriter) {",
			"}",
			"pub fn process_batch(items: &[u8]) -> usize {",
			"}",
		].join("\n")
		const digest = buildReadDigest(multiLang)
		expect(digest).toContain("L1: def fetch_orders(db):")
		expect(digest).toContain("L3: func HandleRequest")
		expect(digest).toContain("L5: pub fn process_batch")
	})

	it("defers folding moderate superseded reads inside keepRecentTurns to preserve KV prefix cache", () => {
		const moderateBody = "1 | const value = 1\n".repeat(120) // ~2.1k chars: >= MIN_SUPERSEDED_FOLD_CHARS, <= maxHotToolResultChars
		const messages: ApiMessage[] = [
			{ role: "user", content: "edit file" },
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "r1", name: "read_file", input: { path: "app.js" } }],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: moderateBody }] },
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "e1", name: "apply_diff", input: { path: "app.js", diff: "..." } }],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "e1",
						content: "Edited region of 'app.js' now reads (lines 1-10 of 120):\n1 | const value = 2",
					},
				],
			},
			{ role: "assistant", content: "done" },
			{ role: "user", content: "follow up" },
		]

		// Inside keepRecentTurns=6: moderate superseded read MUST stay verbatim (no cache cliff)
		const kept = pruneHistoricalToolResults(messages, { keepRecentTurns: 6, pruneBlockSize: 1 })
		expect((kept[2].content as any[])[0].content).toBe(moderateBody)

		// Outside keepRecentTurns=1: superseded read folds normally to digest
		const folded = pruneHistoricalToolResults(messages, { keepRecentTurns: 1, pruneBlockSize: 1 })
		expect((folded[2].content as any[])[0].content).toContain("superseded by a later edit or re-read")
	})

	it("protects small (<150 lines) non-superseded read_file slices within recent turns or recent distinct files", () => {
		const smallSlice = Array.from(
			{ length: 70 },
			(_, i) => `${1235 + i} | const line${i} = "${"x".repeat(60)}"`,
		).join("\n") // 70 lines, >5k chars (would normally fold under maxToolResultChars=4000)
		const messages: ApiMessage[] = [
			{ role: "user", content: "inspect sign" },
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "r_small", name: "read_file", input: { path: "OfficeViewModal.tsx" } },
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "r_small", content: smallSlice }] },
		]
		for (let i = 0; i < 8; i++) {
			messages.push({ role: "assistant", content: `step ${i}` }, { role: "user", content: `next ${i}` })
		}

		// Outside keepRecentTurns=2, but still within smallReadKeepTurns=12 and recentDistinctReadFiles=3
		const kept = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 2,
			pruneBlockSize: 1,
			maxToolResultChars: 4000,
		})
		expect((kept[2].content as any[])[0].content).toBe(smallSlice)

		// When explicitly opting out of small-read protection, it folds as usual
		const folded = pruneHistoricalToolResults(messages, {
			keepRecentTurns: 2,
			pruneBlockSize: 1,
			maxToolResultChars: 4000,
			smallReadKeepTurns: 0,
			recentDistinctReadFiles: 0,
		})
		expect((folded[2].content as any[])[0].content).toContain("Historical Output folded")
	})

	it("does not falsely sanitize a legitimate 3-hunk apply_diff as repetitive degeneration", () => {
		const multiHunkDiff = [
			"<<<<<<< SEARCH\n:start_line:10\n-------\nconst a = 1\n=======\nconst a = 2\n>>>>>>> REPLACE",
			"<<<<<<< SEARCH\n:start_line:40\n-------\nconst b = 1\n=======\nconst b = 2\n>>>>>>> REPLACE",
			"<<<<<<< SEARCH\n:start_line:90\n-------\nconst c = 1\n=======\nconst c = 2\n>>>>>>> REPLACE",
		].join("\n")
		const messages: ApiMessage[] = [
			{ role: "user", content: "update three hunks" },
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "d1",
						name: "apply_diff",
						input: { path: "OfficeViewModal.tsx", diff: multiHunkDiff },
					},
				],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "d1", content: "Applied" }] },
		]

		const result = pruneHistoricalToolResults(messages)
		const diff = ((result[1].content as any[])[0] as any).input.diff
		expect(diff).toBe(multiHunkDiff)
		expect(diff).not.toContain("repetitive degeneration")
	})
})
