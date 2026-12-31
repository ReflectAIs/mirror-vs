import { describe, expect, it } from "vitest"

import {
	buildEscalationReminder,
	ACTION_PACING_THRESHOLD,
	EMPTY_TOOL_CALL_TRACKER,
	ESCALATION_THRESHOLD,
	labelForToolCall,
	PLAN_GATE_TOOL_CALLS,
	signatureForToolCall,
	trackToolCall,
} from "../escalation"

const FAIL_OUTPUT = "sh: pnpm: command not found"
const OK_OUTPUT = "done"

describe("signatureForToolCall", () => {
	it("is order-independent for argument keys", () => {
		expect(signatureForToolCall("read_file", { path: "a.ts", start_line: 1 })).toBe(
			signatureForToolCall("read_file", { start_line: 1, path: "a.ts" }),
		)
	})

	it("changes when an argument value changes", () => {
		expect(signatureForToolCall("read_file", { path: "a.ts" })).not.toBe(
			signatureForToolCall("read_file", { path: "b.ts" }),
		)
	})

	it("survives circular values without throwing", () => {
		const circular: Record<string, unknown> = {}
		circular.self = circular
		expect(() => signatureForToolCall("x", circular)).not.toThrow()
	})
})

describe("labelForToolCall", () => {
	it("prefers the command and bounds its length", () => {
		const label = labelForToolCall("execute_command", { command: "x".repeat(500) })
		expect(label.startsWith("execute_command (")).toBe(true)
		expect(label.length).toBeLessThanOrEqual("execute_command (".length + 120 + 1)
	})

	it("falls back to the tool name alone", () => {
		expect(labelForToolCall("list_files", {})).toBe("list_files")
	})
})

describe("trackToolCall", () => {
	it("counts real work calls and ignores bookkeeping tools", () => {
		let tracker = trackToolCall(undefined, "read_file", { path: "a.ts" }, OK_OUTPUT)
		expect(tracker.total).toBe(1)
		tracker = trackToolCall(tracker, "record_finding", { key: "k", text: "t" }, OK_OUTPUT)
		expect(tracker.total).toBe(1)
		tracker = trackToolCall(tracker, "update_todo_list", { todos: "[ ] a" }, OK_OUTPUT)
		expect(tracker.total).toBe(1)
	})

	it("counts identical failures in a row", () => {
		const call = { command: "pnpm test" }
		let tracker = trackToolCall(undefined, "execute_command", call, FAIL_OUTPUT)
		expect(tracker.identicalFailures).toBe(1)
		tracker = trackToolCall(tracker, "execute_command", call, FAIL_OUTPUT)
		expect(tracker.identicalFailures).toBe(2)
		expect(tracker.total).toBe(2)
	})

	it("resets the streak when the call changes", () => {
		const tracker = trackToolCall(undefined, "execute_command", { command: "pnpm test" }, FAIL_OUTPUT)
		const next = trackToolCall(tracker, "execute_command", { command: "pnpm build" }, FAIL_OUTPUT)
		expect(next.identicalFailures).toBe(1)
	})

	it("resets the streak on success", () => {
		const call = { command: "pnpm test" }
		let tracker = trackToolCall(undefined, "execute_command", call, FAIL_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", call, OK_OUTPUT)
		expect(tracker.identicalFailures).toBe(0)
		expect(tracker.total).toBe(2)
	})
})

describe("buildEscalationReminder", () => {
	it("is empty for a fresh tracker with a todo list", () => {
		expect(buildEscalationReminder(EMPTY_TOOL_CALL_TRACKER, { hasTodoList: true })).toBe("")
	})

	it("is empty when no tracker exists", () => {
		expect(buildEscalationReminder(undefined, { hasTodoList: false })).toBe("")
	})

	it("stays quiet on a single failure", () => {
		const tracker = trackToolCall(undefined, "execute_command", { command: "pnpm test" }, FAIL_OUTPUT)
		expect(tracker.identicalFailures).toBeLessThan(ESCALATION_THRESHOLD)
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toBe("")
	})

	it("escalates a repeated identical failure", () => {
		const call = { command: "pnpm test" }
		let tracker = trackToolCall(undefined, "execute_command", call, FAIL_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", call, FAIL_OUTPUT)
		const reminder = buildEscalationReminder(tracker, { hasTodoList: true })
		expect(reminder).toContain("REPEATED FAILURE")
		expect(reminder).toContain("pnpm test")
		expect(reminder).toContain("ask_followup_question")
		expect(reminder).not.toContain("PLAN GATE")
	})

	it("asks for a todo list after the plan gate without one", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < PLAN_GATE_TOOL_CALLS; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		const reminder = buildEscalationReminder(tracker, { hasTodoList: false })
		expect(reminder).toContain("PLAN GATE")
		expect(reminder).toContain("update_todo_list")
	})

	it("asks for a todo list only once per task", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < PLAN_GATE_TOOL_CALLS + 6; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: false, planGateAnnounced: true })).not.toContain(
			"PLAN GATE",
		)
	})

	it("stops gating once files have been edited", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < PLAN_GATE_TOOL_CALLS + 4; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		// PLAN GATE is suppressed after an edit, but a long post-edit read streak still
		// triggers ACTION PACING (the verification loop).
		const reminder = buildEscalationReminder(tracker, { hasTodoList: false, hasEdited: true })
		expect(reminder).not.toContain("PLAN GATE")
		expect(reminder).toContain("ACTION PACING")
	})

	it("fires ACTION PACING on a post-edit verification read loop", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		tracker = trackToolCall(tracker, "apply_diff", { path: "a.ts", diff: "" }, OK_OUTPUT)
		for (let i = 0; i < ACTION_PACING_THRESHOLD; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: "a.ts", start_line: i * 10 + 1 }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: true, hasEdited: true })).toContain("ACTION PACING")
	})

	it("stays quiet once a todo list exists", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < PLAN_GATE_TOOL_CALLS + 2; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).not.toContain("PLAN GATE")
	})

	it("fires ACTION PACING at multiples of ACTION_PACING_THRESHOLD for read-only & shell-read streaks", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < ACTION_PACING_THRESHOLD - 1; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toBe("")

		tracker = trackToolCall(tracker, "execute_command", { command: "sed -n '1,20p' a.js" }, OK_OUTPUT)
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toContain("ACTION PACING")

		// Resets on edit
		tracker = trackToolCall(tracker, "apply_diff", { path: "a.js", diff: "" }, OK_OUTPUT)
		expect(tracker.consecutiveReadOnly).toBe(0)
	})

	it("fires ACTION PACING even when batched parallel reads jump past an exact threshold multiple", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		for (let i = 0; i < 4; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toBe("")
		// Simulate a 3-read batch jumping streak from 4 -> 7 (skipping exact multiple 6)
		for (let i = 4; i < 7; i++) {
			tracker = trackToolCall(tracker, "read_file", { path: `f${i}.ts` }, OK_OUTPUT)
		}
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toContain("ACTION PACING")
		// Once bucket 1 is recorded, stay quiet until crossing 12
		tracker = { ...tracker!, lastActionPacingBucket: 1 }
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toBe("")
	})

	it("counts find/ls/git-log as inspection calls and excludes mutating shell commands", () => {
		let tracker = undefined as ReturnType<typeof trackToolCall> | undefined
		tracker = trackToolCall(tracker, "read_file", { path: "a.ts" }, OK_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", { command: "git log -n 5" }, OK_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", { command: "find . -name '*.ts' 2>/dev/null" }, OK_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", { command: "ls -la src" }, OK_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", { command: "grep -rn foo src 2>&1" }, OK_OUTPUT)
		tracker = trackToolCall(tracker, "execute_command", { command: "git status" }, OK_OUTPUT)
		expect(tracker.consecutiveReadOnly).toBe(6)
		expect(buildEscalationReminder(tracker, { hasTodoList: true })).toContain("ACTION PACING")

		// Mutating find -exec / redirect must reset consecutiveReadOnly
		const afterExec = trackToolCall(
			tracker,
			"execute_command",
			{ command: "find . -name '*.tmp' -delete" },
			OK_OUTPUT,
		)
		expect(afterExec.consecutiveReadOnly).toBe(0)
		const afterRedirect = trackToolCall(tracker, "execute_command", { command: "ls -la > out.txt" }, OK_OUTPUT)
		expect(afterRedirect.consecutiveReadOnly).toBe(0)
	})
})
