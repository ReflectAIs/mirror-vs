/**
 * Shell detection.
 *
 * `/bin/sh` rejects bash-only syntax such as process substitution `<(...)`, which
 * cost two round trips in the baseline session. Detect the shell once per session,
 * cache it, and expose it so the system prompt can tell the model which syntax is
 * safe — and so commands can be wrapped in `bash -lc` when needed.
 */

import * as os from "os"
import * as path from "path"

export type ShellKind = "bash" | "zsh" | "fish" | "sh" | "powershell" | "cmd" | "unknown"

export interface ShellInfo {
	kind: ShellKind
	/** Absolute path to the shell binary, when known. */
	path?: string
	/** True when the shell supports bash-style process substitution `<(...)`. */
	supportsProcessSubstitution: boolean
	/** True when the shell supports `[[ ... ]]` and other bash-isms. */
	supportsBashisms: boolean
}

let cachedShellInfo: ShellInfo | undefined

/** Infer the shell kind from a binary path or name. */
export function shellKindFromPath(shellPath: string): ShellKind {
	// Split on both separators: path.basename does not handle Windows paths on POSIX.
	const base = shellPath
		.split(/[\\/]/)
		.pop()!
		.toLowerCase()
		.replace(/\.exe$/, "")
	if (base === "bash" || base === "bash.exe") return "bash"
	if (base === "zsh") return "zsh"
	if (base === "fish") return "fish"
	if (base === "sh" || base === "dash" || base === "ash") return "sh"
	if (base === "pwsh" || base === "powershell") return "powershell"
	if (base === "cmd") return "cmd"
	return "unknown"
}

/** Build shell info from a shell path. */
export function shellInfoFromPath(shellPath: string): ShellInfo {
	const kind = shellKindFromPath(shellPath)
	return {
		kind,
		path: shellPath,
		supportsProcessSubstitution: kind === "bash" || kind === "zsh",
		supportsBashisms: kind === "bash" || kind === "zsh",
	}
}

/**
 * Detect the shell for this session. Cached after the first call.
 * Prefers the VS Code terminal's configured shell, then $SHELL, then platform default.
 */
export function detectShell(configuredShellPath?: string): ShellInfo {
	if (cachedShellInfo) return cachedShellInfo

	let shellPath = configuredShellPath

	if (!shellPath) {
		if (process.platform === "win32") {
			shellPath = process.env.COMSPEC || "cmd.exe"
		} else {
			shellPath = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash")
		}
	}

	cachedShellInfo = shellInfoFromPath(shellPath)
	return cachedShellInfo
}

/** Reset the cache (for tests). */
export function resetShellDetectionCache(): void {
	cachedShellInfo = undefined
}

/**
 * Wrap a command so it runs under bash when the detected shell cannot handle
 * bash-only syntax. Returns the command unchanged when no wrapping is needed.
 */
export function wrapForBash(command: string, info: ShellInfo = detectShell()): string {
	if (info.supportsBashisms) return command
	// Escape single quotes for safe embedding in a single-quoted bash string.
	const escaped = command.replace(/'/g, `'\\''`)
	return `bash -lc '${escaped}'`
}

/** True when a command uses syntax the detected shell cannot parse. */
export function usesIncompatibleSyntax(command: string, info: ShellInfo = detectShell()): boolean {
	if (info.supportsProcessSubstitution) return false
	return /<\(|>\(/.test(command)
}

/** Human-readable shell description for the system prompt. */
export function describeShellForPrompt(info: ShellInfo = detectShell()): string {
	const base = `Shell: ${info.kind}${info.path ? ` (${info.path})` : ""}.`
	if (info.supportsProcessSubstitution) {
		return `${base} Bash-style syntax is supported, including process substitution <(...).`
	}
	return (
		`${base} This shell does NOT support bash-only syntax such as process substitution <(...) ` +
		`or [[ ... ]]. Use POSIX-compatible constructs, or wrap the command in \`bash -lc '...'\`.`
	)
}

/** Platform default shell path, used when nothing else is known. */
export function platformDefaultShell(): string {
	if (process.platform === "win32") return process.env.COMSPEC || "cmd.exe"
	if (process.platform === "darwin") return "/bin/zsh"
	return os.platform() === "linux" ? "/bin/bash" : "/bin/sh"
}
