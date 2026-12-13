/**
 * P0.1 / P0.2 / P0.3 — command envelope and pre-execution syntax validation.
 *
 * Fixtures are deliberately generic: no product, CLI or framework names.
 */

import { spawnSync } from "child_process"

import { describe, expect, it } from "vitest"

import {
	buildCommandEnvelope,
	checkCommandSyntax,
	formatEnvelopeNotes,
	hasPipeline,
	isPosixShell,
	readsStdin,
} from "../../integrations/terminal/commandEnvelope"
import type { ShellInfo } from "../../integrations/terminal/shellDetection"

const bash: ShellInfo = {
	kind: "bash",
	path: "/bin/bash",
	supportsProcessSubstitution: true,
	supportsBashisms: true,
}

const fish: ShellInfo = {
	kind: "fish",
	supportsProcessSubstitution: true,
	supportsBashisms: false,
}

function run(shellCommand: string): { status: number | null; stdout: string; stderr: string } {
	const result = spawnSync("/bin/bash", ["-c", shellCommand], { encoding: "utf8", timeout: 20_000 })
	return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

describe("shell predicates", () => {
	it("classifies POSIX shells", () => {
		expect(isPosixShell(bash)).toBe(true)
		expect(isPosixShell({ ...bash, kind: "sh" })).toBe(true)
		expect(isPosixShell(fish)).toBe(false)
		expect(isPosixShell({ ...bash, kind: "powershell" })).toBe(false)
	})

	it("detects a single-pipe pipeline but not the || operator", () => {
		expect(hasPipeline("list-something | head -3")).toBe(true)
		expect(hasPipeline("a || b")).toBe(false)
		expect(hasPipeline("a && b")).toBe(false)
		expect(hasPipeline("a || b | c")).toBe(true)
	})

	it("detects commands that would wait for stdin", () => {
		expect(readsStdin("read -r answer")).toBe(true)
		expect(readsStdin("read -r answer < input.txt")).toBe(false)
		expect(readsStdin("echo hello")).toBe(false)
	})
})

describe("buildCommandEnvelope", () => {
	it("leaves an ordinary command untouched", () => {
		const envelope = buildCommandEnvelope("ls -la", bash)
		expect(envelope.command).toBe("ls -la")
		expect(envelope.notes).toEqual([])
	})

	it("adds pipefail so a failing first stage is not masked", () => {
		const envelope = buildCommandEnvelope("list-something | head -1", bash)
		expect(envelope.command).toBe("set -o pipefail; list-something | head -1")
		expect(envelope.notes.length).toBe(1)
		expect(envelope.notes[0]).toMatch(/pipefail/i)
	})

	it("redirects stdin for the whole command, not the last pipeline stage", () => {
		const envelope = buildCommandEnvelope("read -r answer | tr a-z A-Z", bash)
		expect(envelope.command.startsWith("{\n")).toBe(true)
		expect(envelope.command.endsWith("\n} < /dev/null")).toBe(true)
		expect(envelope.command).toContain("set -o pipefail;")
		expect(envelope.notes.length).toBe(2)
	})

	it("does not rewrite commands for non-POSIX shells", () => {
		const envelope = buildCommandEnvelope("read -r answer | head -1", fish)
		expect(envelope.command).toBe("read -r answer | head -1")
		expect(envelope.notes).toEqual([])
	})

	it("renders notes with a single prefix per line", () => {
		const notes = formatEnvelopeNotes(["first note", "second note"])
		expect(notes).toBe("Note: first note\nNote: second note")
		expect(formatEnvelopeNotes([])).toBe("")
		expect(formatEnvelopeNotes(undefined)).toBe("")
	})
})

describe("checkCommandSyntax", () => {
	it("accepts a parseable command", () => {
		expect(checkCommandSyntax("echo 'ok' && echo done", bash).ok).toBe(true)
	})

	it("rejects a cut-off command without executing it", () => {
		const result = checkCommandSyntax("echo 'unterminated", bash)
		expect(result.ok).toBe(false)
		expect(result.message).toMatch(/not executed/i)
		expect(result.message).toMatch(/could not parse/i)
		expect(result.message).toMatch(/Nothing ran/i)
	})

	it("accepts commands for shells it cannot parse", () => {
		expect(checkCommandSyntax("echo 'unterminated", fish).ok).toBe(true)
	})

	it("accepts an empty command", () => {
		expect(checkCommandSyntax("   ", bash).ok).toBe(true)
	})
})

describe("executed envelope keeps exit codes and output intact", () => {
	// Ten mixed command lines: chaining, sequencing, pipelines, background jobs,
	// redirection, quoting, loops and multiple statements per line.
	const cases: Array<{ line: string; expectSuccess: boolean; expectStdout?: RegExp }> = [
		{ line: "cd /tmp && pwd", expectSuccess: true, expectStdout: /^\/(?:private\/)?tmp/ },
		{ line: "echo one; echo two", expectSuccess: true, expectStdout: /one[\s\S]*two/ },
		{ line: "printf 'a\\nb\\nc\\n' | head -2", expectSuccess: true, expectStdout: /^a\nb/ },
		{ line: "ls /definitely-not-a-real-path-xyz | head -1", expectSuccess: false },
		{ line: "true && false", expectSuccess: false },
		{ line: "echo redirected > /tmp/mirror-harness-envelope-test.txt", expectSuccess: true },
		{ line: "sleep 0.01 & wait", expectSuccess: true },
		{ line: 'echo "quoted  string"', expectSuccess: true, expectStdout: /quoted\s+string/ },
		{ line: "for i in 1 2 3; do echo item-$i; done", expectSuccess: true, expectStdout: /item-1[\s\S]*item-3/ },
		{ line: "printf 'x\\n' | tr x y | tail -1", expectSuccess: true, expectStdout: /^y/ },
	]

	it.each(cases)("runs %s with a truthful exit code", ({ line, expectSuccess, expectStdout }) => {
		const envelope = buildCommandEnvelope(line, bash)
		const outcome = run(envelope.command)
		if (expectSuccess) {
			expect(outcome.status).toBe(0)
		} else {
			expect(outcome.status).not.toBe(0)
		}
		if (expectStdout) {
			expect(outcome.stdout).toMatch(expectStdout)
		}
	})

	it("reports the failure of a pipeline that a bare shell would hide", () => {
		const bare = run("ls /definitely-not-a-real-path-xyz | head -1")
		const wrapped = run(buildCommandEnvelope("ls /definitely-not-a-real-path-xyz | head -1", bash).command)
		expect(bare.status).toBe(0)
		expect(wrapped.status).not.toBe(0)
	})

	it("keeps full output when a pipe only limits the preview", () => {
		const envelope = buildCommandEnvelope("printf '1\\n2\\n3\\n4\\n5\\n' | head -2", bash)
		const outcome = run(envelope.command)
		expect(outcome.stdout).toBe("1\n2\n")
	})
})
