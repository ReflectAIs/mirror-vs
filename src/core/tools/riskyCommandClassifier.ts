/**
 * Risky-command classifier.
 *
 * Classifies shell commands by INTENT rather than by exact string match, so that a
 * blocked pattern cannot be trivially bypassed by an equivalent command (e.g. a
 * recursive delete blocked, then `mv` used to move the same tree out of the way).
 *
 * The rule set is DATA-DRIVEN: a default set ships with the extension and users can
 * extend or override it in settings. Nothing here names a specific product, language
 * or framework — rules describe generic destructive intent.
 */

export type RiskyCommandCategory =
	| "history-rewrite"
	| "force-push"
	| "hard-reset"
	| "clean-untracked"
	| "branch-delete"
	| "ref-delete"
	| "reflog-expire"
	| "gc-prune"
	| "recursive-delete"
	| "vcs-internals-write"
	| "database-drop"
	| "permission-change"
	| "disk-write"
	| "non-primary-remote"
	| "embedded-credential"
	| "custom"

export interface RiskyRule {
	/** Stable id, used for user overrides. */
	id: string
	category: RiskyCommandCategory
	/** Short human-readable label shown in the confirmation dialog. */
	label: string
	/** What the command affects, shown in the confirmation dialog. */
	impact: string
	/**
	 * Regex matched against a normalized sub-command. Use intent-level patterns,
	 * not exact command strings.
	 */
	pattern: RegExp
	/**
	 * Optional guard: when it returns false the rule does not apply even if the
	 * pattern matched (e.g. a recursive delete confined to a temp directory).
	 */
	guard?: (sub: string, context?: RiskyContext) => boolean
}

/** Extra context a guard may use (e.g. resolving relative paths). */
export interface RiskyContext {
	/** Directory the command runs in. */
	cwd?: string
}

export interface RiskyCommandMatch {
	category: RiskyCommandCategory
	label: string
	matched: string
	impact: string
	ruleId: string
}

export interface RiskyCommandResult {
	risky: boolean
	matches: RiskyCommandMatch[]
	summary: string
}

/** User-supplied rule overrides from settings. */
export interface RiskyRuleOverrides {
	/** Rule ids to disable. */
	disabled?: string[]
	/** Extra rules to add. */
	extra?: Array<{
		id: string
		category?: RiskyCommandCategory
		label: string
		impact: string
		pattern: string
		flags?: string
	}>
}

/** Split a compound shell command into its individual sub-commands. */
export function splitSubCommands(command: string): string[] {
	return command
		.split(/&&|\|\||;|\n|\|(?!\|)/)
		.map((s) => s.trim())
		.filter(Boolean)
}

/** Strip leading env assignments and common wrappers so intent detection sees the real command. */
export function normalizeSubCommand(sub: string): string {
	let s = sub.trim()
	s = s.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "")
	// Strip wrappers and their own options/arguments, e.g. `sudo -u root cmd`.
	s = s.replace(/^(?:sudo|env|command|nice|time|nohup|builtin|exec)\b(?:\s+(?:-\S+|[A-Za-z_]\w*=\S*))*\s*/i, "")
	// `sudo -u <user>` leaves the user argument behind; drop it.
	s = s.replace(/^(?:[A-Za-z_][\w.-]*)\s+(?=(?:rm|mv|cp|git|chmod|chown|dd|drop|truncate)\b)/i, (m) =>
		/^(?:rm|mv|cp|git|chmod|chown|dd|drop|truncate)\b/i.test(m.trim()) ? m : "",
	)
	return s.trim()
}

/** Absolute form of a temp/scratch root. */
function isTempRoot(t: string): boolean {
	return (
		/^\/(?:tmp|var\/tmp|private\/tmp)(?:\/|$)/.test(t) ||
		/^\/dev\/shm(?:\/|$)/.test(t) ||
		/^\$TMPDIR(?:\/|$)/.test(t) ||
		/^%TEMP%(?:\\|$)/i.test(t) ||
		/^\/var\/folders\//.test(t)
	)
}

/**
 * True when a path argument looks like a temp/scratch location that is safe to delete.
 * A relative path is temp only when `base` (the command's directory) is itself temp,
 * so `rm -rf scratch` run inside a temp dir does not look like a project delete.
 */
export function isTempPath(token: string, base?: string): boolean {
	const t = token.replace(/^['"]|['"]$/g, "")
	if (!t) return false
	if (isTempRoot(t)) return true
	if (!base) return false
	if (/^(?:\/|~|\$|%)/.test(t)) return false
	if (/(?:^|\/)\.\.(?:\/|$)/.test(t)) return false
	const root = base.replace(/\/+$/, "")
	if (!root || !isTempRoot(root)) return false
	return isTempRoot(`${root}/${t.replace(/^(?:\.\/)+/, "")}`)
}

/** Extract non-flag path arguments from a command. */
function pathArgs(sub: string): string[] {
	return sub
		.split(/\s+/)
		.slice(1)
		.filter((t) => !t.startsWith("-") && t.length > 0)
}

/** True when a recursive delete touches at least one non-temp path. */
function recursiveDeleteOutsideTemp(sub: string, context?: RiskyContext): boolean {
	const hasRecursive = /(?:^|\s)(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive)(?:\s|$)/.test(sub)
	const hasForce = /(?:^|\s)(?:-[A-Za-z]*f[A-Za-z]*|--force)(?:\s|$)/.test(sub)
	if (!hasRecursive && !hasForce) return false
	return pathArgs(sub).some((t) => !isTempPath(t, context?.cwd))
}

/** True when a command mutates a version-control internals directory. */
function mutatesVcsInternals(sub: string): boolean {
	// Any VCS metadata directory, not just one tool's.
	if (!/(?:^|[\s'"=])\.(?:git|hg|svn|jj)(?:\/|\\|\s|$)/.test(sub)) return false
	if (/\b(?:rm|mv|cp|truncate|shred|chmod|chown|touch|dd|ln)\b/.test(sub)) return true
	return /(?:^|[;&|]\s*)(?:echo|printf|cat|tee)\b.*>/.test(sub)
}

/**
 * Default rule set. Generic destructive intent only — no product, language or
 * framework names beyond the command verbs themselves.
 */
export const DEFAULT_RISKY_RULES: RiskyRule[] = [
	{
		id: "history-rewrite",
		category: "history-rewrite",
		label: "history rewrite",
		impact: "Rewrites every commit in the repository. Can drop refs, files, and commits irreversibly.",
		pattern: /\bgit\s+(?:filter-repo|filter-branch)\b/,
	},
	{
		id: "force-push",
		category: "force-push",
		label: "force-push",
		impact: "Overwrites remote history. Other collaborators' commits can be permanently lost.",
		pattern: /\bgit\s+push\b/,
		guard: (sub) =>
			/(?:^|\s)--force(?:-with-lease)?(?:\s|$|=)/.test(sub) ||
			/(?:^|\s)-[A-Za-z]*f[A-Za-z]*(?:\s|$)/.test(sub) ||
			/\+\S+:\S+/.test(sub),
	},
	{
		id: "hard-reset",
		category: "hard-reset",
		label: "hard reset",
		impact: "Discards all uncommitted changes and moves HEAD. Local work is unrecoverable.",
		pattern: /\bgit\s+reset\b/,
		guard: (sub) => /(?:^|\s)--hard(?:\s|$)/.test(sub),
	},
	{
		id: "clean-untracked",
		category: "clean-untracked",
		label: "clean untracked files",
		impact: "Permanently deletes untracked files and directories. Not recoverable via version control.",
		pattern: /\bgit\s+clean\b/,
		guard: (sub) => /(?:^|\s)-[A-Za-z]*[fd][A-Za-z]*(?:\s|$)/.test(sub) || /--force/.test(sub),
	},
	{
		id: "branch-delete",
		category: "branch-delete",
		label: "force branch delete",
		impact: "Force-deletes a branch even if unmerged. Commits can become unreachable.",
		pattern: /\bgit\s+branch\b/,
		guard: (sub) => /(?:^|\s)-[A-Za-z]*D[A-Za-z]*(?:\s|$)/.test(sub),
	},
	{
		id: "ref-delete",
		category: "ref-delete",
		label: "ref delete",
		impact: "Deletes a version-control ref directly. The referenced commits can become unreachable.",
		pattern: /\bgit\s+update-ref\b/,
		guard: (sub) => /(?:^|\s)-d(?:\s|$)/.test(sub),
	},
	{
		id: "reflog-expire",
		category: "reflog-expire",
		label: "reflog expire",
		impact: "Expires reflog entries, removing the safety net for recovering lost commits.",
		pattern: /\bgit\s+reflog\s+expire\b/,
	},
	{
		id: "gc-prune",
		category: "gc-prune",
		label: "immediate prune",
		impact: "Immediately deletes unreachable objects. Recoverable commits are destroyed.",
		pattern: /\bgit\s+gc\b/,
		guard: (sub) => /--prune\s*=\s*now/.test(sub),
	},
	{
		id: "recursive-delete",
		category: "recursive-delete",
		label: "recursive delete",
		impact: "Recursively deletes files. Untracked files are not recoverable.",
		pattern: /\brm\b/,
		guard: recursiveDeleteOutsideTemp,
	},
	{
		id: "vcs-internals-write",
		category: "vcs-internals-write",
		label: "write inside version-control metadata",
		impact: "Modifies the repository's internal database. Can corrupt the repository or wipe refs.",
		pattern: /./,
		guard: mutatesVcsInternals,
	},
	{
		id: "database-drop",
		category: "database-drop",
		label: "database drop/truncate",
		impact: "Drops or truncates database objects. Data is not recoverable without a backup.",
		pattern: /\b(?:drop\s+(?:database|table|schema)|truncate\s+table)\b/i,
	},
	{
		id: "permission-change",
		category: "permission-change",
		label: "recursive permission change",
		impact: "Recursively changes ownership or permissions. Can lock you out of files or the system.",
		pattern: /\b(?:chmod|chown)\b/,
		guard: (sub) => /(?:^|\s)-[A-Za-z]*R[A-Za-z]*(?:\s|$)/.test(sub) && pathArgs(sub).some((t) => !isTempPath(t)),
	},
	{
		id: "disk-write",
		category: "disk-write",
		label: "raw disk write",
		impact: "Writes directly to a block device. Can destroy a filesystem or the entire disk.",
		pattern: /\bdd\b/,
		guard: (sub) => /\bof=\/dev\/(?:sd|nvme|disk|hd)/.test(sub),
	},
	{
		id: "non-primary-remote",
		category: "non-primary-remote",
		label: "non-primary remote",
		impact: "Targets a remote that is not the project's primary remote ('origin'). Confirm the remote name and what will change there.",
		// `git push <remote>` / `git remote add|set-url|remove|prune <name>`, where the
		// name is not `origin` and is not a refspec (`HEAD:refs/heads/x`).
		pattern:
			/\bgit\s+(?:(?:push)(?:\s+-\S+)*\s+(?!origin\b)([A-Za-z0-9._-]+)(?=\s|$)|remote\s+(?:add|set-url|remove|prune)\s+(?:-\S+\s+)*(?!origin\b)([A-Za-z0-9._-]+)(?=\s|$))/,
	},
	{
		id: "embedded-credential",
		category: "embedded-credential",
		label: "embedded credentials",
		impact: "Uses a username and password (or token) embedded in a URL. The credentials are sent to that host and can leak into shell history and logs.",
		pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i,
	},
]

/** Compile user-supplied extra rules into RiskyRule objects. */
export function compileUserRules(overrides?: RiskyRuleOverrides): RiskyRule[] {
	if (!overrides?.extra?.length) return []
	const rules: RiskyRule[] = []
	for (const r of overrides.extra) {
		try {
			rules.push({
				id: r.id,
				category: r.category ?? "custom",
				label: r.label,
				impact: r.impact,
				pattern: new RegExp(r.pattern, r.flags ?? ""),
			})
		} catch {
			// Ignore an invalid user regex rather than breaking all classification.
		}
	}
	return rules
}

/** Build the effective rule set from defaults plus user overrides. */
export function buildRuleSet(overrides?: RiskyRuleOverrides): RiskyRule[] {
	const disabled = new Set(overrides?.disabled ?? [])
	const defaults = DEFAULT_RISKY_RULES.filter((r) => !disabled.has(r.id))
	return [...defaults, ...compileUserRules(overrides)]
}

/** Classify a single sub-command against a rule set. */
function classifySubCommand(rawSub: string, rules: RiskyRule[], context?: RiskyContext): RiskyCommandMatch | null {
	const sub = normalizeSubCommand(rawSub)
	if (!sub) return null

	for (const rule of rules) {
		if (!rule.pattern.test(sub)) continue
		if (rule.guard && !rule.guard(sub, context)) continue
		return {
			category: rule.category,
			label: rule.label,
			matched: sub,
			impact: rule.impact,
			ruleId: rule.id,
		}
	}
	return null
}

/**
 * Classify a full shell command (possibly compound) for risky intent.
 */
export function classifyRiskyCommand(
	command: string,
	overrides?: RiskyRuleOverrides,
	context?: RiskyContext,
): RiskyCommandResult {
	const rules = buildRuleSet(overrides)
	const matches: RiskyCommandMatch[] = []
	const seen = new Set<string>()

	for (const sub of splitSubCommands(command)) {
		const match = classifySubCommand(sub, rules, context)
		if (match && !seen.has(match.ruleId + "|" + match.matched)) {
			seen.add(match.ruleId + "|" + match.matched)
			matches.push(match)
		}
	}

	if (matches.length === 0) {
		return { risky: false, matches: [], summary: "" }
	}

	const labels = Array.from(new Set(matches.map((m) => m.label)))
	const summary = [
		`This command performs a risky operation: ${labels.join(", ")}.`,
		...matches.map((m) => `• ${m.label}: ${m.impact}`),
		"",
		"Confirm the intent with the user before re-running a variant of this command.",
	].join("\n")

	return { risky: true, matches, summary }
}

/** Convenience predicate. */
export function isRiskyCommand(command: string, overrides?: RiskyRuleOverrides): boolean {
	return classifyRiskyCommand(command, overrides).risky
}
