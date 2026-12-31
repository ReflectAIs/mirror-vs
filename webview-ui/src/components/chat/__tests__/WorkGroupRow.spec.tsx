import React from "react"
import { render, screen, fireEvent } from "@testing-library/react"
import type { MirrorMessage } from "@mirror-vs/types"

import { WorkGroupRow, formatWorkDuration } from "../WorkGroupRow"
import {
	getLatestReasoningIndicesByRun,
	groupWorkMessages,
	mergeOptimisticUserMessages,
} from "../hooks/useChatMessages"

describe("WorkGroupRow & groupWorkMessages", () => {
	it("formats duration cleanly", () => {
		expect(formatWorkDuration(500)).toBe("1s")
		expect(formatWorkDuration(18_000)).toBe("18s")
		expect(formatWorkDuration(75_000)).toBe("1m 15s")
	})

	it("keeps only the last reasoning row in each contiguous run", () => {
		const messages = [
			{ type: "say", say: "reasoning", ts: 1000, text: "a" },
			{ type: "say", say: "reasoning", ts: 2000, text: "b" },
			{ type: "say", say: "reasoning", ts: 3000, text: "c" },
			{ type: "say", say: "text", ts: 4000, text: "answer" },
			{ type: "say", say: "reasoning", ts: 5000, text: "d" },
			{ type: "say", say: "reasoning", ts: 6000, text: "e" },
		] as MirrorMessage[]

		expect([...getLatestReasoningIndicesByRun(messages)]).toEqual([2, 5])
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

	it("keeps an optimistic user message between work rows at its timestamp position", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "reasoning", ts: 1000, text: "first work" },
			{ type: "say", say: "reasoning", ts: 3000, text: "second work" },
		]
		const optimistic: MirrorMessage[] = [{ type: "say", say: "user_feedback", ts: 2000, text: "steer task" }]

		const grouped = groupWorkMessages(mergeOptimisticUserMessages(messages, optimistic))
		expect(grouped.map((message) => message.say)).toEqual(["work_group", "user_feedback", "work_group"])
		expect(grouped[1].text).toBe("steer task")
	})

	it("keeps <work_note> inside work_group while keeping normal text visible outside and starting a new work_group below", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "debug issue" },
			{ type: "say", say: "reasoning", ts: 2000, text: "thinking" },
			{ type: "say", say: "text", ts: 3000, text: "<work_note>Let me read the output file.</work_note>" },
			{ type: "ask", ask: "command", ts: 6000, text: "cat out.log", isAnswered: true },
			{ type: "say", say: "text", ts: 9000, text: "Found the root cause in `_callOpenRouter`." },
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

	it("shows updateTodoList as an inline steps pill inside WorkGroupRow and expands the checklist on click", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "fix it" },
			{
				type: "ask",
				ask: "tool",
				ts: 2000,
				text: JSON.stringify({
					tool: "updateTodoList",
					todos: [
						{ id: "1", content: "Inspect code", status: "completed" },
						{ id: "2", content: "Apply fix", status: "completed" },
						{ id: "3", content: "Run tests", status: "in_progress" },
					],
				}),
				isAnswered: true,
			},
			{ type: "ask", ask: "command", ts: 3000, text: "npm test", isAnswered: true },
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped).toHaveLength(2)
		expect(grouped[0].say).toBe("user_feedback")
		expect((grouped[1] as any).say).toBe("work_group")

		render(
			<WorkGroupRow
				items={(grouped[1] as any).workGroupItems}
				durationMs={2000}
				renderItem={(item) => <div>{item.ask}</div>}
			/>,
		)

		const pill = screen.getByTestId("work-group-steps-pill")
		expect(pill).toHaveTextContent("2/3 steps")
		expect(screen.queryByTestId("work-group-steps-list")).toBeNull()

		fireEvent.click(pill)
		const list = screen.getByTestId("work-group-steps-list")
		expect(list).toHaveTextContent("Inspect code")
		expect(list).toHaveTextContent("Apply fix")
		expect(list).toHaveTextContent("Run tests")
	})

	it("does not render in-progress api_req_started items inside expanded WorkGroupRow", () => {
		const items: MirrorMessage[] = [
			{ type: "ask", ask: "command", ts: 100_000, text: "npm test", isAnswered: true },
			{ type: "say", say: "api_req_started", ts: 101_000, text: "{}" },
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

	it("preserves expanded state across unmount/remount during streaming", () => {
		const items: MirrorMessage[] = [
			{ type: "ask", ask: "command", ts: 200_000, text: "npm test", isAnswered: true },
		]
		const { unmount } = render(
			<WorkGroupRow
				items={items}
				durationMs={1000}
				isWorking={true}
				renderItem={(item) => <div data-testid="persisted-item">{item.ask}</div>}
			/>,
		)

		fireEvent.click(screen.getByRole("button"))
		expect(screen.getByTestId("persisted-item")).toBeInTheDocument()
		unmount()

		render(
			<WorkGroupRow
				items={items}
				durationMs={2000}
				isWorking={true}
				renderItem={(item) => <div data-testid="persisted-item">{item.ask}</div>}
			/>,
		)
		expect(screen.getByTestId("persisted-item")).toBeInTheDocument()
	})

	it("keeps errored api_req_started and active retry errors outside work_group when new errors arrive", () => {
		const messages: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "Run task" },
			{
				type: "say",
				say: "api_req_started",
				ts: 2000,
				text: JSON.stringify({ apiRequestFailedMessage: "400 Provider error" }),
			},
			{
				type: "say",
				say: "api_req_retry_delayed",
				ts: 3000,
				text: "400\nProvider error\n<retry_timer>16</retry_timer>",
				partial: true,
			},
			{
				type: "say",
				say: "api_req_started",
				ts: 4000,
				text: JSON.stringify({ streamingFailedMessage: "400 Provider error" }),
			},
		]

		const grouped = groupWorkMessages(messages)
		expect(grouped.some((m: any) => m.say === "work_group")).toBe(false)
		expect(grouped).toHaveLength(4)
	})

	it("shows active api_req_started inside work_group immediately and includes reasoning duration in workGroupDurationMs", () => {
		const activeOnly: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "Hello" },
			{ type: "say", say: "api_req_started", ts: 2000, text: JSON.stringify({ request: "..." }) },
		]
		const activeGrouped = groupWorkMessages(activeOnly)
		expect((activeGrouped[1] as any).say).toBe("work_group")

		const withReasoningDuration: MirrorMessage[] = [
			{ type: "say", say: "user_feedback", ts: 1000, text: "Hello" },
			{ type: "say", say: "api_req_started", ts: 2000, text: JSON.stringify({ cost: 0.01 }) },
			{ type: "say", say: "reasoning", ts: 2500, text: "Thinking...", duration: 15_000 } as any,
		]
		const finishedGrouped = groupWorkMessages(withReasoningDuration)
		expect((finishedGrouped[1] as any).say).toBe("work_group")
		expect((finishedGrouped[1] as any).workGroupDurationMs).toBe(15_500)
	})

	describe("work panel auto-scroll", () => {
		// Unique group keys per test: WorkGroupRow caches expanded state in a module-level
		// Map keyed by items[0].ts, so reusing timestamps would leak state between tests.
		const makeItems = (base: number): MirrorMessage[] => [
			{ type: "ask", ask: "command", ts: base, text: "ls", isAnswered: true },
			{ type: "ask", ask: "command", ts: base + 1000, text: "pwd", isAnswered: true },
		]

		function mockScrollMetrics(el: HTMLElement, scrollHeight: number, clientHeight: number) {
			Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true })
			Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true })
		}

		const flushFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

		it("scrolls the panel to the bottom when it is opened", async () => {
			// jsdom does not implement Element.scrollTo, so install it before spying.
			// Collapsing unmounts the panel and re-opening mounts a fresh node, so spy on the
			// prototype to catch whichever node the open effect ends up scrolling.
			const originalScrollTo = (HTMLElement.prototype as any).scrollTo
			;(HTMLElement.prototype as any).scrollTo = () => {}
			const scrollTo = vi.spyOn(HTMLElement.prototype as any, "scrollTo").mockImplementation(() => {})
			const scrollHeightSpy = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000)

			try {
				const { container } = render(
					<WorkGroupRow
						items={makeItems(10_000)}
						durationMs={1000}
						renderItem={(item) => <div>{item.ask}</div>}
					/>,
				)
				fireEvent.click(screen.getByRole("button"))
				await flushFrame()

				expect(container.querySelector('[data-testid="work-group-scroll"]')).toBeTruthy()

				// Collapse then re-open so the open effect runs with metrics in place.
				fireEvent.click(screen.getByRole("button"))
				fireEvent.click(screen.getByRole("button"))
				await flushFrame()

				expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "auto" })
			} finally {
				scrollTo.mockRestore()
				scrollHeightSpy.mockRestore()
				if (originalScrollTo === undefined) {
					delete (HTMLElement.prototype as any).scrollTo
				} else {
					;(HTMLElement.prototype as any).scrollTo = originalScrollTo
				}
			}
		})

		it("stops following new output after the user scrolls up", async () => {
			const items = makeItems(20_000)
			const { container, rerender } = render(
				<WorkGroupRow items={items} durationMs={1000} renderItem={(item) => <div>{item.ask}</div>} />,
			)
			fireEvent.click(screen.getByRole("button"))
			await flushFrame()

			const panel = container.querySelector('[data-testid="work-group-scroll"]') as HTMLElement
			mockScrollMetrics(panel, 1000, 200)
			const scrollTo = vi.fn()
			panel.scrollTo = scrollTo

			// User scrolls up: far from the bottom.
			panel.scrollTop = 100
			fireEvent.scroll(panel)
			scrollTo.mockClear()

			rerender(
				<WorkGroupRow
					items={[...items, { type: "ask", ask: "command", ts: 21_000, text: "whoami", isAnswered: true }]}
					durationMs={1000}
					renderItem={(item) => <div>{item.ask}</div>}
				/>,
			)
			await flushFrame()

			expect(scrollTo).not.toHaveBeenCalled()
		})
	})
})
