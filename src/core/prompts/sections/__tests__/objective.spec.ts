import { getObjectiveSection } from "../objective"

describe("getObjectiveSection", () => {
	it("keeps the task objective concise while preserving quality checks", () => {
		const objective = getObjectiveSection()
		expect(objective).toContain("Handle the user's actual request")
		expect(objective).toContain("sequence dependent work")
		expect(objective).toContain("batch independent calls")
		expect(objective).toContain("Verify consequential changes")
		expect(objective).toContain("Never re-derive a fact already in FINDINGS")
		expect(objective).not.toContain("one tool at a time")
		expect(objective.split(/\s+/).length).toBeLessThan(55)
	})

	it("should include the OBJECTIVE header", () => {
		const objective = getObjectiveSection()

		expect(objective).toContain("OBJECTIVE")
		expect(objective).toContain("Plan briefly")
	})
})
