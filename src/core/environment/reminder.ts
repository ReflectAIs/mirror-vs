import { TodoItem, TodoStatus } from "@mirror-vs/types"

/** Stable fingerprint of a todo list, used to detect whether the table changed. */
export function todoListFingerprint(todoList?: TodoItem[]): string {
	if (!todoList || todoList.length === 0) return "empty"
	return todoList.map((t) => `${t.status}:${t.content}`).join("|")
}

/**
 * One-line reminder used when the full table has not changed since the last turn.
 * Keeps the model oriented without re-sending the whole table.
 */
export function formatCompactReminder(todoList?: TodoItem[]): string {
	if (!todoList || todoList.length === 0) {
		return "Todos: none yet. Call `update_todo_list` if this task has multiple steps."
	}
	const completed = todoList.filter((t) => t.status === "completed").length
	const activeIdx = todoList.findIndex((t) => t.status === "in_progress")
	const active = activeIdx !== -1 ? `; active: step ${activeIdx + 1}` : ""
	return `Todos: ${completed}/${todoList.length} done${active}.`
}

/**
 * Format the reminders section as a markdown block in English, with basic instructions.
 */
export function formatReminderSection(todoList?: TodoItem[]): string {
	if (!todoList || todoList.length === 0) {
		return "You have not created a todo list yet. Create one with `update_todo_list` if your task is complicated or involves multiple steps."
	}
	const statusMap: Record<TodoStatus, string> = {
		pending: "Pending",
		in_progress: "In Progress",
		completed: "Completed",
	}
	const lines: string[] = [
		"====",
		"",
		"REMINDERS",
		"",
		"Below is your current list of reminders for this task. Keep them updated as you progress.",
		"",
	]

	const completedIndices = todoList
		.map((item, idx) => (item.status === "completed" ? idx : -1))
		.filter((idx) => idx !== -1)

	// For long lists with many completed items, collapse older completed rows into a compact
	// summary line so we don't repeat a huge static table on every turn while preserving all
	// active/pending items and the 2 most recently completed items for continuity.
	const shouldCompact = todoList.length > 8 && completedIndices.length > 2
	const recentCompletedSet = new Set(completedIndices.slice(-2))
	const olderCompleted = shouldCompact ? completedIndices.slice(0, -2) : []

	if (olderCompleted.length > 0) {
		const previewItems = olderCompleted
			.slice(-3)
			.map((idx) => `#${idx + 1} ${todoList[idx].content.replace(/\s+/g, " ").slice(0, 48)}`)
			.join(" | ")
		const omittedCount = olderCompleted.length - Math.min(olderCompleted.length, 3)
		const prefix = omittedCount > 0 ? `+${omittedCount} earlier; ` : ""
		lines.push(`Completed earlier (${olderCompleted.length}): ${prefix}${previewItems}`, "")
	}

	lines.push("| # | Content | Status |")
	lines.push("|---|---------|--------|")
	todoList.forEach((item, idx) => {
		if (shouldCompact && item.status === "completed" && !recentCompletedSet.has(idx)) {
			return
		}
		const escapedContent = item.content.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")
		lines.push(`| ${idx + 1} | ${escapedContent} | ${statusMap[item.status] || item.status} |`)
	})
	lines.push("")

	lines.push(
		"",
		"IMPORTANT: When task status changes, remember to call the `update_todo_list` tool to update your progress.",
		"",
	)
	return lines.join("\n")
}
