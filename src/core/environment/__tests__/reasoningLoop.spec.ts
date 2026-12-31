import { describe, it, expect } from "vitest"
import {
	REASONING_LOOP_THRESHOLD,
	buildReasoningLoopReminder,
	reasoningFingerprint,
	reasoningOverlap,
	trackReasoningTurn,
	type ReasoningLoopState,
} from "../reasoningLoop"

describe("cross-turn reasoning loop detection", () => {
	it("fingerprints the recurring claim, ignoring filler", () => {
		const a =
			"The NeonSign already implements marquee. But maybe the animation is broken, maybe the animation is broken. Let me check."
		const b =
			"NeonSign already implements a marquee. But maybe the animation is broken; maybe the animation is broken again."
		expect(reasoningOverlap(reasoningFingerprint(a), reasoningFingerprint(b))).toBeGreaterThan(0.3)
	})

	it("detects paraphrased repetition across turns (real trace shape)", () => {
		const turns = [
			"The NeonSign already implements a marquee. But the task says text overflows if name is big, make it a carousel. " +
				"Maybe the current implementation has a bug: the marquee animation translates -50% of the flex container, " +
				"but the two spans have padding, so the total width is 2*(name+24px), and -50% is exactly one copy width — that's fine actually. " +
				"Hmm, but the measure span is invisible absolute whitespace-nowrap — absolute positioned inside a relative? " +
				"The board div is absolute so it's a containing block. measure.scrollWidth vs board.clientWidth. That works. " +
				"Wait — maybe the issue is the marquee only triggers when overflowing, but the animation duration is fixed and the text may still overflow.",
			"The NeonSign already implements marquee. But the task says text overflows if name is big, make it a carousel. " +
				"Maybe the current implementation is broken: the marquee animation translates -50% of the flex w-max container, " +
				"which contains two copies each with padding — that works if both copies equal width. But the issue: the board container has " +
				"overflow-hidden and the marquee div is w-max — but the parent div is not relative? It's absolute, so fine. Hmm, but the measure span " +
				"is invisible absolute whitespace-nowrap — absolute inside the board, so its scrollWidth... measure.scrollWidth of an absolutely positioned span " +
				"with whitespace-nowrap gives its content width. board.clientWidth is the board width.",
			"The NeonSign already implements a marquee. But the user says text overflows if name is big, make it a carousel. " +
				"Maybe the current implementation is broken. Let's analyze: board width is a fraction of canvas width. " +
				"Overflow detection: measure span is invisible absolute whitespace-nowrap inside board div which has overflow-hidden. " +
				"measure.scrollWidth vs board.clientWidth. That should work... but the measure span is absolutely positioned; " +
				"scrollWidth of an absolutely positioned element with whitespace-nowrap should be its content width.",
		]
		let state: ReasoningLoopState | undefined
		for (const text of turns) state = trackReasoningTurn(state, text)
		expect(state!.count).toBeGreaterThanOrEqual(REASONING_LOOP_THRESHOLD)
		expect(buildReasoningLoopReminder(state)).toContain("THINKING LOOP")
	})

	it("does not fire on a single turn or different conclusions", () => {
		let state: ReasoningLoopState | undefined
		state = trackReasoningTurn(state, "Need to find the component that renders the board title.")
		expect(buildReasoningLoopReminder(state)).toBe("")
		state = trackReasoningTurn(state, "The board uses canvas drawing for the title text.")
		expect(buildReasoningLoopReminder(state)).toBe("")
	})

	it("escalates on a single oversized deliberation without waiting for a streak", () => {
		const reasoning = "x ".repeat(1550)
		const state = trackReasoningTurn(undefined, reasoning)
		const reminder = buildReasoningLoopReminder(state)
		expect(reminder).toContain("THINKING BLOAT")
		expect(reminder).toContain(String(reasoning.length))
	})

	it("fires once after a repeated conclusion across turns", () => {
		const claim =
			"The NeonSign already implements marquee. But maybe the animation is broken, maybe the animation is broken."
		let state: ReasoningLoopState | undefined
		for (let i = 0; i < REASONING_LOOP_THRESHOLD; i++) {
			state = trackReasoningTurn(state, claim)
		}
		const reminder = buildReasoningLoopReminder(state)
		expect(reminder).toContain("THINKING LOOP")
		expect(reminder).toContain(`last ${REASONING_LOOP_THRESHOLD} turns`)
		// One-shot: repeated reminders would just burn tokens like the loop itself.
		expect(buildReasoningLoopReminder({ ...state!, announced: true })).toBe("")
	})

	it("resets when the model makes progress", () => {
		const claim =
			"The NeonSign already implements marquee. But maybe the animation is broken, maybe the animation is broken."
		let state: ReasoningLoopState | undefined
		for (let i = 0; i < REASONING_LOOP_THRESHOLD + 1; i++) {
			state = trackReasoningTurn(state, claim)
		}
		state = trackReasoningTurn(state, claim, { madeProgress: true })
		expect(buildReasoningLoopReminder(state)).toBe("")
	})

	it("keeps the streak alive across read-only turns (madeProgress: false)", () => {
		const claim =
			"Pagination offset returns duplicate rows. Maybe offset cursor is shifted, maybe offset cursor is shifted."
		let state: ReasoningLoopState | undefined
		state = trackReasoningTurn(state, claim, { madeProgress: false })
		state = trackReasoningTurn(state, claim, { madeProgress: false })
		expect(buildReasoningLoopReminder(state)).toBe("")
		state = trackReasoningTurn(state, claim, { madeProgress: false })
		expect(buildReasoningLoopReminder(state)).toContain("THINKING LOOP")
	})

	it("ignores pure numbers and generic units in fingerprints", () => {
		const fp = reasoningFingerprint("width 320 px 960 px rem 100 em 50 ms cache cache hit hit")
		expect(fp.has("320")).toBe(false)
		expect(fp.has("960")).toBe(false)
		expect(fp.has("px")).toBe(false)
		expect(fp.has("rem")).toBe(false)
		expect(fp.has("cache")).toBe(true)
		expect(fp.has("hit")).toBe(true)
	})
})
