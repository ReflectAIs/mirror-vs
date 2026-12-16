/**
 * Generic checkpoint-before-destructive-action.
 *
 * Before any command in the risky class, snapshot whatever is cheaply restorable:
 *   - In a version-control repo: record refs and offer a bundle backup.
 *   - Otherwise: list the affected paths and their sizes.
 *
 * Afterwards, produce a simple diff summary and offer a restore when one exists.
 *
 * This is deliberately tool-agnostic: it works for any command, not only one VCS.
 */

import { execFile } from "child_process"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { promisify } from "util"

const execFileAsync = promisify(execFile)

export interface CheckpointSnapshot {
	/** Kind of snapshot that was taken. */
	kind: "vcs" | "filesystem"
	/** When the snapshot was taken. */
	capturedAt: number
	/** Path to a restore artifact (bundle), when one was created. */
	restoreArtifact?: string
	/** VCS refs captured before the action. */
	refs?: string[]
	/** Commit count before the action. */
	commitCount?: number
	/** Filesystem paths captured before the action, with sizes. */
	paths?: Array<{ path: string; size: number }>
	/** Total size of captured paths. */
	totalBytes?: number
}

export interface CheckpointDiff {
	ok: boolean
	/** Human-readable summary lines. */
	lines: string[]
	/** True when a restore is available. */
	canRestore: boolean
	/** Restore instructions, when available. */
	restoreHint?: string
}

async function git(cwd: string, args: string[]): Promise<string> {
	const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 })
	return stdout
}

/** True when the directory is inside a git work tree. */
export async function isGitRepo(cwd: string): Promise<boolean> {
	try {
		await git(cwd, ["rev-parse", "--is-inside-work-tree"])
		return true
	} catch {
		return false
	}
}

/** Tokenize a command, keeping quoted arguments intact. */
export function tokenizeCommand(command: string): string[] {
	const tokens: string[] = []
	const re = /"([^"]*)"|'([^']*)'|(\S+)/g
	let m: RegExpExecArray | null
	while ((m = re.exec(command)) !== null) {
		tokens.push(m[1] ?? m[2] ?? m[3] ?? "")
	}
	return tokens
}

/** Extract path arguments from a command, ignoring flags. */
export function extractPathArgs(command: string): string[] {
	return tokenizeCommand(command)
		.slice(1)
		.filter((t) => !t.startsWith("-") && t.length > 0)
}

/** Recursively measure a path's size. Returns 0 when it does not exist. */
export function measurePathSize(target: string): number {
	try {
		const stat = fs.statSync(target)
		if (!stat.isDirectory()) return stat.size
		let total = 0
		for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
			const child = path.join(target, entry.name)
			total += entry.isDirectory() ? measurePathSize(child) : fs.statSync(child).size
		}
		return total
	} catch {
		return 0
	}
}

/**
 * Capture a checkpoint before a destructive action.
 *
 * @param cwd     Working directory the command will run in.
 * @param command The command about to run.
 */
export async function captureCheckpoint(cwd: string, command: string): Promise<CheckpointSnapshot> {
	if (await isGitRepo(cwd)) {
		const refs = (await git(cwd, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/tags"]))
			.split("\n")
			.map((r) => r.trim())
			.filter(Boolean)
		const commitCount = Number((await git(cwd, ["rev-list", "--all", "--count"])).trim())

		let restoreArtifact: string | undefined
		try {
			const target = path.join(os.tmpdir(), `mirror-vs-checkpoint-${Date.now()}.bundle`)
			await git(cwd, ["bundle", "create", target, "--all"])
			await git(cwd, ["bundle", "verify", target])
			restoreArtifact = target
		} catch {
			restoreArtifact = undefined
		}

		return { kind: "vcs", capturedAt: Date.now(), refs, commitCount, restoreArtifact }
	}

	// Non-VCS: record the affected paths and sizes.
	const paths = extractPathArgs(command)
		.map((p) => path.resolve(cwd, p))
		.filter((p) => fs.existsSync(p))
		.map((p) => ({ path: p, size: measurePathSize(p) }))

	return {
		kind: "filesystem",
		capturedAt: Date.now(),
		paths,
		totalBytes: paths.reduce((sum, p) => sum + p.size, 0),
	}
}

/** Compare the current state against a checkpoint and describe what changed. */
export async function diffCheckpoint(cwd: string, snapshot: CheckpointSnapshot): Promise<CheckpointDiff> {
	if (snapshot.kind === "vcs") {
		const refsAfter = new Set(
			(await git(cwd, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/tags"]))
				.split("\n")
				.map((r) => r.trim())
				.filter(Boolean),
		)
		const commitCountAfter = Number((await git(cwd, ["rev-list", "--all", "--count"])).trim())

		const removedRefs = (snapshot.refs ?? []).filter((r) => !refsAfter.has(r))
		const lines: string[] = [
			`Commits: ${snapshot.commitCount} → ${commitCountAfter}`,
			`Refs: ${snapshot.refs?.length ?? 0} → ${refsAfter.size}`,
		]
		if (removedRefs.length > 0) lines.push(`Refs removed: ${removedRefs.join(", ")}`)

		const canRestore = Boolean(snapshot.restoreArtifact)
		return {
			ok: removedRefs.length === 0 && commitCountAfter > 0,
			lines,
			canRestore,
			restoreHint: canRestore
				? `Restore with: git fetch "${snapshot.restoreArtifact}" 'refs/*:refs/*'`
				: undefined,
		}
	}

	const lines: string[] = []
	let missing = 0
	for (const p of snapshot.paths ?? []) {
		const now = measurePathSize(p.path)
		if (now === 0 && p.size > 0) {
			missing++
			lines.push(`Removed: ${p.path} (${formatBytes(p.size)})`)
		} else if (now !== p.size) {
			lines.push(`Changed: ${p.path} (${formatBytes(p.size)} → ${formatBytes(now)})`)
		}
	}
	if (lines.length === 0) lines.push("No tracked paths changed.")

	return {
		ok: missing === 0,
		lines,
		canRestore: false,
		restoreHint: missing > 0 ? "No automatic restore is available for filesystem changes." : undefined,
	}
}

/** Format a checkpoint diff for display. */
export function formatCheckpointDiff(diff: CheckpointDiff): string {
	const header = diff.ok ? "Post-action summary:" : "⚠️ Post-action summary — changes detected:"
	return [header, ...diff.lines.map((l) => `• ${l}`), diff.restoreHint ? `\n${diff.restoreHint}` : ""]
		.filter(Boolean)
		.join("\n")
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
