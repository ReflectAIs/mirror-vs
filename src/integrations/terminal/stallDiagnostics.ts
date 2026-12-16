/**
 * Stall diagnostics for long-running terminal commands.
 *
 * The baseline session lost ~17 minutes to a command that was silently blocked on
 * stdin (a hidden `(Y/N)?` prompt) while its output was piped into `tail`, which
 * buffers everything. A generic "still running" notice was not actionable.
 *
 * This module produces a specific diagnosis:
 *   - "likely waiting for input" when the process is sleeping with negligible CPU,
 *     has no children, and stdin is a pipe.
 *   - "pipe deadlock" when a long-running command is piped into `tail`/`head`.
 *   - the prompt text (e.g. `(Y/N)?`) seen in the output buffer.
 */

import { execFile } from "child_process"
import { promisify } from "util"

const execFileAsync = promisify(execFile)

export interface ProcessStats {
	/** Total CPU time consumed by the process, in seconds. */
	cpuSeconds: number
	/** Number of child processes. */
	childCount: number
	/** Process state letter (R/S/D/T/Z), if available. */
	state?: string
	/** Whether stdin is a pipe (as opposed to a TTY). */
	stdinIsPipe: boolean
}

export interface StallDiagnosis {
	/** True when the command appears blocked rather than working. */
	blocked: boolean
	/** Short reason, e.g. "likely waiting for input". */
	reason?: string
	/** Prompt text detected in the output buffer, e.g. "(Y/N)?". */
	promptText?: string
	/** True when a pipe-into-tail/head deadlock pattern was detected. */
	pipeDeadlock: boolean
	/** Human-readable advice for the model. */
	advice?: string
}

/** Patterns that indicate an interactive prompt is waiting for input. */
const PROMPT_PATTERNS = [
	/\((?:y\/n|yes\/no)\)\s*\??/i,
	/\[(?:y\/n|yes\/no)\]\s*\??/i,
	/\(y\/n\)/i,
	/\[y\/n\]/i,
	/^\s*(?:password|passphrase|username|login)\s*[:?]\s*$/im,
	/^\s*Enter\s+.*[:?]\s*$/im,
	/^\s*Press\s+(?:any\s+key|enter)\b.*$/im,
	/^\s*Continue\?\s*$/im,
	/^\s*Proceed\?\s*$/im,
	/^\s*Overwrite\b.*\?\s*$/im,
	/^\s*Are you sure\b.*\?\s*$/im,
]

/** Detect prompt text in the tail of an output buffer. */
export function detectInteractivePrompt(output: string): string | undefined {
	if (!output) return undefined
	// Only inspect the last ~2 KB: prompts are at the tail of the buffer.
	const tail = output.slice(-2048)
	const lines = tail.split("\n").slice(-12)

	for (const line of lines) {
		const trimmed = line.trim()
		if (!trimmed) continue
		for (const re of PROMPT_PATTERNS) {
			if (re.test(trimmed)) return trimmed.slice(0, 120)
		}
	}
	return undefined
}

/**
 * Detect the `long-running-command | tail` / `| head` deadlock pattern.
 * `tail` buffers until EOF, so the pipeline produces no output until the producer
 * finishes — which looks identical to a hang.
 */
export function detectPipeDeadlock(command: string): boolean {
	// A pipeline whose final stage is tail/head, and whose producer is long-running.
	const stages = command.split("|").map((s) => s.trim())
	if (stages.length < 2) return false
	const last = stages[stages.length - 1]
	const isTailOrHead = /^(?:tail|head)\b/.test(last)
	if (!isTailOrHead) return false
	// `tail -f` is a legitimate streaming use; exclude it.
	if (/^tail\s+.*-f\b/.test(last)) return false
	return true
}

/** Read process stats for a PID (Linux/macOS). Returns null when unavailable. */
export async function readProcessStats(pid: number): Promise<ProcessStats | null> {
	try {
		if (process.platform === "linux") {
			const { stdout } = await execFileAsync("ps", ["-o", "time=,stat=", "-p", String(pid)])
			const line = stdout.trim()
			if (!line) return null
			const [timeStr, state] = line.split(/\s+/)
			const cpuSeconds = parsePsTime(timeStr)
			const childCount = await countChildren(pid)
			const stdinIsPipe = await isStdinPipe(pid)
			return { cpuSeconds, childCount, state, stdinIsPipe }
		}

		if (process.platform === "darwin") {
			const { stdout } = await execFileAsync("ps", ["-o", "time=,stat=", "-p", String(pid)])
			const line = stdout.trim()
			if (!line) return null
			const [timeStr, state] = line.split(/\s+/)
			const cpuSeconds = parsePsTime(timeStr)
			const childCount = await countChildren(pid)
			const stdinIsPipe = await isStdinPipe(pid)
			return { cpuSeconds, childCount, state, stdinIsPipe }
		}
	} catch {
		return null
	}
	return null
}

/** Parse `ps` TIME format: `MM:SS`, `HH:MM:SS`, or `D-HH:MM:SS`. */
export function parsePsTime(time: string): number {
	const t = time.trim()
	const dayMatch = t.match(/^(\d+)-(.+)$/)
	let days = 0
	let rest = t
	if (dayMatch) {
		days = Number(dayMatch[1])
		rest = dayMatch[2]
	}
	const parts = rest.split(":").map(Number)
	if (parts.some((p) => Number.isNaN(p))) return 0
	let seconds = 0
	if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2]
	else if (parts.length === 2) seconds = parts[0] * 60 + parts[1]
	else if (parts.length === 1) seconds = parts[0]
	return days * 86400 + seconds
}

async function countChildren(pid: number): Promise<number> {
	try {
		const { stdout } = await execFileAsync("ps", ["-o", "pid=", "--ppid", String(pid)])
		return stdout.split("\n").filter((l) => l.trim()).length
	} catch {
		return 0
	}
}

async function isStdinPipe(pid: number): Promise<boolean> {
	try {
		if (process.platform === "linux") {
			const { stdout } = await execFileAsync("readlink", [`/proc/${pid}/fd/0`])
			return /pipe:/.test(stdout)
		}
		if (process.platform === "darwin") {
			// lsof is available on macOS by default.
			const { stdout } = await execFileAsync("lsof", ["-a", "-p", String(pid), "-d", "0", "-Fn"])
			return /^n.*(?:PIPE|pipe)/m.test(stdout) || /PIPE/.test(stdout)
		}
	} catch {
		// Fall through
	}
	return false
}

/**
 * Diagnose a stalled command.
 *
 * @param command      The command being run.
 * @param output       Output accumulated so far.
 * @param pid          PID of the running process, if known.
 * @param elapsedMs    How long the command has been running.
 * @param idleMs       How long since the last output.
 */
export async function diagnoseStall(
	command: string,
	output: string,
	pid: number | undefined,
	elapsedMs: number,
	idleMs: number,
): Promise<StallDiagnosis> {
	const promptText = detectInteractivePrompt(output)
	const pipeDeadlock = detectPipeDeadlock(command)

	const stats = pid ? await readProcessStats(pid) : null

	// "Likely waiting for input": sleeping, negligible CPU, no children, stdin is a pipe.
	const sleeping = stats?.state ? /^[ST]/.test(stats.state) : false
	const negligibleCpu = stats ? stats.cpuSeconds < 1 : false
	const noChildren = stats ? stats.childCount === 0 : false
	const stdinPipe = stats?.stdinIsPipe ?? false

	const likelyWaitingForInput =
		(promptText !== undefined && idleMs > 30_000) ||
		(sleeping && negligibleCpu && noChildren && stdinPipe && idleMs > 45_000)

	if (likelyWaitingForInput) {
		const cpuDesc = stats ? `${stats.cpuSeconds.toFixed(2)}s CPU in ${formatMs(elapsedMs)}` : "no CPU data"
		const childDesc = stats ? `${stats.childCount} children` : "unknown children"
		return {
			blocked: true,
			reason: "likely waiting for input",
			promptText,
			pipeDeadlock,
			advice:
				`The command appears blocked on stdin (${cpuDesc}, ${childDesc}, stdin is a pipe). ` +
				(promptText ? `Prompt seen in output: "${promptText}". ` : "") +
				`Re-run it with non-interactive flags (e.g. -y, --no-input, --non-interactive) or pipe /dev/null into it.`,
		}
	}

	if (pipeDeadlock && idleMs > 60_000) {
		return {
			blocked: true,
			reason: "pipe deadlock",
			promptText,
			pipeDeadlock,
			advice:
				`The command is piped into \`tail\`/\`head\`, which buffers all output until the producer exits, ` +
				`so no progress is visible. Redirect to a file instead (e.g. \`cmd > /tmp/out.log 2>&1\`) and ` +
				`read it with read_command_output.`,
		}
	}

	return { blocked: false, pipeDeadlock, promptText }
}

function formatMs(ms: number): string {
	const totalSec = Math.floor(ms / 1000)
	const h = Math.floor(totalSec / 3600)
	const m = Math.floor((totalSec % 3600) / 60)
	const s = totalSec % 60
	if (h > 0) return `${h}h ${m}m`
	if (m > 0) return `${m}m ${s}s`
	return `${s}s`
}
