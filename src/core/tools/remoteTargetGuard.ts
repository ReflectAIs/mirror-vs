/**
 * Remote target guard.
 *
 * A command that writes to a remote is not inherently dangerous, but writing to a
 * remote the user did not name — a second remote, another host, another account —
 * is a scope change that should be confirmed explicitly. The same applies to
 * credentials embedded in a URL: they must never be used silently.
 *
 * Everything here is intent-level and tool-agnostic: it reads sub-command verbs and
 * host-shaped tokens, not exact command strings.
 */

export type RemoteTargetKind = "non-primary-remote" | "unapproved-host" | "embedded-credential"

export interface RemoteTargetFinding {
	kind: RemoteTargetKind
	label: string
	impact: string
	matched: string
}

export interface RemoteTargetResult {
	requiresConfirmation: boolean
	findings: RemoteTargetFinding[]
	summary: string
}

export interface RemoteTargetOptions {
	/** Remote treated as the project's primary target. */
	primaryRemote?: string
	/** Hosts the user already approved in this task. */
	approvedHosts?: Iterable<string>
}

/** Verbs whose first non-flag argument is a remote name. */
const REMOTE_NAME_VERBS = /^git\s+(?:push|fetch|pull|ls-remote|remote\s+(?:add|set-url|remove|prune))\b/i
/** Verbs whose arguments may name a host directly. */
const HOST_VERBS = /^(?:ssh|scp|rsync|sftp|rsync)\b/i

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"])

const EMBEDDED_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i

function splitTopLevel(command: string): string[] {
	return command
		.split(/&&|\|\||;|\n/)
		.map((part) => part.trim())
		.filter(Boolean)
}

function stripWrappers(sub: string): string {
	let s = sub.trim()
	s = s.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "")
	s = s.replace(/^(?:sudo|env|command|nice|time|nohup|builtin|exec)\b(?:\s+(?:-\S+|[A-Za-z_]\w*=\S*))*\s*/i, "")
	return s.trim()
}

/** Extract host-shaped tokens: `user@host`, `host:path`, bare host after a host verb. */
function hostFromToken(token: string): string | undefined {
	const cleaned = token.replace(/^['"]|['"]$/g, "")

	// A URL is not a host-shaped argument; its credentials are handled separately.
	if (cleaned.includes("://")) return undefined

	const atMatch = cleaned.match(/^(?:[^@\s]+)@([^:/\s]+)/)
	if (atMatch) return atMatch[1].toLowerCase()

	const colonMatch = cleaned.match(/^([^:/\s]+):(?!\/)/)
	if (colonMatch && !/^[a-z]$/i.test(colonMatch[1])) {
		return colonMatch[1].toLowerCase()
	}

	if (/^[a-z0-9][a-z0-9.-]*$/i.test(cleaned) && cleaned.includes(".")) {
		return cleaned.toLowerCase()
	}

	return undefined
}

/**
 * Inspect a command for remote writes that need explicit confirmation.
 */
export function inspectRemoteTargets(command: string, options: RemoteTargetOptions = {}): RemoteTargetResult {
	const primaryRemote = (options.primaryRemote ?? "origin").toLowerCase()
	const approvedHosts = new Set(Array.from(options.approvedHosts ?? [], (host) => host.toLowerCase()))
	const findings: RemoteTargetFinding[] = []

	const credentialMatch = command.match(EMBEDDED_CREDENTIALS)
	if (credentialMatch) {
		findings.push({
			kind: "embedded-credential",
			label: "embedded credentials",
			impact: "This command embeds a username and password (or token) in a URL. Using it sends those credentials to that host and may leak them into shell history and logs.",
			matched: credentialMatch[0].replace(/:[^:@/\s]+@/, ":***@"),
		})
	}

	for (const rawSub of splitTopLevel(command)) {
		const sub = stripWrappers(rawSub)
		if (!sub) continue

		if (REMOTE_NAME_VERBS.test(sub)) {
			const tokens = sub.split(/\s+/)
			const verb = tokens[1]?.toLowerCase()
			const remoteToken =
				verb === "remote"
					? // `git remote add|set-url|remove|prune <name> ...`
						tokens[3]?.startsWith("-")
						? undefined
						: tokens[3]
					: // `git push|fetch|pull|ls-remote <remote> ...`
						tokens.slice(2).find((token) => !token.startsWith("-"))

			if (remoteToken && !remoteToken.includes("/") && !remoteToken.includes(":")) {
				const remoteName = remoteToken.toLowerCase()
				if (remoteName !== primaryRemote) {
					findings.push({
						kind: "non-primary-remote",
						label: `non-primary remote '${remoteToken}'`,
						impact: `This writes to or reads from remote '${remoteToken}', which is not the primary remote ('${primaryRemote}'). The user may not expect changes to that remote.`,
						matched: sub,
					})
				}
			}
			continue
		}

		if (HOST_VERBS.test(sub)) {
			const tokens = sub
				.split(/\s+/)
				.slice(1)
				.filter((token) => !token.startsWith("-"))
			for (const token of tokens) {
				const host = hostFromToken(token)
				if (!host) continue
				if (LOCAL_HOSTS.has(host) || approvedHosts.has(host)) continue
				findings.push({
					kind: "unapproved-host",
					label: `host '${host}'`,
					impact: `This command targets host '${host}', which has not been approved in this task. Confirm the host and account before it runs.`,
					matched: sub,
				})
				break
			}
		}
	}

	if (findings.length === 0) {
		return { requiresConfirmation: false, findings: [], summary: "" }
	}

	const summary = [
		"This command acts on a target outside the primary scope:",
		...findings.map((finding) => `• ${finding.label}: ${finding.impact}`),
	].join("\n")

	return { requiresConfirmation: true, findings, summary }
}

/** Hosts named in a command, used to remember approvals for the rest of the task. */
export function extractHosts(command: string): string[] {
	const hosts: string[] = []
	for (const rawSub of splitTopLevel(command)) {
		const sub = stripWrappers(rawSub)
		const tokens = sub.split(/\s+/)
		for (const token of tokens) {
			const host = hostFromToken(token)
			if (host && !LOCAL_HOSTS.has(host)) hosts.push(host)
		}
	}
	return Array.from(new Set(hosts))
}
