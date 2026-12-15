// npx vitest run src/core/tools/__tests__/ToolRepetitionDetector.spec.ts

import type { ToolName } from "@mirror-vs/types"

import type { ToolUse } from "../../../shared/tools"

import { ToolRepetitionDetector } from "../ToolRepetitionDetector"

vitest.mock("../../../i18n", () => ({
	t: vitest.fn((key, options) => {
		// For toolRepetitionLimitReached key, return a message with the tool name.
		if (key === "tools:toolRepetitionLimitReached" && options?.toolName) {
			return `Mirror VS appears to be stuck in a loop, attempting the same action (${options.toolName}) repeatedly. This might indicate a problem with its current strategy.`
		}
		return key
	}),
}))

function createToolUse(name: string, displayName?: string, params: Record<string, string> = {}): ToolUse {
	return {
		type: "tool_use",
		name: (displayName || name) as ToolName,
		params,
		partial: false,
	}
}

describe("ToolRepetitionDetector", () => {
	// ===== Initialization tests =====
	describe("initialization", () => {
		it("should default to a limit of 3 if no argument provided", () => {
			const detector = new ToolRepetitionDetector()
			// We'll verify this through behavior in subsequent tests

			// First call (counter = 0)
			const result1 = detector.check(createToolUse("test", "test-tool"))
			expect(result1.allowExecution).toBe(true)

			// Second identical call (counter = 1)
			const result2 = detector.check(createToolUse("test", "test-tool"))
			expect(result2.allowExecution).toBe(true)

			// Third identical call (counter = 2)
			const result3 = detector.check(createToolUse("test", "test-tool"))
			expect(result3.allowExecution).toBe(true)

			// Fourth identical call (counter = 3) reaches the default limit
			const result4 = detector.check(createToolUse("test", "test-tool"))
			expect(result4.allowExecution).toBe(false)
		})

		it("should use the custom limit when provided", () => {
			const customLimit = 2
			const detector = new ToolRepetitionDetector(customLimit)

			// First call (counter = 0)
			const result1 = detector.check(createToolUse("test", "test-tool"))
			expect(result1.allowExecution).toBe(true)

			// Second identical call (counter = 1)
			const result2 = detector.check(createToolUse("test", "test-tool"))
			expect(result2.allowExecution).toBe(true)

			// Third identical call (counter = 2) reaches the custom limit
			const result3 = detector.check(createToolUse("test", "test-tool"))
			expect(result3.allowExecution).toBe(false)
		})
	})

	// ===== No Repetition tests =====
	describe("no repetition", () => {
		it("should allow execution for different tool calls", () => {
			const detector = new ToolRepetitionDetector()

			const result1 = detector.check(createToolUse("first", "first-tool"))
			expect(result1.allowExecution).toBe(true)
			expect(result1.askUser).toBeUndefined()

			const result2 = detector.check(createToolUse("second", "second-tool"))
			expect(result2.allowExecution).toBe(true)
			expect(result2.askUser).toBeUndefined()

			const result3 = detector.check(createToolUse("third", "third-tool"))
			expect(result3.allowExecution).toBe(true)
			expect(result3.askUser).toBeUndefined()
		})

		it("should reset the counter when different tool calls are made", () => {
			const detector = new ToolRepetitionDetector(2)

			// First call
			detector.check(createToolUse("same", "same-tool"))

			// Second identical call would reach limit of 2, but we'll make a different call
			detector.check(createToolUse("different", "different-tool"))

			// Back to the first tool - should be allowed since counter was reset
			const result = detector.check(createToolUse("same", "same-tool"))
			expect(result.allowExecution).toBe(true)
		})
	})

	// ===== Repetition Below Limit tests =====
	describe("repetition below limit", () => {
		it("should allow execution when repetition is below limit and block when limit reached", () => {
			const detector = new ToolRepetitionDetector(3)

			// First call (counter = 0)
			const result1 = detector.check(createToolUse("repeat", "repeat-tool"))
			expect(result1.allowExecution).toBe(true)

			// Second identical call (counter = 1)
			const result2 = detector.check(createToolUse("repeat", "repeat-tool"))
			expect(result2.allowExecution).toBe(true)

			// Third identical call (counter = 2)
			const result3 = detector.check(createToolUse("repeat", "repeat-tool"))
			expect(result3.allowExecution).toBe(true)

			// Fourth identical call (counter = 3) reaches limit
			const result4 = detector.check(createToolUse("repeat", "repeat-tool"))
			expect(result4.allowExecution).toBe(false)
		})
	})

	// ===== Repetition Reaches Limit tests =====
	describe("repetition reaches limit", () => {
		it("should block execution when repetition reaches the limit", () => {
			const detector = new ToolRepetitionDetector(3)

			// First call (counter = 0)
			detector.check(createToolUse("repeat", "repeat-tool"))

			// Second identical call (counter = 1)
			detector.check(createToolUse("repeat", "repeat-tool"))

			// Third identical call (counter = 2)
			detector.check(createToolUse("repeat", "repeat-tool"))

			// Fourth identical call (counter = 3) - should reach limit
			const result = detector.check(createToolUse("repeat", "repeat-tool"))

			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
			expect(result.askUser?.messageKey).toBe("mistake_limit_reached")
			expect(result.askUser?.messageDetail).toContain("repeat-tool")
		})

		it("should reset internal state after limit is reached", () => {
			const detector = new ToolRepetitionDetector(2)

			// Reach the limit
			detector.check(createToolUse("repeat", "repeat-tool"))
			detector.check(createToolUse("repeat", "repeat-tool"))
			const limitResult = detector.check(createToolUse("repeat", "repeat-tool")) // This reaches limit
			expect(limitResult.allowExecution).toBe(false)

			// Use a new tool call - should be allowed since state was reset
			const result = detector.check(createToolUse("new", "new-tool"))
			expect(result.allowExecution).toBe(true)
		})
	})

	// ===== Repetition After Limit (Post-Reset) tests =====
	describe("repetition after limit", () => {
		it("should allow execution of previously problematic tool after reset", () => {
			const detector = new ToolRepetitionDetector(2)

			// Reach the limit with a specific tool
			detector.check(createToolUse("problem", "problem-tool"))
			detector.check(createToolUse("problem", "problem-tool"))
			const limitResult = detector.check(createToolUse("problem", "problem-tool")) // This reaches limit
			expect(limitResult.allowExecution).toBe(false)

			// The same tool that previously caused problems should now be allowed
			const result = detector.check(createToolUse("problem", "problem-tool"))
			expect(result.allowExecution).toBe(true)
		})

		it("should require reaching the limit again after reset", () => {
			const detector = new ToolRepetitionDetector(2)

			// Reach the limit
			detector.check(createToolUse("repeat", "repeat-tool"))
			detector.check(createToolUse("repeat", "repeat-tool"))
			const limitResult = detector.check(createToolUse("repeat", "repeat-tool")) // This reaches limit
			expect(limitResult.allowExecution).toBe(false)

			// First call after reset
			detector.check(createToolUse("repeat", "repeat-tool"))

			// Second call after reset
			detector.check(createToolUse("repeat", "repeat-tool"))

			// Third identical call (counter = 2) should reach limit again
			const result = detector.check(createToolUse("repeat", "repeat-tool"))
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
		})
	})

	// ===== Tool Name Interpolation tests =====
	describe("tool name interpolation", () => {
		it("should include tool name in the error message", () => {
			const detector = new ToolRepetitionDetector(2)
			const toolName = "special-tool-name"

			// Reach the limit
			detector.check(createToolUse("test", toolName))
			detector.check(createToolUse("test", toolName))
			const result = detector.check(createToolUse("test", toolName))

			expect(result.allowExecution).toBe(false)
			expect(result.askUser?.messageDetail).toContain(toolName)
		})
	})

	// ===== Edge Cases =====
	describe("edge cases", () => {
		it("should handle empty tool call", () => {
			const detector = new ToolRepetitionDetector(2)

			// Create an empty tool call - a tool with no parameters
			// Use the empty tool directly in the check calls
			detector.check(createToolUse("empty-tool", "empty-tool"))
			detector.check(createToolUse("empty-tool", "empty-tool"))
			const result = detector.check(createToolUse("empty-tool", "empty-tool"))

			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
		})

		it("should handle different tool names with identical serialized JSON", () => {
			const detector = new ToolRepetitionDetector(2)

			// First, call with tool-name-1 to set up the counter
			const toolUse1 = createToolUse("tool-name-1", "tool-name-1", { param: "value" })
			detector.check(toolUse1)

			// Create a tool that will serialize to the same JSON as toolUse1
			// We need to mock the serializeToolUse method to return the same value
			const toolUse2 = createToolUse("tool-name-2", "tool-name-2", { param: "value" })

			// Override the private method to force identical serialization
			const originalSerialize = (detector as any).serializeToolUse
			;(detector as any).serializeToolUse = (tool: ToolUse) => {
				// Use string comparison for the name since it's technically an enum
				if (String(tool.name) === "tool-name-2") {
					return originalSerialize.call(detector, toolUse1) // Return the same JSON as toolUse1
				}
				return originalSerialize.call(detector, tool)
			}

			// Second call - this should be considered identical due to our mock
			const result2 = detector.check(toolUse2)
			expect(result2.allowExecution).toBe(true) // Still allowed (counter = 1)

			// Third call - should be blocked (limit is 2)
			const result3 = detector.check(toolUse2)

			// Restore the original method
			;(detector as any).serializeToolUse = originalSerialize

			// Since we're directly manipulating the internal state for testing,
			// we expect it to consider this a repetition
			expect(result3.allowExecution).toBe(false)
			expect(result3.askUser).toBeDefined()
		})

		it("should treat tools with same parameters in different order as identical", () => {
			const detector = new ToolRepetitionDetector(2)

			// First call with parameters in one order
			const toolUse1 = createToolUse("same-tool", "same-tool", { a: "1", b: "2", c: "3" })
			detector.check(toolUse1)

			// Second call with same parameters but in different order
			const toolUse2 = createToolUse("same-tool", "same-tool", { c: "3", a: "1", b: "2" })
			detector.check(toolUse2)

			// Third call - should be blocked (limit is 2)
			const toolUse3 = createToolUse("same-tool", "same-tool", { b: "2", c: "3", a: "1" })
			const result = detector.check(toolUse3)

			// Since parameters are sorted alphabetically in the serialized JSON,
			// these should be considered identical
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
		})
	})

	// ===== Explicit Nth Call Blocking tests =====
	describe("explicit Nth call blocking behavior", () => {
		it("should allow the 1st call but block on the 2nd call for limit 1", () => {
			const detector = new ToolRepetitionDetector(1)

			// First call (counter = 0) should be allowed
			const result1 = detector.check(createToolUse("tool", "tool-name"))
			expect(result1.allowExecution).toBe(true)
			expect(result1.askUser).toBeUndefined()

			// Second identical call (counter = 1) should be blocked
			const result2 = detector.check(createToolUse("tool", "tool-name"))
			expect(result2.allowExecution).toBe(false)
			expect(result2.askUser).toBeDefined()
		})

		it("should allow first 2 calls but block on the 3rd call for limit 2", () => {
			const detector = new ToolRepetitionDetector(2)

			// First call (counter = 0)
			const result1 = detector.check(createToolUse("tool", "tool-name"))
			expect(result1.allowExecution).toBe(true)

			// Second identical call (counter = 1)
			const result2 = detector.check(createToolUse("tool", "tool-name"))
			expect(result2.allowExecution).toBe(true)

			// Third identical call (counter = 2) should be blocked
			const result3 = detector.check(createToolUse("tool", "tool-name"))
			expect(result3.allowExecution).toBe(false)
			expect(result3.askUser).toBeDefined()
		})

		it("should allow first 3 calls but block on the 4th call for limit 3 (default)", () => {
			const detector = new ToolRepetitionDetector(3)

			// First call (counter = 0)
			const result1 = detector.check(createToolUse("tool", "tool-name"))
			expect(result1.allowExecution).toBe(true)

			// Second identical call (counter = 1)
			const result2 = detector.check(createToolUse("tool", "tool-name"))
			expect(result2.allowExecution).toBe(true)

			// Third identical call (counter = 2)
			const result3 = detector.check(createToolUse("tool", "tool-name"))
			expect(result3.allowExecution).toBe(true)

			// Fourth identical call (counter = 3) should be blocked
			const result4 = detector.check(createToolUse("tool", "tool-name"))
			expect(result4.allowExecution).toBe(false)
			expect(result4.askUser).toBeDefined()
		})

		it("should never block when limit is 0 (unlimited)", () => {
			const detector = new ToolRepetitionDetector(0)

			// Try many identical calls
			for (let i = 0; i < 10; i++) {
				const result = detector.check(createToolUse("tool", "tool-name"))
				expect(result.allowExecution).toBe(true)
				expect(result.askUser).toBeUndefined()
			}
		})

		it("should handle different limits correctly", () => {
			// Test with limit of 5
			const detector5 = new ToolRepetitionDetector(5)
			const tool = createToolUse("tool", "tool-name")

			// First 5 calls should be allowed
			for (let i = 0; i < 5; i++) {
				const result = detector5.check(tool)
				expect(result.allowExecution).toBe(true)
				expect(result.askUser).toBeUndefined()
			}

			// 6th call should be blocked
			const result6 = detector5.check(tool)
			expect(result6.allowExecution).toBe(false)
			expect(result6.askUser).toBeDefined()
			expect(result6.askUser?.messageKey).toBe("mistake_limit_reached")
		})

		it("should reset counter after blocking and allow new attempts", () => {
			const detector = new ToolRepetitionDetector(2)
			const tool = createToolUse("tool", "tool-name")

			// First call allowed
			expect(detector.check(tool).allowExecution).toBe(true)

			// Second call allowed
			expect(detector.check(tool).allowExecution).toBe(true)

			// Third call should block (limit is 2)
			const blocked = detector.check(tool)
			expect(blocked.allowExecution).toBe(false)

			// After blocking, counter should reset and allow new attempts
			expect(detector.check(tool).allowExecution).toBe(true)
		})

		it("should handle negative limits as 0 (unlimited)", () => {
			const detector = new ToolRepetitionDetector(-1)

			// Should behave like unlimited
			for (let i = 0; i < 5; i++) {
				const result = detector.check(createToolUse("tool", "tool-name"))
				expect(result.allowExecution).toBe(true)
				expect(result.askUser).toBeUndefined()
			}
		})
	})

	// ===== Native Protocol (nativeArgs) tests =====
	describe("native protocol with nativeArgs", () => {
		it("should differentiate read_file calls with different files in nativeArgs", () => {
			const detector = new ToolRepetitionDetector(2)

			// Create read_file tool use with nativeArgs (like native protocol does)
			const readFile1: ToolUse = {
				type: "tool_use",
				name: "read_file" as ToolName,
				params: {}, // Empty for native protocol
				partial: false,
				nativeArgs: {
					path: "file1.ts",
				},
			}

			const readFile2: ToolUse = {
				type: "tool_use",
				name: "read_file" as ToolName,
				params: {}, // Empty for native protocol
				partial: false,
				nativeArgs: {
					path: "file2.ts",
				},
			}

			// First call with file1
			expect(detector.check(readFile1).allowExecution).toBe(true)

			// Second call with file2 - should be treated as different
			expect(detector.check(readFile2).allowExecution).toBe(true)

			// Third call with file1 again - should reset counter
			expect(detector.check(readFile1).allowExecution).toBe(true)
		})

		it("should detect repetition when same files are read multiple times with nativeArgs", () => {
			const detector = new ToolRepetitionDetector(2)

			// Create identical read_file tool uses
			const readFile: ToolUse = {
				type: "tool_use",
				name: "read_file" as ToolName,
				params: {}, // Empty for native protocol
				partial: false,
				nativeArgs: {
					path: "same-file.ts",
				},
			}

			// First call allowed
			expect(detector.check(readFile).allowExecution).toBe(true)

			// Second call allowed
			expect(detector.check(readFile).allowExecution).toBe(true)

			// Third identical call should be blocked (limit is 2)
			const result = detector.check(readFile)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
		})

		it("should treat different slice offsets as distinct read_file calls", () => {
			const detector = new ToolRepetitionDetector(2)

			const readFile1: ToolUse = {
				type: "tool_use",
				name: "read_file" as ToolName,
				params: {},
				partial: false,
				nativeArgs: {
					path: "a.ts",
					offset: 1,
					limit: 2000,
				},
			}

			const readFile2: ToolUse = {
				type: "tool_use",
				name: "read_file" as ToolName,
				params: {},
				partial: false,
				nativeArgs: {
					path: "a.ts",
					offset: 2001,
					limit: 2000,
				},
			}

			// Different offsets should be treated as different calls
			expect(detector.check(readFile1).allowExecution).toBe(true)
			expect(detector.check(readFile2).allowExecution).toBe(true)
		})

		it("should handle tools with both params and nativeArgs", () => {
			const detector = new ToolRepetitionDetector(2)

			const tool1: ToolUse = {
				type: "tool_use",
				name: "execute_command" as ToolName,
				params: { command: "ls" },
				partial: false,
				nativeArgs: {
					command: "ls",
					cwd: "/home/user",
				},
			}

			const tool2: ToolUse = {
				type: "tool_use",
				name: "execute_command" as ToolName,
				params: { command: "ls" },
				partial: false,
				nativeArgs: {
					command: "ls",
					cwd: "/home/admin",
				},
			}

			// Different cwd in nativeArgs should make these different
			expect(detector.check(tool1).allowExecution).toBe(true)
			expect(detector.check(tool2).allowExecution).toBe(true)
		})

		it("should handle tools with only params (no nativeArgs)", () => {
			const detector = new ToolRepetitionDetector(2)

			const legacyTool = createToolUse("read_file", "read_file", { path: "test.txt" })

			// Should work the same as before
			expect(detector.check(legacyTool).allowExecution).toBe(true)
			expect(detector.check(legacyTool).allowExecution).toBe(true)

			const result = detector.check(legacyTool)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
		})

		it("should not trigger CLI loop detection on sleep and echo polling commands", () => {
			const detector = new ToolRepetitionDetector(2)

			// Running multiple sleep/echo calls while polling should be allowed
			for (let i = 0; i < 8; i++) {
				const sleepCmd = createToolUse("execute_command", "execute_command", { command: `sleep ${i + 1}` })
				expect(detector.check(sleepCmd).allowExecution).toBe(true)
			}
		})

		it("should allow consecutive execute_command calls with different commands even if they share the same base command", () => {
			const detector = new ToolRepetitionDetector(2)

			for (let i = 0; i < 6; i++) {
				const cmd = createToolUse("execute_command", "execute_command", {
					command: `cd /workspace && git show HEAD:file${i}.ts`,
				})
				expect(detector.check(cmd).allowExecution).toBe(true)
			}

			// Only block when the exact same command/params are repeated consecutively past the limit
			const sameCmd = createToolUse("execute_command", "execute_command", { command: "firebase deploy" })
			expect(detector.check(sameCmd).allowExecution).toBe(true)
			expect(detector.check(sameCmd).allowExecution).toBe(true)
			const blocked = detector.check(sameCmd)
			expect(blocked.allowExecution).toBe(false)
			expect(blocked.askUser?.messageDetail).toContain("execute_command")
		})

		it("should detect alternating 2-tool loops (A -> B -> A -> B -> A -> B)", () => {
			const detector = new ToolRepetitionDetector(3)
			const toolA = createToolUse("read_file", "read_file", { path: "src/a.ts" })
			const toolB = createToolUse("read_file", "read_file", { path: "src/b.ts" })

			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolA).allowExecution).toBe(true)

			// 6th call completes the 3rd A-B cycle and should be blocked
			const result = detector.check(toolB)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
			expect(result.askUser?.messageDetail).toContain("Alternating tool repetition loop detected")
		})

		it("should detect 3-step cyclic tool loops (A -> B -> C -> A -> B -> C -> A -> B -> C)", () => {
			const detector = new ToolRepetitionDetector(3)
			const toolA = createToolUse("read_file", "read_file", { path: "src/a.ts" })
			const toolB = createToolUse("edit_file", "edit_file", { path: "src/b.ts" })
			const toolC = createToolUse("execute_command", "execute_command", { command: "npm test" })

			// 2 full cycles (6 calls)
			for (let i = 0; i < 2; i++) {
				expect(detector.check(toolA).allowExecution).toBe(true)
				expect(detector.check(toolB).allowExecution).toBe(true)
				expect(detector.check(toolC).allowExecution).toBe(true)
			}

			// 3rd cycle: A and B allowed
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)

			// 9th call completes the 3rd A-B-C cycle and should be blocked
			const result = detector.check(toolC)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
			expect(result.askUser?.messageDetail).toContain("Cyclic tool repetition loop detected across 3 tools")
		})

		it("should detect 4-step cyclic tool loops (A -> B -> C -> D -> A -> B -> C -> D)", () => {
			const detector = new ToolRepetitionDetector(3)
			const toolA = createToolUse("read_file", "read_file", { path: "src/a.ts" })
			const toolB = createToolUse("search_files", "search_files", { path: "src" })
			const toolC = createToolUse("edit_file", "edit_file", { path: "src/c.ts" })
			const toolD = createToolUse("execute_command", "execute_command", { command: "tsc" })

			// 1st cycle (4 calls)
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolC).allowExecution).toBe(true)
			expect(detector.check(toolD).allowExecution).toBe(true)

			// 2nd cycle: A, B, C allowed
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolC).allowExecution).toBe(true)

			// 8th call completes the 2nd A-B-C-D cycle and should be blocked
			const result = detector.check(toolD)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
			expect(result.askUser?.messageDetail).toContain("Cyclic tool repetition loop detected across 4 tools")
		})

		it("should detect 5-step cyclic tool loops (A -> B -> C -> D -> E -> A -> B -> C -> D -> E)", () => {
			const detector = new ToolRepetitionDetector(3)
			const toolA = createToolUse("read_file", "read_file", { path: "src/App.tsx" })
			const toolB = createToolUse("read_file", "read_file", { path: "src/Sidebar.tsx" })
			const toolC = createToolUse("read_file", "read_file", { path: "src/Dashboard.tsx" })
			const toolD = createToolUse("search_files", "search_files", { path: "src/api" })
			const toolE = createToolUse("read_file", "read_file", { path: "src/types.ts" })

			// 1st cycle (5 calls)
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolC).allowExecution).toBe(true)
			expect(detector.check(toolD).allowExecution).toBe(true)
			expect(detector.check(toolE).allowExecution).toBe(true)

			// 2nd cycle: A, B, C, D allowed
			expect(detector.check(toolA).allowExecution).toBe(true)
			expect(detector.check(toolB).allowExecution).toBe(true)
			expect(detector.check(toolC).allowExecution).toBe(true)
			expect(detector.check(toolD).allowExecution).toBe(true)

			// 10th call completes the 2nd A-B-C-D-E cycle and must be blocked
			const result = detector.check(toolE)
			expect(result.allowExecution).toBe(false)
			expect(result.askUser).toBeDefined()
			expect(result.askUser?.messageDetail).toContain("Cyclic tool repetition loop detected across 5 tools")
		})

		it("should allow genuine exploration across many different files without blocking", () => {
			const detector = new ToolRepetitionDetector(3)

			// Reading 15 different files across a project must be completely allowed
			for (let i = 1; i <= 15; i++) {
				const tool = createToolUse("read_file", "read_file", { path: `src/module_${i}.ts` })
				const res = detector.check(tool)
				expect(res.allowExecution).toBe(true)
				expect(res.askUser).toBeUndefined()
			}
		})

		it("should detect spatial proximity GUI loops on jittered device_action clicks within +/-15px", () => {
			const detector = new ToolRepetitionDetector(3)

			const clicks = [
				{ x: 400, y: 300 },
				{ x: 406, y: 295 },
				{ x: 394, y: 308 },
			]
			for (const c of clicks) {
				const res = detector.check({
					type: "tool_use",
					name: "device_action" as ToolName,
					params: {},
					nativeArgs: { action: "click", x: c.x, y: c.y },
					partial: false,
				})
				expect(res.allowExecution).toBe(true)
			}

			// 4th jittered click hits limit=3 spatial loop guard
			const blocked = detector.check({
				type: "tool_use",
				name: "device_action" as ToolName,
				params: {},
				nativeArgs: { action: "click", x: 402, y: 301 },
				partial: false,
			})
			expect(blocked.allowExecution).toBe(false)
			expect(blocked.askUser?.messageDetail).toContain("spatial GUI loop")
		})

		it("should allow distant device_action clicks (>15px apart)", () => {
			const detector = new ToolRepetitionDetector(3)
			const coords = [
				{ x: 100, y: 100 },
				{ x: 250, y: 100 },
				{ x: 250, y: 350 },
				{ x: 500, y: 400 },
				{ x: 750, y: 200 },
			]
			for (const c of coords) {
				const res = detector.check({
					type: "tool_use",
					name: "device_action" as ToolName,
					params: {},
					nativeArgs: { action: "click", x: c.x, y: c.y },
					partial: false,
				})
				expect(res.allowExecution).toBe(true)
			}
		})
	})
})
