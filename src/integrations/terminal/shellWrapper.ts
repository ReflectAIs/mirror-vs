/**
 * Shell command wrapping.
 *
 * Two generic problems this solves:
 *
 *  1. `cmd | tail` reports tail's exit code, not cmd's — a failing command looks
 *     successful. `set -o pipefail` fixes that for POSIX shells.
 *  2. A command that expects input blocks forever when stdin is a pipe with no
 *     writer. Non-interactive commands should get /dev/null so they fail fast.
 */

import { detectShell, type ShellInfo } from "./shellDetection"

/** True when the command reads from stdin in a way that would block. */
export function mayReadStdin(command: string): boolean {
	// Explicit stdin redirection means the author already handled it.
	if (/<\s*\S/.test(command) || /<<-?\s*\w/.test(command)) return false
	// Commands that are known to prompt when stdin is a TTY.
	return (
		/\b(?:read|select|confirm|prompt|ask|pause)\b/.test(command) ||
		/\bgit\s+(?:add\s+-p|rebase\s+-i)\b/.test(command)
	)
}

/** True when the command is a pipeline whose exit code would be masked. */
export function isPipeline(command: string): boolean {
	return /(?:^|[^|])\|(?!\|)/.test(command)
}

/**
 * Wrap a command so a pipeline reports the first failing stage's exit code.
 * Only applies to POSIX shells that support `pipefail`.
 */
export function withPipefail(command: string, info: ShellInfo = detectShell()): string {
	if (!isPipeline(command)) return command
	if (info.kind === "bash" || info.kind === "zsh") {
		return `set -o pipefail; ${command}`
	}
	if (info.kind === "sh") {
		// dash/ash do not support pipefail; leave the command untouched.
		return command
	}
	return command
}

/**
 * Wrap a non-interactive command so stdin is /dev/null and it cannot block.
 * Interactive commands are left alone so the UI can still answer prompts.
 */
export function withNonInteractiveStdin(command: string, info: ShellInfo = detectShell()): string {
	if (mayReadStdin(command)) return command
	if (info.kind === "powershell" || info.kind === "cmd") return command
	// Already redirected (e.g. by the command envelope) — do not stack redirects.
	if (/<\s*\/dev\/null/.test(command)) return command
	// A bare trailing redirect only applies to the last command in a multi-line
	// script or pipeline. Wrap the whole command in a brace group so every stage
	// gets /dev/null and cannot consume the remaining script lines.
	if (command.includes("\n") || isPipeline(command)) {
		return `{\n${command}\n} < /dev/null`
	}
	return `${command} < /dev/null`
}

/** Apply all applicable wrappers. */
export function wrapCommand(command: string, info: ShellInfo = detectShell()): string {
	let wrapped = withPipefail(command, info)
	wrapped = withNonInteractiveStdin(wrapped, info)
	return wrapped
}
