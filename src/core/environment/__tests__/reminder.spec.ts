import { describe, it, expect } from "vitest"

import { formatCompactReminder, formatReminderSection, todoListFingerprint } from "../reminder"

const todos = [
	{ id: "1", content: "Scan repo", status: "completed" as const },
	{ id: "2", content: "Purge blobs", status: "completed" as const },
	{ id: "3", content: "Verify", status: "in_progress" as const },
	{ id: "4", content: "Push", status: "pending" as const },
]

describe("reminder", () => {
	describe("todoListFingerprint", () => {
		it("returns 'empty' for no todos", () => {
			expect(todoListFingerprint(undefined)).toBe("empty")
			expect(todoListFingerprint([])).toBe("empty")
		})

		it("is stable for identical lists", () => {
			expect(todoListFingerprint(todos)).toBe(todoListFingerprint([...todos]))
		})

		it("changes when a status changes", () => {
			const changed = todos.map((t) => (t.id === "3" ? { ...t, status: "completed" as const } : t))
			expect(todoListFingerprint(changed)).not.toBe(todoListFingerprint(todos))
		})

		it("changes when content changes", () => {
			const changed = todos.map((t) => (t.id === "4" ? { ...t, content: "Deploy" } : t))
			expect(todoListFingerprint(changed)).not.toBe(todoListFingerprint(todos))
		})
	})

	describe("formatCompactReminder", () => {
		it("reports progress and the active step", () => {
			const text = formatCompactReminder(todos)
			expect(text).toBe("Todos: 2/4 done; active: step 3.")
		})

		it("handles no active step", () => {
			const allDone = todos.map((t) => ({ ...t, status: "completed" as const }))
			expect(formatCompactReminder(allDone)).toBe("Todos: 4/4 done.")
		})

		it("handles an empty list", () => {
			expect(formatCompactReminder([])).toContain("none yet")
		})

		it("is much shorter than the full table", () => {
			const compact = formatCompactReminder(todos)
			const full = formatReminderSection(todos)
			expect(compact.length).toBeLessThan(full.length / 3)
		})
	})

	describe("formatReminderSection", () => {
		it("includes the full table", () => {
			const text = formatReminderSection(todos)
			expect(text).toContain("REMINDERS")
			expect(text).toContain("Scan repo")
			expect(text).toContain("Purge blobs")
		})

		it("nudges the model to update the todo list", () => {
			expect(formatReminderSection(todos)).toContain("update_todo_list")
		})
	})
})
