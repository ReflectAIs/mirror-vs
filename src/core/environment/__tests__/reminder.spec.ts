import { describe, expect, it } from "vitest"
import type { TodoItem } from "@mirror-vs/types"
import { formatReminderSection } from "../reminder"

describe("formatReminderSection", () => {
	it("returns creation prompt when todoList is empty or undefined", () => {
		expect(formatReminderSection(undefined)).toContain("update_todo_list")
		expect(formatReminderSection([])).toContain("update_todo_list")
	})

	it("preserves full markdown table for small lists (<= 8 items)", () => {
		const todos: TodoItem[] = [
			{ id: "1", content: "Inspect codebase", status: "completed" },
			{ id: "2", content: "Implement API", status: "completed" },
			{ id: "3", content: "Build UI", status: "completed" },
			{ id: "4", content: "Write tests", status: "in_progress" },
			{ id: "5", content: "Deploy", status: "pending" },
		]

		const result = formatReminderSection(todos)
		expect(result).not.toContain("Completed earlier")
		expect(result).toContain("| 1 | Inspect codebase | Completed |")
		expect(result).toContain("| 2 | Implement API | Completed |")
		expect(result).toContain("| 3 | Build UI | Completed |")
		expect(result).toContain("| 4 | Write tests | In Progress |")
		expect(result).toContain("| 5 | Deploy | Pending |")
	})

	it("compacts older completed items in long multi-phase lists while keeping active/pending and latest 2 completed", () => {
		const todos: TodoItem[] = [
			...Array.from({ length: 13 }, (_, i) => ({
				id: String(i + 1),
				content: `PHASE ${i + 1}: Long multi-tenant backend/frontend milestone description for feature module #${i + 1}`,
				status: "completed" as const,
			})),
			{ id: "14", content: "Verify workout assignment UI in browser", status: "completed" },
			{ id: "15", content: "Add empty states and invoice creation UI", status: "in_progress" },
			{ id: "16", content: "Run full E2E verification and deploy", status: "pending" },
		]

		const compacted = formatReminderSection(todos)
		const uncompactedSize = todos.map((t, idx) => `| ${idx + 1} | ${t.content} | ${t.status} |`).join("\n").length

		// Older completed rows (1..12) are collapsed into one summary line
		expect(compacted).toContain("Completed earlier (12):")
		expect(compacted).not.toContain("| 1 | PHASE 1:")
		expect(compacted).not.toContain("| 12 | PHASE 12:")

		// Most recent 2 completed items (#13, #14) and all active/pending items (#15, #16) stay in the table
		expect(compacted).toContain("| 13 | PHASE 13:")
		expect(compacted).toContain("| 14 | Verify workout assignment UI in browser | Completed |")
		expect(compacted).toContain("| 15 | Add empty states and invoice creation UI | In Progress |")
		expect(compacted).toContain("| 16 | Run full E2E verification and deploy | Pending |")

		// Measurably smaller than repeating every completed row
		expect(compacted.length).toBeLessThan(uncompactedSize)
	})
})
