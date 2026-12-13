/**
 * P1.8 — treat a substantive final answer as completion instead of forcing
 * another tool round trip.
 */

import { describe, expect, it } from "vitest"

import { isSubstantiveFinalAnswer } from "../../core/task/plainTextCompletion"

const answer = [
	"The change is applied and verified.",
	"",
	"- The parser now keeps the original exit code.",
	"- The failure path reports the exact error and the allowed alternative.",
	"- The regression suite covers both cases and passes.",
	"",
	"No further action is required.",
].join("\n")

describe("isSubstantiveFinalAnswer", () => {
	it("accepts a finished answer", () => {
		expect(isSubstantiveFinalAnswer(answer)).toBe(true)
	})

	it("rejects short chatter", () => {
		expect(isSubstantiveFinalAnswer("Done.")).toBe(false)
		expect(isSubstantiveFinalAnswer("ok")).toBe(false)
	})

	it("rejects a question, which needs the user", () => {
		expect(isSubstantiveFinalAnswer(`${answer}\n\nShould I also update the changelog?`)).toBe(false)
	})

	it("rejects a promise of future work", () => {
		expect(isSubstantiveFinalAnswer(`${answer}\n\nLet me now run the tests.`)).toBe(false)
		expect(isSubstantiveFinalAnswer(`${answer}\n\nI will verify the output next.`)).toBe(false)
	})

	it("rejects whitespace", () => {
		expect(isSubstantiveFinalAnswer("   \n\n ")).toBe(false)
	})
})
