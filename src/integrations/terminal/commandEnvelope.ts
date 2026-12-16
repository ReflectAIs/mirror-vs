/**
 * Command envelope — pre-execution repair for agent-issued shell commands.
 *
 * Three generic problems are handled here, never by adding prompt text:
 *
 *  1. A pipeline such as `generate | head -20` hides the exit code of the first
 *     stage, so a failing command looks successful. On POSIX shells the command is
 *     prefixed with `set -o pipefail` so the first failing stage is reported. Full
 *     output is still persisted separately, so limiting it with a pipe never loses
 *     data and the pipe is never rejected.
 *  2. A command that waits for input with no writer blocks until the timeout.
 *     Non-interactive commands get `/dev/null` as stdin. The redirect is applied to
 *     the whole command (a brace group), not to the last pipeline stage, so
 *     `a | b` keeps `a`'s stdin untouched by accident.
 *  3. A truncated or malformed command only fails after a terminal round trip, with
 *     an error that does not say what to fix. `bash -n` / `zsh -n` parses the
 *     command first and returns the exact syntax error without executing anything.
 */

import { spawnSync } from "child_process"

import { detectShell, type ShellInfo } from "./shellDetection"

export interface CommandEnvelope {
	/** The command to actually execute. Identical to the input when nothing applies. */
	command: string
	/** One-line notes describing each repair, surfaced to the model once. */
	notes: string[]
}

export interface SyntaxCheckResult {
	ok: boolean
	/** Exact explanation to return when the command could not be parsed. */
	message?: string
}

/** Very large commands are skipped: parsing cost would outweigh the benefit. */
const MAX_SYNTAX_CHECK_CHARS = 200_000
/** Parsing must never stall a turn. */
const SYNTAX_CHECK_TIMEOUT_MS = 5_000

/** True for shells where `pipefail`, `< /dev/null` and `-n -c` all apply. */
export function isPosixShell(info: ShellInfo): boolean {
	return info.kind === "bash" || info.kind === "zsh" || info.kind === "sh"
}

/** True when the command is a pipeline whose exit code would otherwise be masked. */
export function hasPipeline(command: string): boolean {
	// `||` is not a pipeline; a single `|` is.
	return /(?:^|[^|])\|(?!\|)/.test(command)
}

/** True when the command is likely to block waiting for stdin. */
export function readsStdin(command: string): boolean {
	// An explicit redirect means the author already handled stdin.
	if (/<\s*[^\s&]/.test(command) || /<<-?\s*\w/.test(command)) return false
	return /\b(?:read|select|confirm|prompt|ask|pause)\b/.test(command)
}

/**
 * Apply all applicable repairs. Pure: no filesystem or process access.
 */
export function buildCommandEnvelope(command: string, info: ShellInfo = detectShell()): CommandEnvelope {
	const notes: string[] = []

	if (!isPosixShell(info)) {
		return { command, notes }
	}

	let wrapped = command

	if (hasPipeline(command)) {
		wrapped = `set -o pipefail; ${wrapped}`
		notes.push(
			"Pipeline runs with `set -o pipefail`, so the first failing stage is reported instead of being masked by the last one. Full output is still saved as an artifact.",
		)
	}

	if (readsStdin(command)) {
		// A brace group keeps the redirect on the whole command, not on the last
		// pipeline stage. The trailing newline keeps a trailing comment from eating
		// the closing brace.
		wrapped = `{\n${wrapped}\n} < /dev/null`
		notes.push("Command may wait for input; stdin is /dev/null so it fails fast instead of blocking.")
	}

	return { command: wrapped, notes }
}

/** Shell binary to use for parsing, falling back to well-known paths. */
function parserBinary(info: ShellInfo): string {
	if (info.path) return info.path
	if (info.kind === "zsh") return "/bin/zsh"
	if (info.kind === "sh") return "/bin/sh"
	return "/bin/bash"
}

/**
 * Parse the command with the detected shell's `-n` (no-execute) mode.
 *
 * Returns `ok: true` when the shell cannot be checked (non-POSIX shell or missing
 * binary), because refusing to run an unparseable-by-us command would be worse than
 * letting the real shell report its own error.
 */
export function checkCommandSyntax(command: string, info: ShellInfo = detectShell()): SyntaxCheckResult {
	if (!isPosixShell(info)) return { ok: true }
	if (!command.trim()) return { ok: true }
	if (command.length > MAX_SYNTAX_CHECK_CHARS) return { ok: true }

	const binary = parserBinary(info)
	const result = spawnSync(binary, ["-n", "-c", command], {
		encoding: "utf8",
		timeout: SYNTAX_CHECK_TIMEOUT_MS,
		// Parsing must not inherit an interactive tty.
		stdio: ["ignore", "pipe", "pipe"],
	})

	// Binary missing or not executable: the real shell will report a clearer error.
	if (result.error) return { ok: true }

	if (result.status === 0) return { ok: true }

	const stderr = (result.stderr ?? "").trim()
	const detail = stderr || (result.stdout ?? "").trim() || `shell exited with status ${result.status}`

	return {
		ok: false,
		message: [
			`Command was not executed: ${info.kind} could not parse it.`,
			"",
			detail,
			"",
			"Nothing ran. Fix the syntax above — usually an unclosed quote, an unclosed `(`, `[` or `{`, a dangling `\\` or `&&`, or an unterminated heredoc — then resend the command.",
		].join("\n"),
	}
}

/** Render repair notes as a single block the tool result can append. */
export function formatEnvelopeNotes(notes: string[] | undefined): string {
	if (!notes || notes.length === 0) return ""
	return notes.map((note) => `Note: ${note}`).join("\n")
}
