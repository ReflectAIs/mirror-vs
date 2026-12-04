import React from "react"
import { render, screen, fireEvent } from "@testing-library/react"
import type { MirrorMessage } from "@mirror-vs/types"

import { WorkGroupRow, formatWorkDuration } from "../WorkGroupRow"
import { groupWorkMessages } from "../hooks/useChatMessages"

describe("WorkGroupRow & groupWorkMessages", () => {
	it("formats duration cleanly", () => {
		expect(formatWorkDuration(500)).toBe("1s")
		expect(formatWorkDuration(18_000)).toBe("18s")
		expect(formatWorkDuration(75_000)).toBe("1m 15s")
	})

	it("groups consecutive completed work steps into a single work_group between user and assistant messages", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "fix bug" },
			{ type: "say", say: "reasoning", ts: 2000, text: "thinking..." },
			{ type: "ask", ask: "command", ts: 5000, text: "npm test", isAnswered: true },
			{ type: "say", say: "terminal_callback", ts: 12000, text: "done" },
			{ type: "say", say: "text", ts: 15000, text: "All fixed!" },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(3)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")
		expect((grouped[1] as any).workGroupItems).toHaveLength(3)
		expect((grouped[1] as any).workGroupDurationMs).toBe(10_000)
		expect(grouped[2].say).toBe("text")
	})

	it("folds brief intermediate narration into the work_group while keeping substantive updates visible", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "debug issue" },
			{ type: "say", say: "reasoning", ts: 2000, text: "thinking" },
			{ type: "say", say: "text", ts: 3000, text: "Let me read the output file." },
			{ type: "ask", ask: "command", ts: 6000, text: "cat out.log", isAnswered: true },
			{ type: "say", say: "text", ts: 9000, text: "## Root Cause\nFound the bug in `_callOpenRouter`." },
			{ type: "ask", ask: "command", ts: 10000, text: "pnpm test", isAnswered: true },
			{ type: "say", say: "text", ts: 15000, text: "All tests pass!" },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(5)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")
		expect((grouped[1] as any).workGroupItems).toHaveLength(3)
		expect(grouped[2].say).toBe("text")
		expect((grouped[3] as any).say).toBe("work_group")
		expect(grouped[4].say).toBe("text")
	})

	it("does not split consecutive tool calls on finished rate-limit or empty text messages", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "run tests" },
			{ type: "ask", ask: "tool", ts: 2000, text: '{"tool":"listFiles"}', isAnswered: true },
			{ type: "say", say: "api_req_rate_limit_wait", ts: 3000, partial: false, text: '{"seconds":0}' },
			{ type: "ask", ask: "command", ts: 4000, text: "ls -la", isAnswered: true },
			{ type: "say", say: "text", ts: 4500, text: "" },
			{ type: "ask", ask: "command", ts: 6000, text: "npm test", isAnswered: true },
			{ type: "say", say: "api_req_rate_limit_wait", ts: 7000, partial: true, text: '{"seconds":3}' },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(3)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")
		expect((grouped[1] as any).workGroupDurationMs).toBe(4000)
		expect(grouped[2].say).toBe("api_req_rate_limit_wait")
	})

	it("deduplicates immediate command+callback pairs but preserves later callbacks after other steps", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "check" },
			{ type: "ask", ask: "command", ts: 2000, text: "echo hi", isAnswered: true },
			{
				type: "say",
				say: "terminal_callback",
				ts: 2500,
				text: "[Terminal Callback: Background process for 'echo hi' finished in '.'. Exit code: 0]",
			},
			{ type: "ask", ask: "command", ts: 3000, text: "npm test", isAnswered: true },
			{ type: "ask", ask: "tool", ts: 4000, text: '{"tool":"readFile"}', isAnswered: true },
			{
				type: "say",
				say: "terminal_callback",
				ts: 9000,
				text: "[Terminal Callback: Background process for 'npm test' finished in '.'. Exit code: 0]",
			},
			{ type: "say", say: "text", ts: 10000, text: "Done" },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(3)
		const items = (grouped[1] as any).workGroupItems as MirrorMessage[]
		// echo hi's immediate callback was deduplicated; npm test's later callback was kept
		expect(items).toHaveLength(4)
		expect(items.filter((m) => m.say === "terminal_callback")).toHaveLength(1)
	})

	it("keeps active unanswered tool/command asks inside work_group so Worked/headline is always visible", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "run deploy" },
			{ type: "say", say: "reasoning", ts: 2000, text: "checking" },
			{ type: "ask", ask: "command", ts: 3000, text: "rm -rf dist", isAnswered: false },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(2)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")
		expect((grouped[1] as any).workGroupItems).toHaveLength(2)
	})

	it("renders collapsed by default and expands nested items on click", () => {
		const items: MirrorMessage[] = [
			{ type: "say", say: "reasoning", ts: 1000, text: "Thinking step" },
			{ type: "ask", ask: "command", ts: 19000, text: "pnpm test", isAnswered: true },
		]

		render(
			<WorkGroupRow
				items={items}
				durationMs={18_000}
				renderItem={(item) => <div data-testid="work-item">{item.text}</div>}
			/>,
		)

		const toggle = screen.getByRole("button", { name: /Worked for 18s/i })
		expect(toggle).toBeInTheDocument()
		expect(screen.queryByTestId("work-item")).not.toBeInTheDocument()

		fireEvent.click(toggle)
		expect(screen.getAllByTestId("work-item")).toHaveLength(2)
	})

	it("shows a live headline while working and collapsed", () => {
		const items: MirrorMessage[] = [
			{ type: "ask", ask: "command", ts: Date.now() - 4000, text: "npm test", isAnswered: true },
		]

		render(
			<WorkGroupRow
				items={items}
				durationMs={4000}
				isWorking={true}
				renderItem={(item) => <div>{item.text}</div>}
			/>,
		)

		expect(screen.getByRole("button", { name: /Running npm test\s+\d+s/i })).toBeInTheDocument()
	})

	it("keeps trailing active api_req_started inside work_group instead of splitting out a second Working row", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "check" },
			{ type: "say", say: "reasoning", ts: 2000, text: "thinking" },
			{ type: "ask", ask: "tool", ts: 3000, text: '{"tool":"readFile","path":"src/app.ts"}', isAnswered: true },
			{ type: "say", say: "api_req_started", ts: 8000, text: "{}" },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(2)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")
		expect((grouped[1] as any).workGroupItems).toHaveLength(3)
	})

	it("keeps updateTodoList visible outside work_group", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "fix it" },
			{
				type: "ask",
				ask: "tool",
				ts: 2000,
				text: JSON.stringify({
					tool: "updateTodoList",
					todos: [{ id: "1", content: "Inspect code", status: "in_progress" }],
				}),
				isAnswered: true,
			},
			{ type: "ask", ask: "command", ts: 3000, text: "npm test", isAnswered: true },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(3)
		expect(grouped[0].say).toBe("user_feedback")
		expect(grouped[1].ask).toBe("tool")
		expect((grouped[2] as any).say).toBe("work_group")
	})

	it("does not render in-progress api_req_started items inside expanded WorkGroupRow", () => {
		const items: MirrorMessage[] = [
			{ type: "ask", ask: "command", ts: 1000, text: "npm test", isAnswered: true },
			{ type: "say", say: "api_req_started", ts: 2000, text: "{}" },
		]

		render(
			<WorkGroupRow
				items={items}
				durationMs={1000}
				isWorking={true}
				renderItem={(item) => <div data-testid="work-item">{item.say || item.ask}</div>}
			/>,
		)

		fireEvent.click(screen.getByRole("button"))
		const rendered = screen.getAllByTestId("work-item")
		expect(rendered).toHaveLength(1)
		expect(rendered[0]).toHaveTextContent("command")
	})
})
