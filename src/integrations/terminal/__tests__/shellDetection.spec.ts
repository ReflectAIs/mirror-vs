import { describe, it, expect, beforeEach } from "vitest"

import {
	detectShell,
	resetShellDetectionCache,
	shellInfoFromPath,
	shellKindFromPath,
	usesIncompatibleSyntax,
	wrapForBash,
	describeShellForPrompt,
} from "../shellDetection"

describe("shellDetection", () => {
	beforeEach(() => {
		resetShellDetectionCache()
	})

	describe("shellKindFromPath", () => {
		it("detects bash", () => {
			expect(shellKindFromPath("/bin/bash")).toBe("bash")
		})

		it("detects zsh", () => {
			expect(shellKindFromPath("/bin/zsh")).toBe("zsh")
		})

		it("detects sh", () => {
			expect(shellKindFromPath("/bin/sh")).toBe("sh")
		})

		it("detects dash as sh", () => {
			expect(shellKindFromPath("/bin/dash")).toBe("sh")
		})

		it("detects powershell", () => {
			expect(shellKindFromPath("C:\\pwsh.exe")).toBe("powershell")
		})

		it("detects cmd", () => {
			expect(shellKindFromPath("C:\\Windows\\System32\\cmd.exe")).toBe("cmd")
		})
	})

	describe("capabilities", () => {
		it("bash supports process substitution", () => {
			expect(shellInfoFromPath("/bin/bash").supportsProcessSubstitution).toBe(true)
		})

		it("zsh supports process substitution", () => {
			expect(shellInfoFromPath("/bin/zsh").supportsProcessSubstitution).toBe(true)
		})

		it("sh does not support process substitution", () => {
			expect(shellInfoFromPath("/bin/sh").supportsProcessSubstitution).toBe(false)
		})
	})

	describe("usesIncompatibleSyntax", () => {
		it("flags <(...) under sh", () => {
			const sh = shellInfoFromPath("/bin/sh")
			expect(usesIncompatibleSyntax("diff <(a) <(b)", sh)).toBe(true)
		})

		it("allows <(...) under bash", () => {
			const bash = shellInfoFromPath("/bin/bash")
			expect(usesIncompatibleSyntax("diff <(a) <(b)", bash)).toBe(false)
		})
	})

	describe("wrapForBash", () => {
		it("wraps a command for sh", () => {
			const sh = shellInfoFromPath("/bin/sh")
			expect(wrapForBash("diff <(a) <(b)", sh)).toBe("bash -lc 'diff <(a) <(b)'")
		})

		it("leaves a bash command unchanged", () => {
			const bash = shellInfoFromPath("/bin/bash")
			expect(wrapForBash("diff <(a) <(b)", bash)).toBe("diff <(a) <(b)")
		})

		it("escapes single quotes when wrapping", () => {
			const sh = shellInfoFromPath("/bin/sh")
			expect(wrapForBash("echo 'hi'", sh)).toBe("bash -lc 'echo '\\''hi'\\'''")
		})
	})

	describe("describeShellForPrompt", () => {
		it("tells the model bash syntax is supported", () => {
			expect(describeShellForPrompt(shellInfoFromPath("/bin/bash"))).toContain("process substitution")
		})

		it("warns the model about sh limitations", () => {
			const text = describeShellForPrompt(shellInfoFromPath("/bin/sh"))
			expect(text).toContain("does NOT support")
			expect(text).toContain("bash -lc")
		})
	})

	describe("detectShell caching", () => {
		it("caches the detected shell", () => {
			const first = detectShell("/bin/bash")
			const second = detectShell("/bin/sh")
			expect(second).toBe(first)
		})

		it("re-detects after the cache is reset", () => {
			detectShell("/bin/bash")
			resetShellDetectionCache()
			expect(detectShell("/bin/sh").kind).toBe("sh")
		})
	})
})
