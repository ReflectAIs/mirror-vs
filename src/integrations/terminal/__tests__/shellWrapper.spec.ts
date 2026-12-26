import { describe, it, expect } from "vitest"

import { mayReadStdin, isPipeline, withPipefail, withNonInteractiveStdin, wrapCommand } from "../shellWrapper"
import { shellInfoFromPath } from "../shellDetection"

const bash = shellInfoFromPath("/bin/bash")
const zsh = shellInfoFromPath("/bin/zsh")
const sh = shellInfoFromPath("/bin/sh")

describe("shellWrapper", () => {
	describe("isPipeline", () => {
		it("detects a pipeline", () => {
			expect(isPipeline("a | b")).toBe(true)
		})

		it("does not treat || as a pipeline", () => {
			expect(isPipeline("a || b")).toBe(false)
		})

		it("returns false for a single command", () => {
			expect(isPipeline("git status")).toBe(false)
		})
	})

	describe("mayReadStdin", () => {
		it("detects an explicit read", () => {
			expect(mayReadStdin("read -p 'name' x")).toBe(true)
		})

		it("detects an interactive git add", () => {
			expect(mayReadStdin("git add -p")).toBe(true)
		})

		it("returns false when stdin is already redirected", () => {
			expect(mayReadStdin("cat < input.txt")).toBe(false)
		})

		it("returns false for a normal command", () => {
			expect(mayReadStdin("npm test")).toBe(false)
		})
	})

	describe("withPipefail", () => {
		it("adds pipefail for bash", () => {
			expect(withPipefail("a | b", bash)).toBe("set -o pipefail; a | b")
		})

		it("adds pipefail for zsh", () => {
			expect(withPipefail("a | b", zsh)).toBe("set -o pipefail; a | b")
		})

		it("leaves sh untouched (no pipefail support)", () => {
			expect(withPipefail("a | b", sh)).toBe("a | b")
		})

		it("leaves a non-pipeline untouched", () => {
			expect(withPipefail("git status", bash)).toBe("git status")
		})
	})

	describe("withNonInteractiveStdin", () => {
		it("redirects stdin from /dev/null", () => {
			expect(withNonInteractiveStdin("npm test", bash)).toBe("npm test < /dev/null")
		})

		it("leaves an interactive command alone", () => {
			expect(withNonInteractiveStdin("read -p 'x' y", bash)).toBe("read -p 'x' y")
		})

		it("wraps a multi-line script in a brace group so every line gets /dev/null", () => {
			const out = withNonInteractiveStdin("echo one\necho two", bash)
			expect(out).toBe("{\necho one\necho two\n} < /dev/null")
		})

		it("wraps a pipeline in a brace group", () => {
			const out = withNonInteractiveStdin("a | b", bash)
			expect(out).toBe("{\na | b\n} < /dev/null")
		})

		it("does not stack a second redirect when one already exists", () => {
			expect(withNonInteractiveStdin("npm test < /dev/null", bash)).toBe("npm test < /dev/null")
		})

		it("leaves powershell alone", () => {
			const ps = shellInfoFromPath("C:\\pwsh.exe")
			expect(withNonInteractiveStdin("Get-ChildItem", ps)).toBe("Get-ChildItem")
		})
	})

	describe("wrapCommand", () => {
		it("applies both wrappers to a pipeline", () => {
			const out = wrapCommand("a | b", bash)
			expect(out).toContain("set -o pipefail")
			expect(out).toContain("< /dev/null")
		})

		it("applies only the stdin wrapper to a single command", () => {
			const out = wrapCommand("npm test", bash)
			expect(out).not.toContain("pipefail")
			expect(out).toContain("< /dev/null")
		})
	})
})
