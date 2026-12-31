import { describe, it, expect } from "vitest"
import {
	extractShellReadPaths,
	recordAndBuildReadBudgetNudge,
	recordReadRange,
	findCoveringReadRange,
	shouldShortCircuitReadRange,
	invalidateReadRanges,
	syncFoldedReadRanges,
} from "../helpers/readBudget"
import { detectSentenceRepetition } from "../../assistant-message/detectSentenceRepetition"
import { deriveFindingFromToolResult } from "../../environment/findings"

describe("Unified read budget (read_file + shell reads)", () => {
	it("extracts file paths from shell read commands and ignores non-read commands", () => {
		expect(extractShellReadPaths("sed -n '10,40p' server/analyticsService.js")).toEqual([
			"server/analyticsService.js",
		])
		expect(extractShellReadPaths("grep -n 'status' backend/src/middleware/auth.js")).toEqual([
			"backend/src/middleware/auth.js",
		])
		expect(extractShellReadPaths("npm test")).toEqual([])
		expect(extractShellReadPaths("git status")).toEqual([])
	})

	it("shares read counts across read_file and execute_command and nudges at threshold", () => {
		const task: { readCounts?: Map<string, number> } = {}

		expect(recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file")).toBe("")
		expect(
			recordAndBuildReadBudgetNudge(
				task,
				extractShellReadPaths("sed -n '1,50p' server/service.js"),
				"execute_command",
			),
		).toBe("")
		const third = recordAndBuildReadBudgetNudge(
			task,
			extractShellReadPaths("grep -n foo server/service.js"),
			"execute_command",
		)
		expect(third).toContain("3 times")
		expect(third).toContain("shell reads")
		expect(third).toContain("record_finding")

		// 4th & 5th are quiet; 6th nudges again
		expect(recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file")).toBe("")
		expect(recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file")).toBe("")
		const sixth = recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file")
		expect(sixth).toContain("6 times")
	})

	it("nudges when a read overlaps lines already read in this task", () => {
		const task: { readCounts?: Map<string, number>; readRanges?: Map<string, Array<[number, number]>> } = {}

		// First read of 1-50: no overlap.
		expect(
			recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file", 3, [
				{ path: "server/service.js", start: 1, end: 50 },
			]),
		).toBe("")

		// Disjoint 51-80: no overlap.
		expect(
			recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file", 3, [
				{ path: "server/service.js", start: 51, end: 80 },
			]),
		).toBe("")

		// Re-read 1-50: fully overlaps the earlier read -> named nudge.
		const overlap = recordAndBuildReadBudgetNudge(task, ["server/service.js"], "read_file", 3, [
			{ path: "server/service.js", start: 1, end: 50 },
		])
		expect(overlap).toContain("overlap content you already read")
		expect(overlap).toContain("1-50")
	})

	it("short-circuits sub-range reads already in context and invalidates overlapping edits", () => {
		const task: { inContextRanges?: Map<string, any[]> } = {}
		recordReadRange(task, "server/analyticsService.js", 1, 250, 2)

		// Sub-range 1-80 is already covered
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 80, 4)).toEqual({
			start: 1,
			end: 250,
			turn: 2,
		})
		// Disjoint range 2585-2680 is NOT covered
		expect(findCoveringReadRange(task, "server/analyticsService.js", 2585, 2680, 4)).toBeUndefined()
		// Expired after window (12 messages)
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 80, 20)).toBeUndefined()

		// Edit at 2600 keeps 1-250 valid; edit at 10-20 invalidates 1-250
		invalidateReadRanges(task, "server/analyticsService.js", 2595, 2610)
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 80, 4)).toBeDefined()
		invalidateReadRanges(task, "server/analyticsService.js", 10, 20)
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 80, 4)).toBeUndefined()
	})

	it("short-circuits only once per covering entry then gracefully serves follow-up re-fetch", () => {
		const task: { inContextRanges?: Map<string, any[]> } = {}
		recordReadRange(task, "server/analyticsService.js", 1, 250, 2)

		// First redundant sub-range read is short-circuited and marked reminded
		const first = shouldShortCircuitReadRange(task, "server/analyticsService.js", 1, 76, 3)
		expect(first).toBeDefined()
		expect(first?.start).toBe(1)
		expect(first?.end).toBe(250)
		expect(first?.reminded).toBe(true)

		// Second explicit request against the same covering entry is allowed through (no range-shifting loop)
		expect(shouldShortCircuitReadRange(task, "server/analyticsService.js", 51, 75, 4)).toBeUndefined()
		expect(shouldShortCircuitReadRange(task, "server/analyticsService.js", 1, 76, 5)).toBeUndefined()

		// Once re-fetched and recorded as a fresh entry, the new entry gets its own one-shot reminder
		recordReadRange(task, "server/analyticsService.js", 51, 75, 4)
		const afterRefetch = shouldShortCircuitReadRange(task, "server/analyticsService.js", 51, 75, 5)
		expect(afterRefetch).toBeDefined()
		expect(afterRefetch?.start).toBe(51)
		expect(afterRefetch?.end).toBe(75)
		expect(shouldShortCircuitReadRange(task, "server/analyticsService.js", 51, 75, 6)).toBeUndefined()
	})

	it("expires hot reads (>8000 chars) after the hot-fold window so pruned reads are never claimed in context", () => {
		const task: { inContextRanges?: Map<string, any[]> } = {}
		recordReadRange(task, "server/analyticsService.js", 1, 250, 3, 12000)

		// Immediately after (T1, messages.length = 5): still in context (5 - 3 = 2 <= 3)
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 75, 5)).toBeDefined()
		// Once hot-folded (T2, messages.length = 7): 7 - 3 = 4 > 3 -> must NOT claim already in context
		expect(findCoveringReadRange(task, "server/analyticsService.js", 1, 75, 7)).toBeUndefined()
		expect(shouldShortCircuitReadRange(task, "server/analyticsService.js", 1, 75, 7)).toBeUndefined()

		// A small read (<= 8000 chars) keeps the full 12-message window
		recordReadRange(task, "server/routes.js", 1, 40, 3, 1200)
		expect(findCoveringReadRange(task, "server/routes.js", 1, 40, 7)).toBeDefined()
		expect(findCoveringReadRange(task, "server/routes.js", 1, 40, 15)).toBeDefined()
		expect(findCoveringReadRange(task, "server/routes.js", 1, 40, 16)).toBeUndefined()
	})

	it("evicts folded file ranges via syncFoldedReadRanges so read budget never claims folded lines are in context", () => {
		const task: { inContextRanges?: Map<string, any[]>; readRanges?: Map<string, Array<[number, number]>> } = {
			readRanges: new Map([["src/App.tsx", [[1, 100]]]]),
		}
		recordReadRange(task, "./src/App.tsx", 1, 100, 3, 2000)
		expect(findCoveringReadRange(task, "./src/App.tsx", 1, 50, 4)).toBeDefined()
		syncFoldedReadRanges(task, ["src/App.tsx"])
		expect(findCoveringReadRange(task, "./src/App.tsx", 1, 50, 4)).toBeUndefined()
		expect(task.readRanges?.has("src/App.tsx")).toBe(false)
	})
})

describe("Paraphrased reasoning re-derivation guard", () => {
	it("flags 3+ highly overlapping reasoning paragraphs as paraphrased_cycle", () => {
		const p1 =
			"Comparing getRegionOverview versus exportRegionRows reveals three concrete mismatches inside analyticsService filters: overview excludes cancelled orders, filters soft deleted rows, and uses an exclusive next-day boundary for endDate."
		const p2 =
			"Wait let me double check getRegionOverview versus exportRegionRows in analyticsService filters: overview excludes cancelled orders, filters soft deleted rows, and uses an exclusive next-day boundary for endDate."
		const p3 =
			"So confirming getRegionOverview versus exportRegionRows inside analyticsService filters again: overview excludes cancelled orders, filters soft deleted rows, and uses an exclusive next-day boundary for endDate."

		const res = detectSentenceRepetition(`${p1}\n\n${p2}\n\n${p3}`)
		expect(res.hasLoop).toBe(true)
		expect(res.reason).toBe("paraphrased_cycle")
	})

	it("does not flag distinct reasoning paragraphs", () => {
		const p1 =
			"First I should inspect the routing table and authentication middleware to locate where bearer tokens are decoded and validated across incoming requests."
		const p2 =
			"Next I will check the database schema migration scripts and verify that soft-deleted records have an index on the deleted_at timestamp column."
		const p3 =
			"Finally I can update the unit tests to cover expired tokens, malformed authorization headers, and pagination limits on the export endpoint."

		const res = detectSentenceRepetition(`${p1}\n\n${p2}\n\n${p3}`)
		expect(res.hasLoop).toBe(false)
	})
})

describe("deriveFindingFromToolResult diff summary", () => {
	it("records a compact finding for successful git diff --stat output and strips injected shell footers", () => {
		const findings = deriveFindingFromToolResult(
			[],
			"execute_command",
			{ command: "git diff --stat" },
			"Exit code: 0\nOutput:\n server/a.js | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)\nNote: Pipeline runs with set -o pipefail enabled.",
		)
		expect(findings).toHaveLength(1)
		expect(findings[0].key).toBe("last-diff-summary")
		expect(findings[0].text).toContain("1 file changed")
		expect(findings[0].text).not.toContain("pipefail")
	})
})
