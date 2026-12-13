/**
 * P0.6 / P1.9 — pitfalls scratchpad and policy-block messaging.
 */

import { describe, expect, it } from "vitest"

import {
	POLICY_BLOCK_GUIDANCE,
	POLICY_REPEAT_ESCALATION_THRESHOLD,
	formatPolicyBlockMessage,
	intentKeyForCommand,
	noteBlockedIntent,
} from "../../core/environment/policyBlocks"
import {
	formatPitfalls,
	normalizePitfallText,
	pitfallsFingerprint,
	recordPitfall,
} from "../../core/environment/pitfalls"

describe("normalizePitfallText", () => {
	it("keeps a single compact line", () => {
		expect(normalizePitfallText("  first line  \nsecond line")).toBe("first line")
		expect(normalizePitfallText("spaced \t out   text")).toBe("spaced out text")
	})

	it("bounds the length", () => {
		const text = normalizePitfallText("x".repeat(400))
		expect(text.length).toBe(200)
		expect(text.endsWith("…")).toBe(true)
	})

	it("returns an empty string for empty input", () => {
		expect(normalizePitfallText("   \n\n  ")).toBe("")
	})
})

describe("recordPitfall", () => {
	it("bumps the count instead of duplicating a key", () => {
		let list = recordPitfall(undefined, "shell:syntax error", "unclosed quote", 1)
		list = recordPitfall(list, "SHELL:Syntax Error", "unclosed quote again", 2)
		expect(list).toHaveLength(1)
		expect(list[0].count).toBe(2)
		expect(list[0].lastAt).toBe(2)
	})

	it("does not mutate the input list", () => {
		const original = recordPitfall(undefined, "a", "first")
		const next = recordPitfall(original, "b", "second")
		expect(original).toHaveLength(1)
		expect(next).toHaveLength(2)
	})

	it("keeps at most six entries, newest last", () => {
		let list = undefined as ReturnType<typeof recordPitfall> | undefined
		for (let i = 0; i < 8; i++) {
			list = recordPitfall(list, `key-${i}`, `failure ${i}`)
		}
		expect(list).toHaveLength(6)
		expect(list!.map((entry) => entry.key)).toEqual(["key-2", "key-3", "key-4", "key-5", "key-6", "key-7"])
	})

	it("records a failure even without a message", () => {
		const list = recordPitfall(undefined, "tool:fail", "  ")
		expect(list[0].text).toBe("previous attempt failed")
	})

	it("ignores an empty key", () => {
		expect(recordPitfall(undefined, "   ", "text")).toEqual([])
	})
})

describe("pitfall rendering", () => {
	it("is empty when there is nothing to report", () => {
		expect(formatPitfalls(undefined)).toBe("")
		expect(formatPitfalls([])).toBe("")
		expect(pitfallsFingerprint(undefined)).toBe("")
	})

	it("marks repeated failures", () => {
		let list = recordPitfall(undefined, "run:fail", "same failure")
		list = recordPitfall(list, "run:fail", "same failure")
		const rendered = formatPitfalls(list)
		expect(rendered).toContain("Pitfalls")
		expect(rendered).toContain("same failure (x2)")
	})

	it("changes the fingerprint when a count changes", () => {
		const once = recordPitfall(undefined, "run:fail", "same failure")
		const twice = recordPitfall(once, "run:fail", "same failure")
		expect(pitfallsFingerprint(once)).not.toBe(pitfallsFingerprint(twice))
	})
})

describe("policy block messaging", () => {
	it("tells the model not to evade the block", () => {
		expect(POLICY_BLOCK_GUIDANCE).toMatch(/Blocked by policy/i)
		expect(POLICY_BLOCK_GUIDANCE).toMatch(/Do not try variants/i)
		expect(POLICY_BLOCK_GUIDANCE).toMatch(/Ask the user or stop/i)
	})

	it("groups different spellings of the same intent", () => {
		const wrapped = intentKeyForCommand("sudo git push upstream main")
		const forced = intentKeyForCommand("git push --force origin main")
		expect(wrapped).toBe("git push")
		expect(forced).toBe(wrapped)
	})

	it("separates different intents", () => {
		expect(intentKeyForCommand("git push origin main")).not.toBe(intentKeyForCommand("rm -rf build"))
	})

	it("counts repeats of the same intent and escalates at the threshold", () => {
		const first = noteBlockedIntent(undefined, "git push", 1)
		expect(first.state.count).toBe(1)
		expect(first.escalated).toBe(false)

		const second = noteBlockedIntent(first.state, "git push", 2)
		expect(second.state.count).toBe(2)

		const third = noteBlockedIntent(second.state, "git push", 3)
		expect(third.state.count).toBe(POLICY_REPEAT_ESCALATION_THRESHOLD)
		expect(third.escalated).toBe(true)
	})

	it("resets the count when the intent changes", () => {
		const first = noteBlockedIntent(undefined, "git push", 1)
		const other = noteBlockedIntent(first.state, "rm build", 2)
		expect(other.state.count).toBe(1)
		expect(other.state.intent).toBe("rm build")
	})

	it("renders the violation, the guidance and the repeat count", () => {
		const state = noteBlockedIntent(undefined, "git push", 1).state
		const repeated = noteBlockedIntent(state, "git push", 2).state
		const third = noteBlockedIntent(repeated, "git push", 3).state

		const first = formatPolicyBlockMessage("Command refused: policy violation.", state)
		expect(first).toContain("Command refused: policy violation.")
		expect(first).toContain(POLICY_BLOCK_GUIDANCE)
		expect(first).not.toMatch(/attempted/)

		const two = formatPolicyBlockMessage("Command refused: policy violation.", repeated)
		expect(two).toContain("attempted 2 times")

		const three = formatPolicyBlockMessage("Command refused: policy violation.", third)
		expect(three).toMatch(/attempted 3 times/)
		expect(three).toMatch(/Stop and ask the user/)
	})
})
